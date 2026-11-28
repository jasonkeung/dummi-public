import json
import logging
import os
import signal
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import contextmanager
from pathlib import Path
from shutil import rmtree
from tempfile import TemporaryDirectory
from threading import Event
from time import monotonic
from uuid import uuid4

import httpx

from backend.media.config import configured_blob_store
from backend.media.storage import BlobStore, StorageError

from .jobs.handlers import HANDLERS, process
from .jobs.source import MediaError
from .queue import Job, MediaQueue

LOGGER = logging.getLogger("media-worker")
POLL_SECONDS = 5


def log(event: str, *, level: int = logging.INFO, **fields) -> None:
    LOGGER.log(level, json.dumps({"event": event, **fields}))


def execute(queue: MediaQueue, store: BlobStore, job: Job, scratch_root: Path) -> None:
    labels = {"job_id": job.id, "job_type": job.job_type, "attempt": job.attempts}
    log("job_started", **labels)
    error = None
    try:
        process(queue, store, job, scratch_root)
    except (MediaError, StorageError) as exc:
        error = str(exc)
    except Exception as exc:  # noqa: BLE001
        # Decoder and HTTP exceptions can include private request or media data.
        error = type(exc).__name__
    try:
        if not queue.finish(job, error):
            log("claim_lost", level=logging.WARNING, **labels)
            return
    except (httpx.HTTPError, ValueError) as exc:
        log(
            "job_finish_failed", level=logging.ERROR, error=type(exc).__name__, **labels
        )
        return
    if error is None:
        log("job_succeeded", **labels)
    elif job.attempts < job.max_attempts:
        log("job_retry_scheduled", level=logging.WARNING, error=error, **labels)
    else:
        log("job_failed", level=logging.ERROR, error=error, **labels)


def poll(
    queue: MediaQueue,
    store: BlobStore,
    scratch_root: Path,
    shutdown: Event,
    concurrency: int,
) -> None:
    worker_id = uuid4().hex
    job_types = list(HANDLERS)
    tasks = set()
    next_recovery = 0.0
    with ThreadPoolExecutor(max_workers=concurrency) as executor:
        while not shutdown.is_set():
            tasks = {task for task in tasks if not task.done()}
            if len(tasks) >= concurrency:
                wait(tasks, timeout=POLL_SECONDS, return_when=FIRST_COMPLETED)
                continue
            try:
                if monotonic() >= next_recovery:
                    next_recovery = monotonic() + 60
                    queue.recover_expired(job_types)
                if shutdown.is_set():
                    break
                job = queue.claim(worker_id, job_types)
            except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
                log("queue_poll_failed", level=logging.ERROR, error=type(exc).__name__)
                shutdown.wait(POLL_SECONDS)
                continue
            if job is None:
                shutdown.wait(POLL_SECONDS)
            else:
                tasks.add(executor.submit(execute, queue, store, job, scratch_root))
        log("worker_draining")


@contextmanager
def scratch():
    configured = os.getenv("MEDIA_WORKER_SCRATCH")
    if not configured:
        with TemporaryDirectory(prefix="media-worker-") as directory:
            yield Path(directory)
        return
    # One worker process owns this dedicated container directory.
    directory = Path(configured) / "jobs"
    if directory.exists():
        rmtree(directory)
    directory.mkdir(mode=0o700, parents=True)
    try:
        yield directory
    finally:
        rmtree(directory)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    shutdown = Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: shutdown.set())
    try:
        concurrency = int(os.getenv("MEDIA_WORKER_CONCURRENCY", "1"))
        if not 1 <= concurrency <= 2:
            raise ValueError("MEDIA_WORKER_CONCURRENCY must be 1 or 2")
        url = httpx.URL(os.environ["SUPABASE_URL"])
        if (
            url.scheme != "https"
            or not url.host
            or url.userinfo
            or url.query
            or url.fragment
        ):
            raise ValueError("Invalid Supabase URL")
        key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
        if not key.strip():
            raise ValueError("Missing Supabase service role key")
        store = configured_blob_store()
    except (ValueError, KeyError, StorageError) as exc:
        log(
            "worker_configuration_invalid",
            level=logging.ERROR,
            error=type(exc).__name__,
        )
        return 1
    with (
        httpx.Client(
            base_url=f"{str(url).rstrip('/')}/rest/v1/",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
            timeout=20,
        ) as client,
        scratch() as scratch_root,
    ):
        log("worker_started", concurrency=concurrency)
        poll(MediaQueue(client), store, scratch_root, shutdown, concurrency)
    log("worker_stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
