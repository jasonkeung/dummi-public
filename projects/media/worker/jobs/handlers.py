from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.media.storage import BlobStore, derivative_key

from ..queue import Job, MediaQueue
from .metadata import extract_metadata
from .proxy import JPEG, MP4, photo_preview, video_derivatives
from .source import download

Handler = Callable[[MediaQueue, BlobStore, Job, dict, Path], None]


def metadata(
    queue: MediaQueue, store: BlobStore, job: Job, asset: dict, scratch: Path
) -> None:
    source = download(store, asset, scratch)
    queue.update_asset(job, extract_metadata(source, asset))


def generate_proxy(
    queue: MediaQueue, store: BlobStore, job: Job, asset: dict, scratch: Path
) -> None:
    types = {"thumbnail": JPEG}
    if asset["media_type"] == "video":
        types["proxy"] = MP4
    elif asset["media_type"] != "image":
        return

    keys = {kind: derivative_key(job.asset_id, kind) for kind in types}
    paths = {
        kind: scratch / Path(key).name
        for kind, key in keys.items()
        if store.head(key) is None
    }
    if paths:
        source = download(store, asset, scratch)
        if asset["media_type"] == "video":
            video_derivatives(source, paths)
        else:
            photo_preview(source, asset["filename"], paths["thumbnail"])
        for kind, path in paths.items():
            with path.open("rb") as body:
                store.put_if_absent(keys[kind], body, content_type=types[kind])
    queue.upsert_derivatives(job, keys)


HANDLERS: dict[str, Handler] = {
    "extract_metadata": metadata,
    "generate_proxy": generate_proxy,
}


def process(queue: MediaQueue, store: BlobStore, job: Job, scratch_root: Path) -> None:
    asset = queue.asset(job)
    if asset is not None:
        with TemporaryDirectory(dir=scratch_root) as workdir:
            HANDLERS[job.job_type](queue, store, job, asset, Path(workdir))
