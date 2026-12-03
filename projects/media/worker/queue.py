from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from psycopg import Connection
from psycopg.sql import SQL, Identifier
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool


def _as_uuid(value: Any) -> UUID | None:
    if value is None:
        return None
    return value if isinstance(value, UUID) else UUID(str(value))


def _vector_literal(vector: list[float] | None) -> str | None:
    if vector is None:
        return None
    return "[" + ",".join(str(float(v)) for v in vector) + "]"


def _adapt_value(value: Any) -> Any:
    if isinstance(value, (dict, list)):
        return Jsonb(value)
    return value


@dataclass(frozen=True)
class Job:
    id: str
    owner_id: str
    asset_id: UUID | None
    job_type: str
    attempts: int
    max_attempts: int
    worker_id: str
    claimed_at: datetime | str
    edit_id: UUID | None = None
    payload: dict = field(default_factory=dict)

    @classmethod
    def from_row(cls, row: dict) -> "Job":
        return cls(
            str(row["id"]),
            str(row["owner_id"]),
            _as_uuid(row.get("asset_id")),
            row["job_type"],
            row["attempts"],
            row["max_attempts"],
            row["worker_id"],
            row["claimed_at"],
            edit_id=_as_uuid(row.get("edit_id")),
            payload=row.get("payload") or {},
        )


class MediaQueue:
    def __init__(self, db: ConnectionPool | Connection):
        self.db = db

    @contextmanager
    def _conn(self):
        if hasattr(self.db, "connection"):
            with self.db.connection() as conn:
                yield conn
        else:
            yield self.db

    def claim(self, worker_id: str, job_types: list[str]) -> Job | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM public.claim_next_media_job(%s, %s::text[])",
                (worker_id, job_types),
            ).fetchone()
        return Job.from_row(row) if row else None

    def asset(self, job: Job) -> dict | None:
        if job.asset_id is None:
            return None
        return self.asset_by_id(job.owner_id, job.asset_id)

    def asset_by_id(self, owner_id: str, asset_id: UUID) -> dict | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM media_assets WHERE id = %s AND owner_id = %s LIMIT 1",
                (str(asset_id), owner_id),
            ).fetchone()
        return dict(row) if row else None

    def derivative(self, owner_id: str, asset_id: UUID, kind: str) -> dict | None:
        with self._conn() as conn:
            row = conn.execute(
                """
                SELECT *
                FROM media_derivatives
                WHERE owner_id = %s AND asset_id = %s AND kind = %s
                LIMIT 1
                """,
                (owner_id, str(asset_id), kind),
            ).fetchone()
        return dict(row) if row else None

    def ready_derivatives(self, owner_id: UUID, kind: str) -> dict[UUID, str]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT asset_id, storage_key
                FROM media_derivatives
                WHERE owner_id = %s AND kind = %s AND status = 'ready'
                """,
                (str(owner_id), kind),
            ).fetchall()
        result: dict[UUID, str] = {}
        for row in rows:
            asset_id = _as_uuid(row.get("asset_id"))
            storage_key = row.get("storage_key")
            if asset_id and storage_key:
                result[asset_id] = storage_key
        return result

    def ready_derivative_ids(self, owner_id: UUID, kind: str) -> set[UUID]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT asset_id
                FROM media_derivatives
                WHERE owner_id = %s AND kind = %s AND status = 'ready'
                """,
                (str(owner_id), kind),
            ).fetchall()
        return {
            asset_id
            for row in rows
            if (asset_id := _as_uuid(row.get("asset_id"))) is not None
        }

    def video_asset_ids(self, owner_id: UUID) -> set[UUID]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT id
                FROM media_assets
                WHERE owner_id = %s AND media_type = 'video'
                """,
                (str(owner_id),),
            ).fetchall()
        return {
            asset_id
            for row in rows
            if (asset_id := _as_uuid(row.get("id"))) is not None
        }

    def edit(self, job: Job) -> dict | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM media_edits WHERE id = %s AND owner_id = %s LIMIT 1",
                (str(job.edit_id), job.owner_id),
            ).fetchone()
        return dict(row) if row else None

    def update_edit(self, job: Job, values: dict) -> None:
        if not values:
            return
        assignments = SQL(", ").join(
            SQL("{} = %s").format(Identifier(column)) for column in values
        )
        query = SQL(
            "UPDATE media_edits SET {}, updated_at = now() WHERE id = %s AND owner_id = %s"
        ).format(assignments)
        params = [
            *(_adapt_value(v) for v in values.values()),
            str(job.edit_id),
            job.owner_id,
        ]
        with self._conn() as conn:
            conn.execute(query, params)

    def enqueue_asset_job(
        self, job: Job, job_type: str, payload: dict | None = None
    ) -> None:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO media_jobs (owner_id, asset_id, job_type, payload)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (owner_id, asset_id, job_type)
                WHERE asset_id IS NOT NULL
                DO NOTHING
                """,
                (
                    job.owner_id,
                    str(job.asset_id),
                    job_type,
                    Jsonb(payload or {}),
                ),
            )

    def replace_utterances(self, job: Job, utterances: list[dict]) -> None:
        with self._conn() as conn:
            conn.execute(
                "DELETE FROM media_utterances WHERE owner_id = %s AND asset_id = %s",
                (job.owner_id, str(job.asset_id)),
            )
            for u in utterances:
                conn.execute(
                    """
                    INSERT INTO media_utterances (
                        owner_id, asset_id, start_ms, end_ms, diarization_label,
                        confidence, is_background, language, text, words
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        job.owner_id,
                        str(job.asset_id),
                        u["start_ms"],
                        u["end_ms"],
                        u["diarization_label"],
                        u["confidence"],
                        u["is_background"],
                        u["language"],
                        u["text"],
                        Jsonb(u["words"]),
                    ),
                )

    def replace_moments(
        self, job: Job, source_kind: str, moments: list[dict]
    ) -> None:
        with self._conn() as conn:
            conn.execute(
                """
                DELETE FROM media_moments
                WHERE owner_id = %s AND asset_id = %s AND source_kind = %s
                """,
                (job.owner_id, str(job.asset_id), source_kind),
            )
            for m in moments:
                conn.execute(
                    """
                    INSERT INTO media_moments (
                        owner_id, asset_id, source_kind, start_ms, end_ms,
                        description, embedding, metadata
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s::vector, %s)
                    """,
                    (
                        job.owner_id,
                        str(job.asset_id),
                        source_kind,
                        m["start_ms"],
                        m["end_ms"],
                        m["description"],
                        _vector_literal(m.get("embedding")),
                        Jsonb(m.get("metadata", {})),
                    ),
                )

    def update_asset(self, job: Job, values: dict) -> None:
        if not values:
            return
        assignments = SQL(", ").join(
            SQL("{} = %s").format(Identifier(column)) for column in values
        )
        query = SQL(
            "UPDATE media_assets SET {} WHERE id = %s AND owner_id = %s"
        ).format(assignments)
        params = [
            *(_adapt_value(v) for v in values.values()),
            str(job.asset_id),
            job.owner_id,
        ]
        with self._conn() as conn:
            conn.execute(query, params)

    def upsert_derivatives(self, job: Job, keys: dict[str, str]) -> None:
        if not keys:
            return
        with self._conn() as conn:
            for kind, key in keys.items():
                conn.execute(
                    """
                    INSERT INTO media_derivatives (
                        owner_id, asset_id, kind, storage_key, status
                    )
                    VALUES (%s, %s, %s, %s, 'ready')
                    ON CONFLICT (owner_id, asset_id, kind) DO UPDATE SET
                        storage_key = EXCLUDED.storage_key,
                        status = 'ready'
                    """,
                    (job.owner_id, str(job.asset_id), kind, key),
                )

    def finish(self, job: Job, error: str | None = None) -> bool:
        now = datetime.now(UTC)
        if error is None:
            status = "succeeded"
            available_at = None
            worker_id = job.worker_id
            claimed_at = job.claimed_at
            finished_at = now
        elif job.attempts >= job.max_attempts:
            status = "failed"
            available_at = None
            worker_id = job.worker_id
            claimed_at = job.claimed_at
            finished_at = now
        else:
            delay = min(3600, 30 * 2 ** min(max(0, job.attempts - 1), 7))
            status = "queued"
            available_at = now + timedelta(seconds=delay)
            worker_id = None
            claimed_at = None
            finished_at = None

        with self._conn() as conn:
            row = conn.execute(
                """
                UPDATE media_jobs
                SET status = %s,
                    error = %s,
                    available_at = COALESCE(%s, available_at),
                    worker_id = %s,
                    claimed_at = %s,
                    finished_at = %s
                WHERE id = %s
                  AND owner_id = %s
                  AND status = 'running'
                  AND worker_id = %s
                  AND claimed_at = %s
                RETURNING id
                """,
                (
                    status,
                    error,
                    available_at,
                    worker_id,
                    claimed_at,
                    finished_at,
                    job.id,
                    job.owner_id,
                    job.worker_id,
                    job.claimed_at,
                ),
            ).fetchone()
        return row is not None

    def recover_expired(self, job_types: list[str]) -> None:
        cutoff = datetime.now(UTC) - timedelta(hours=6)
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT *
                FROM media_jobs
                WHERE status = 'running'
                  AND claimed_at < %s
                  AND job_type = ANY(%s::text[])
                ORDER BY claimed_at ASC, id ASC
                LIMIT 25
                """,
                (cutoff, job_types),
            ).fetchall()
        for row in rows:
            self.finish(Job.from_row(row), "claim expired")
