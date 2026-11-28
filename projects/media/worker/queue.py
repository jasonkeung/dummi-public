from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx


@dataclass(frozen=True)
class Job:
    id: str
    owner_id: str
    asset_id: UUID
    job_type: str
    attempts: int
    max_attempts: int
    worker_id: str
    claimed_at: str

    @classmethod
    def from_row(cls, row: dict) -> "Job":
        return cls(
            row["id"],
            row["owner_id"],
            UUID(row["asset_id"]),
            row["job_type"],
            row["attempts"],
            row["max_attempts"],
            row["worker_id"],
            row["claimed_at"],
        )

    @property
    def asset_filter(self) -> dict[str, str]:
        return {"id": f"eq.{self.asset_id}", "owner_id": f"eq.{self.owner_id}"}


class MediaQueue:
    def __init__(self, client: httpx.Client):
        self.client = client

    def request(self, method: str, path: str, **kwargs) -> httpx.Response:
        response = self.client.request(method, path, **kwargs)
        response.raise_for_status()
        return response

    def claim(self, worker_id: str, job_types: list[str]) -> Job | None:
        rows = self.request(
            "POST",
            "rpc/claim_next_media_job",
            json={"p_worker_id": worker_id, "p_job_types": job_types},
        ).json()
        return Job.from_row(rows[0]) if rows else None

    def asset(self, job: Job) -> dict | None:
        rows = self.request("GET", "media_assets", params=job.asset_filter).json()
        return rows[0] if rows else None

    def update_asset(self, job: Job, values: dict) -> None:
        self.request("PATCH", "media_assets", params=job.asset_filter, json=values)

    def upsert_derivatives(self, job: Job, keys: dict[str, str]) -> None:
        if not keys:
            return
        self.request(
            "POST",
            "media_derivatives",
            params={"on_conflict": "owner_id,asset_id,kind"},
            headers={"Prefer": "resolution=merge-duplicates"},
            json=[
                {
                    "owner_id": job.owner_id,
                    "asset_id": str(job.asset_id),
                    "kind": kind,
                    "storage_key": key,
                    "status": "ready",
                }
                for kind, key in keys.items()
            ],
        )

    def finish(self, job: Job, error: str | None = None) -> bool:
        now = datetime.now(UTC)
        values: dict = {"error": error, "finished_at": now.isoformat()}
        if error is None:
            values["status"] = "succeeded"
        elif job.attempts >= job.max_attempts:
            values["status"] = "failed"
        else:
            delay = min(3600, 30 * 2 ** min(max(0, job.attempts - 1), 7))
            values.update(
                status="queued",
                available_at=(now + timedelta(seconds=delay)).isoformat(),
                worker_id=None,
                claimed_at=None,
                finished_at=None,
            )
        rows = self.request(
            "PATCH",
            "media_jobs",
            params={
                "id": f"eq.{job.id}",
                "owner_id": f"eq.{job.owner_id}",
                "status": "eq.running",
                "worker_id": f"eq.{job.worker_id}",
                "claimed_at": f"eq.{job.claimed_at}",
            },
            headers={"Prefer": "return=representation"},
            json=values,
        ).json()
        return bool(rows)

    def recover_expired(self, job_types: list[str]) -> None:
        cutoff = datetime.now(UTC) - timedelta(hours=6)
        rows = self.request(
            "GET",
            "media_jobs",
            params={
                "status": "eq.running",
                "claimed_at": f"lt.{cutoff.isoformat()}",
                "job_type": f"in.({','.join(job_types)})",
                "order": "claimed_at.asc,id.asc",
                "limit": 25,
            },
        ).json()
        for row in rows:
            self.finish(Job.from_row(row), "claim expired")
