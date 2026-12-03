"""Backfill 16 kHz mono audio derivatives from already-archived 720p proxies.

Archived videos that already have a ready ``proxy`` derivative can produce their
``audio`` derivative without re-downloading the 4K original: the small
``proxy_720p.mp4`` is fetched, its audio track is extracted, and a ``transcribe``
job is enqueued. Silent videos are skipped cleanly.

Usage::

    python -m worker.backfill_audio --owner-id <uuid> [--apply] [--limit 100]

Dry-run (the default) only reports how many videos are eligible.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

import httpx

from backend.media.config import configured_blob_store
from backend.media.storage import BlobStore, StorageError, derivative_key
from worker.jobs.proxy import M4A, video_derivatives
from worker.jobs.source import RANGE_BYTES, MediaError, ensure_space
from worker.queue import Job, MediaQueue


def _ready_derivatives(
    queue: MediaQueue, owner_id: UUID, kind: str
) -> dict[UUID, str]:
    rows = queue.request(
        "GET",
        "media_derivatives",
        params={
            "owner_id": f"eq.{owner_id}",
            "kind": f"eq.{kind}",
            "status": "eq.ready",
            "select": "asset_id,storage_key",
        },
    ).json()
    result: dict[UUID, str] = {}
    for row in rows:
        asset_id = row.get("asset_id")
        storage_key = row.get("storage_key")
        if asset_id and storage_key:
            result[UUID(asset_id)] = storage_key
    return result


def _ready_ids(queue: MediaQueue, owner_id: UUID, kind: str) -> set[UUID]:
    rows = queue.request(
        "GET",
        "media_derivatives",
        params={
            "owner_id": f"eq.{owner_id}",
            "kind": f"eq.{kind}",
            "status": "eq.ready",
            "select": "asset_id",
        },
    ).json()
    return {UUID(row["asset_id"]) for row in rows if row.get("asset_id")}


def _video_asset_ids(queue: MediaQueue, owner_id: UUID) -> set[UUID]:
    rows = queue.request(
        "GET",
        "media_assets",
        params={
            "owner_id": f"eq.{owner_id}",
            "media_type": "eq.video",
            "select": "id",
        },
    ).json()
    return {UUID(row["id"]) for row in rows if row.get("id")}


def eligible_assets(
    queue: MediaQueue, owner_id: UUID, *, limit: int | None = None
) -> list[tuple[UUID, str]]:
    """Assets with a ready proxy and no ready audio, in stable id order."""
    proxies = _ready_derivatives(queue, owner_id, "proxy")
    with_audio = _ready_ids(queue, owner_id, "audio")
    videos = _video_asset_ids(queue, owner_id)
    eligible: list[tuple[UUID, str]] = []
    for asset_id in sorted(videos, key=str):
        if asset_id in proxies and asset_id not in with_audio:
            eligible.append((asset_id, proxies[asset_id]))
    return eligible[:limit] if limit is not None else eligible


def _download(store: BlobStore, key: str, scratch: Path, filename: str) -> Path:
    blob = store.head(key)
    if blob is None:
        raise MediaError("proxy derivative missing")
    ensure_space(scratch, blob.size_bytes)
    destination = scratch / filename
    with destination.open("wb") as output:
        for start in range(0, blob.size_bytes, RANGE_BYTES):
            size = min(RANGE_BYTES, blob.size_bytes - start)
            data = store.get_range(key, start, start + size - 1)
            if len(data) != size:
                raise MediaError("proxy range size mismatch")
            output.write(data)
    return destination


def _job(owner_id: UUID, asset_id: UUID) -> Job:
    return Job(
        id="backfill-audio",
        owner_id=str(owner_id),
        asset_id=asset_id,
        job_type="transcribe",
        attempts=0,
        max_attempts=1,
        worker_id="backfill",
        claimed_at="",
    )


def process_asset(
    queue: MediaQueue,
    store: BlobStore,
    owner_id: UUID,
    asset_id: UUID,
    proxy_key: str,
    scratch: Path,
) -> bool:
    """Backfill one asset's audio derivative; return False when it is silent."""
    source = _download(store, proxy_key, scratch, "proxy_720p.mp4")
    audio = scratch / "audio.m4a"
    video_derivatives(source, {"audio": audio})
    if not audio.exists():
        return False
    audio_key = derivative_key(asset_id, "audio")
    with audio.open("rb") as body:
        store.put_if_absent(audio_key, body, content_type=M4A)
    queue.upsert_derivatives(_job(owner_id, asset_id), {"audio": audio_key})
    queue.enqueue_asset_job(_job(owner_id, asset_id), "transcribe")
    return True


def backfill(
    queue: MediaQueue,
    store: BlobStore | None,
    owner_id: UUID,
    *,
    limit: int | None = None,
    apply: bool = False,
    scratch: Path,
) -> dict[str, int]:
    eligible = eligible_assets(queue, owner_id, limit=limit)
    processed = silent = 0
    if apply:
        assert store is not None
        for asset_id, proxy_key in eligible:
            with TemporaryDirectory(dir=scratch) as workdir:
                if process_asset(
                    queue, store, owner_id, asset_id, proxy_key, Path(workdir)
                ):
                    processed += 1
                else:
                    silent += 1
    return {"eligible": len(eligible), "processed": processed, "silent": silent}


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Backfill audio derivatives from existing 720p proxies."
    )
    parser.add_argument(
        "--owner-id", type=UUID, required=True, help="Supabase Auth user ID"
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Extract audio, upsert derivatives, and enqueue transcription",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=100,
        help="Maximum number of videos to consider (default: 100)",
    )
    args = parser.parse_args()

    try:
        url = httpx.URL(os.environ["SUPABASE_URL"])
        if url.scheme != "https" or not url.host or url.userinfo:
            raise ValueError("Invalid Supabase URL")
        key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
        if not key.strip():
            raise ValueError("Missing Supabase service role key")
    except (KeyError, ValueError) as exc:
        parser.exit(
            1, f"backfill-audio: configuration invalid: {type(exc).__name__}\n"
        )

    try:
        with (
            httpx.Client(
                base_url=f"{str(url).rstrip('/')}/rest/v1/",
                headers={"apikey": key, "Authorization": f"Bearer {key}"},
                timeout=20,
            ) as client,
            TemporaryDirectory(prefix="media-backfill-audio-") as scratch_root,
        ):
            queue = MediaQueue(client)
            store = configured_blob_store() if args.apply else None
            summary = backfill(
                queue,
                store,
                args.owner_id,
                limit=args.limit,
                apply=args.apply,
                scratch=Path(scratch_root),
            )
    except (httpx.HTTPError, StorageError, MediaError) as exc:
        parser.exit(
            1,
            f"Media audio backfill failed ({type(exc).__name__}); safe to rerun.\n",
        )

    if args.apply:
        print(
            f"Eligible: {summary['eligible']}  processed: {summary['processed']}"
            f"  silent-skipped: {summary['silent']}"
        )
    else:
        print(f"Eligible videos: {summary['eligible']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
