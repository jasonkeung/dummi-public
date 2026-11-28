import base64
import os
import re
import shutil
import sqlite3
import subprocess
import time
from collections import Counter, deque
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path, PurePosixPath
from threading import Event, Lock, Thread
from uuid import UUID, uuid4

from cloud import BlobStore, CloudError, PresignedBlobStore, api_origin
from source import IngestSource, SourceChanged, Volume
from store import Store

GB = 10**9
HEADROOM = 5 * GB
DEFAULT_CAP = 100 * GB
DEFAULT_ORIGIN = "http://127.0.0.1:8000"
HEAD_MAX_AGE = 5


class StagingFull(Exception):
    pass


class MediaRejected(Exception):
    pass


class FFmpegVerifier:
    def __init__(self, probe, decode):
        self.probe = probe
        self.decode = decode

    def __call__(self, path):
        format_name = {
            ".png": "png_pipe",
            ".jpg": "jpeg_pipe",
            ".jpeg": "jpeg_pipe",
        }.get(path.suffix, "mov")
        input_args = ["-protocol_whitelist", "file", "-f", format_name]
        options = {"stdin": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        try:
            result = subprocess.run(
                [
                    self.probe,
                    "-v",
                    "error",
                    *input_args,
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=codec_type",
                    "-of",
                    "csv=p=0",
                    str(path),
                ],
                check=True,
                timeout=60,
                stdout=subprocess.PIPE,
                **options,
            )
            if b"video" not in result.stdout.splitlines():
                raise MediaRejected
            subprocess.run(
                [
                    self.decode,
                    "-v",
                    "error",
                    "-xerror",
                    "-abort_on",
                    "empty_output",
                    "-nostdin",
                    *input_args,
                    "-err_detect",
                    "explode",
                    "-i",
                    str(path),
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a?",
                    "-f",
                    "null",
                    "-",
                ],
                check=True,
                timeout=7200,
                stdout=subprocess.DEVNULL,
                **options,
            )
        except subprocess.CalledProcessError as error:
            raise MediaRejected from error


class Staging:
    def __init__(self, directory, store):
        self.directory = directory
        self.store = store
        known = {row["id"]: row for row in store.all_files()}
        for path in directory.iterdir():
            if not path.is_file() or path.is_symlink():
                continue
            row = known.get(path.stem)
            orphan = (
                row is None
                and path.suffix == ".part"
                and re.fullmatch(r"[0-9a-f]{32}", path.stem)
            )
            verified = (
                row
                and row["state"] == "verified"
                and path == self.path(row["id"], row["path"])
            )
            if orphan or verified:
                path.unlink()
        for row in known.values():
            if row["state"] == "writing":
                self.promote(row["id"], row["path"])

    def path(self, key, original):
        return self.directory / (key + PurePosixPath(original).suffix.lower())

    def copy(self, cap, source, volume, pair, item):
        used = sum(path.lstat().st_size for path in self.directory.iterdir())
        if (
            used + item.size > cap
            or shutil.disk_usage(self.directory).free - item.size < HEADROOM
        ):
            raise StagingFull
        key = uuid4().hex
        partial = self.directory / (key + ".part")
        recorded = False
        try:
            with partial.open("xb") as output:
                sha, md5 = source.copy_to_staging(volume, item, output)
                output.flush()
                os.fsync(output.fileno())
            self.sync_directory()
            self.store.stage(
                key, pair, item, sha.hex(), base64.b64encode(md5).decode("ascii")
            )
            recorded = True
            self.promote(key, item.path)
        finally:
            if not recorded:
                partial.unlink(missing_ok=True)

    def promote(self, key, original):
        destination = self.path(key, original)
        partial = self.directory / (key + ".part")
        if partial.exists():
            partial.rename(destination)
            self.sync_directory()
        if destination.is_file():
            self.store.state(key, "staged")

    def sync_directory(self):
        fd = os.open(self.directory, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


@dataclass
class Connection:
    volume: Volume
    id: str = field(default_factory=lambda: str(uuid4()))
    paused: Event = field(default_factory=Event)
    io: Lock = field(default_factory=Lock)
    clearing: Lock = field(default_factory=Lock)
    items: list = field(default_factory=list)
    state: str = "connected"
    mounted: bool = True
    notice: str | None = None
    started: float = field(default_factory=time.monotonic)
    initial_bytes: int | None = None


@dataclass(frozen=True)
class CloudSettings:
    origin: str
    client: BlobStore | None


class Engine:
    def __init__(self, directory: Path, source: IngestSource, verifier):
        self.store = Store(directory)
        staging = directory / "staging"
        staging.mkdir(mode=0o700, exist_ok=True)
        if staging.is_symlink() or staging.stat().st_mode & 0o077:
            raise OSError("Staging must be private")
        self.staging = Staging(staging, self.store)
        self.source = source
        self.verifier = verifier
        self.state = Lock()
        self.stop = Event()
        self.rescan = Event()
        self.wake_upload = Event()
        self.connections = {}
        self.mount_generation = 0
        self.diagnostics = deque(maxlen=50)
        self.cloud = CloudSettings(DEFAULT_ORIGIN, None)
        self.cap = DEFAULT_CAP
        self.upload_error = None
        self.retry_at = {}

    def start(self):
        Thread(target=self._loop, args=(self.rescan, 3, self.scan), daemon=True).start()
        Thread(
            target=self._loop, args=(self.wake_upload, 15, self.upload), daemon=True
        ).start()

    def _loop(self, wake, interval, operation):
        while not self.stop.is_set():
            wake.clear()
            try:
                operation()
            except (OSError, sqlite3.Error, subprocess.SubprocessError):
                self.log(
                    "Backup could not continue. Check the camera and local storage."
                )
            wake.wait(interval)

    def log(self, message):
        with self.state:
            if not self.diagnostics or self.diagnostics[-1] != message:
                self.diagnostics.append(message)

    def configure(self, url, token, cap):
        origin = api_origin(url)
        if not isinstance(token, str) or (
            token and not re.fullmatch(r"dm_[A-Za-z0-9_-]{43}", token)
        ):
            raise ValueError("Invalid cloud connection token")
        if type(cap) is not int or not GB <= cap <= 10_000 * GB:
            raise ValueError("Choose a staging limit from 1 to 10,000 GB")
        client = PresignedBlobStore(origin, token) if token else None
        with self.state:
            self.cloud = CloudSettings(origin, client)
            self.cap = cap
            self.retry_at.clear()
        self.rescan.set()
        self.wake_upload.set()

    def cloud_devices(self):
        client = self.cloud.client
        if not client:
            return []
        return client.devices()

    def pair(self, volume, cloud_device):
        volume = str(UUID(volume))
        cloud_device = str(UUID(cloud_device))
        cloud = self.cloud
        if cloud.client is None or not any(
            row.get("id") == cloud_device for row in cloud.client.devices()
        ):
            raise ValueError("Choose an existing Drive device")
        with self.state:
            if self.cloud is not cloud:
                raise ValueError("Cloud connection changed. Try again.")
            current = self.connections.get(volume)
            name = (
                current.volume.name
                if current and current.mounted
                else next(
                    (
                        row["name"]
                        for row in self.store.pairs()
                        if row["volume"] == volume
                    ),
                    None,
                )
            )
            if name is None:
                raise ValueError("Connect the camera before pairing")
            self.store.pair(volume, name, cloud.origin, cloud_device)
        self.rescan.set()

    def import_pairs(self, pairs):
        with self.state:
            existing = {pair["volume"] for pair in self.store.pairs()}
            for volume, name in pairs:
                if volume not in existing:
                    self.store.pair(volume, name)
                    existing.add(volume)

    def disk_disappeared(self, disk):
        with self.state:
            self.mount_generation += 1
            for connection in self.connections.values():
                if connection.volume.disk == disk and connection.mounted:
                    connection.mounted = False
                    connection.paused.set()
        self.rescan.set()

    def set_auto_free(self, volume, enabled):
        if type(enabled) is not bool:
            raise ValueError("Invalid camera setting")
        with self.state:
            if not self.store.auto_free(str(UUID(volume)), enabled):
                raise ValueError("Pair the camera before changing this setting")
        self.rescan.set()

    def _mounted(self, volumes, generation):
        occurrences = Counter(volume.uuid for volume in volumes)
        seen = {
            volume.uuid: volume for volume in volumes if occurrences[volume.uuid] == 1
        }
        with self.state:
            if generation != self.mount_generation:
                return []
            for uuid, connection in self.connections.items():
                if connection.volume != seen.get(uuid):
                    connection.mounted = False
                    connection.paused.set()
            for uuid, volume in seen.items():
                previous = self.connections.get(uuid)
                if not previous or not previous.mounted or previous.state == "ready":
                    self.connections[uuid] = Connection(volume)
            for uuid in list(self.connections):
                connection = self.connections[uuid]
                if not connection.mounted and connection.state not in {
                    "preparing",
                    "ready",
                }:
                    del self.connections[uuid]
            return [self.connections[uuid] for uuid in seen]

    def _pair(self, connection):
        return next(
            (
                row
                for row in self.store.pairs()
                if row["volume"] == connection.volume.uuid
            ),
            None,
        )

    @staticmethod
    def _active_pair(pair, cloud):
        return (
            pair
            and pair["origin"] == cloud.origin
            and pair["cloud_device"]
            and cloud.client
        )

    def scan(self):
        with self.state:
            generation = self.mount_generation
        connections = self._mounted(self.source.discover_devices(), generation)
        for connection in connections:
            if self.stop.is_set():
                return
            pair = self._pair(connection)
            cloud = self.cloud
            if not self._active_pair(pair, cloud):
                continue
            try:
                self._stage_camera(connection, pair, cloud)
            except (OSError, sqlite3.Error, subprocess.SubprocessError):
                self.log("Could not read the camera. Check its connection.")
                continue
            if pair["auto_free"]:
                self._start_clear(connection, manual=False)

    def _stage_camera(self, c, pair, cloud):
        with c.io:
            if c.paused.is_set():
                return
            items = self.source.scan_items(c.volume, c.paused.is_set)
            if c.paused.is_set():
                return
            self._recover_deletes(c, items)
            rows = self.store.rows(pair)
            with self.state:
                c.items = items
                c.notice = None
                if c.initial_bytes is None and any(item.supported for item in items):
                    c.initial_bytes = sum(
                        item.size
                        for item in items
                        if rows.get(item, {}).get("state") == "verified"
                    )
                    c.started = time.monotonic()
        for item in items:
            if not item.supported or item in rows:
                continue
            with c.io:
                if (
                    self.stop.is_set()
                    or c.paused.is_set()
                    or self.cloud is not cloud
                    or self._pair(c) != pair
                ):
                    break
                try:
                    self.staging.copy(self.cap, self.source, c.volume, pair, item)
                except StagingFull:
                    with self.state:
                        c.notice = "Backup is waiting for space on this Mac."
                    break
                except OSError:
                    self.log(
                        "A camera item could not be copied. It was left on the camera."
                    )
                    continue
            self.wake_upload.set()

    def _recover_deletes(self, connection, items):
        current = {item.path: item for item in items}
        for row in self.store.pending_deletes(connection.volume.uuid):
            item = current.get(row["path"])
            if item is None:
                self.store.finish_delete(row["transaction_id"], "missing")
            elif item != self.store.item(row):
                self.store.finish_delete(row["transaction_id"], "changed")

    def upload(self):
        for row in self.store.all_files():
            if self.stop.is_set():
                return
            cloud = self.cloud
            path = self.staging.path(row["id"], row["path"])
            if row["state"] == "verified":
                path.unlink(missing_ok=True)
                continue
            if (
                row["state"] not in {"staged", "checked"}
                or not cloud.client
                or row["origin"] != cloud.origin
                or self.retry_at.get(row["id"], 0) > time.monotonic()
            ):
                continue
            try:
                if row["state"] == "staged":
                    self.verifier(path)
                    self.store.state(row["id"], "checked")
                if self.cloud is not cloud or self.stop.is_set():
                    continue
                cloud.client.upload(row, path)
                self.store.state(row["id"], "verified")
                path.unlink()
                self.retry_at.pop(row["id"], None)
                self.rescan.set()
            except MediaRejected:
                self.store.state(row["id"], "rejected")
                self.log("A damaged item was left on the camera.")
            except (OSError, CloudError, subprocess.SubprocessError):
                self.retry_at[row["id"]] = time.monotonic() + 30
                self.log("A backup could not finish. Dummi Media will try again.")
        self.upload_error = bool(self.retry_at)

    def _connection(self, connection_id):
        with self.state:
            for c in self.connections.values():
                if c.id == connection_id and c.mounted:
                    return c
        raise ValueError("The camera connection changed")

    def unplug(self, connection_id):
        c = self._connection(connection_id)
        if not self._pair(c):
            raise ValueError("Pair the camera before preparing it to unplug")
        with self.state:
            if not c.mounted:
                raise ValueError("The camera connection changed")
            if c.state in {"preparing", "ready"}:
                return
            c.paused.set()
            c.state = "preparing"
            c.notice = None
        Thread(target=self._unmount, args=(c,), daemon=True).start()

    def _unmount(self, c):
        try:
            with c.io:
                self.source.eject(c.volume)
        except (OSError, subprocess.SubprocessError):
            with self.state:
                c.state = "connected"
                c.notice = "The camera is still in use. Close other apps and try again."
            self.log("Safe unmount did not finish. The camera remained paused.")
            return
        with self.state:
            self.mount_generation += 1
            c.mounted = False
            c.state = "ready"
        self.rescan.set()

    def clear(self, connection_id):
        connection = self._connection(connection_id)
        if connection.paused.is_set() or not self._active_pair(
            self._pair(connection), self.cloud
        ):
            raise ValueError("The camera is not ready to free space")
        self._start_clear(connection, manual=True)

    def _start_clear(self, connection, *, manual):
        if not connection.paused.is_set() and connection.clearing.acquire(
            blocking=False
        ):
            Thread(
                target=self._clear_thread, args=(connection, manual), daemon=True
            ).start()

    def _clear_thread(self, connection, manual):
        try:
            self.clear_verified(connection, manual=manual)
        except (OSError, sqlite3.Error):
            self.log("Could not free space. Unchecked items were left on the camera.")
        finally:
            connection.clearing.release()

    def clear_verified(self, c, *, manual):
        pair = self._pair(c)
        cloud = self.cloud
        if not self._active_pair(pair, cloud) or (not manual and not pair["auto_free"]):
            return
        rows = self.store.rows(pair)
        with self.state:
            items = c.items.copy()
        for item in items:
            if self.stop.is_set() or c.paused.is_set():
                return
            row = rows.get(item)
            if not item.supported or not row or row["state"] != "verified":
                continue
            checked = time.monotonic()
            try:
                cloud.client.verify(row)
            except CloudError:
                self.log("Could not recheck a backup. The item was left on the camera.")
                continue

            def changed(checked=checked):
                return (
                    self.stop.is_set()
                    or c.paused.is_set()
                    or self.cloud is not cloud
                    or self._pair(c) != pair
                    or time.monotonic() - checked > HEAD_MAX_AGE
                )

            @contextmanager
            def authorized():
                with self.state:
                    if changed():
                        raise SourceChanged("Clear authorization changed")
                    yield

            if not c.io.acquire(timeout=1):
                if manual and not c.paused.is_set():
                    with self.state:
                        c.notice = "The camera is busy backing up. Free up space again when it finishes."
                continue
            try:
                if changed():
                    return
                transaction = self.store.pending(row["id"])
                try:
                    self.source.delete_verified(c.volume, item, authorized)
                except (FileNotFoundError, SourceChanged, subprocess.SubprocessError):
                    self.log("A camera item changed. It was not cleared.")
                    continue
                self.store.finish_delete(transaction, "deleted")
                with self.state:
                    c.items = [entry for entry in c.items if entry != item]
            finally:
                c.io.release()

    def status(self):
        pairs = {row["volume"]: row for row in self.store.pairs()}
        with self.state:
            cloud = self.cloud
            diagnostics = list(self.diagnostics)
            connections = [
                replace(c, items=c.items.copy()) for c in self.connections.values()
            ]
        devices = [
            self._status(c, pairs.get(c.volume.uuid), cloud) for c in connections
        ]
        for volume, pair in pairs.items():
            if not any(device["volume"] == volume for device in devices):
                devices.append(self._saved_device(pair, cloud))
        return {
            "devices": devices,
            "diagnostics": diagnostics,
            "uploadWaiting": self.upload_error,
            "cloudConnected": cloud.client is not None,
        }

    @staticmethod
    def _saved_device(pair, cloud):
        return {
            "volume": pair["volume"],
            "name": pair["name"],
            "paired": True,
            "cloudDevice": pair["cloud_device"]
            if pair["origin"] == cloud.origin
            else None,
            "autoFree": bool(pair["auto_free"]),
            "state": "disconnected",
        }

    def _status(self, c, pair, cloud):
        status = (
            self._saved_device(pair, cloud)
            if pair
            else {
                "volume": c.volume.uuid,
                "name": c.volume.name,
                "paired": False,
                "autoFree": False,
            }
        )
        status.update(
            connectionId=c.id, state=c.state, notice=c.notice, paused=c.paused.is_set()
        )
        if not self._active_pair(pair, cloud):
            return status
        rows = self.store.rows(pair)
        supported = [item for item in c.items if item.supported]
        done = [
            item for item in supported if rows.get(item, {}).get("state") == "verified"
        ]
        left = [
            item
            for item in c.items
            if not item.supported or rows.get(item, {}).get("state") == "rejected"
        ]
        total_bytes = sum(item.size for item in supported)
        completed_bytes = sum(item.size for item in done)
        remaining = total_bytes - completed_bytes
        progressed = completed_bytes - (c.initial_bytes or 0)
        if remaining > 0 and c.state == "connected" and not c.paused.is_set():
            status["state"] = "backing-up"
            if progressed > 0:
                status["etaSeconds"] = int(
                    remaining * (time.monotonic() - c.started) / progressed
                )
        status.update(
            completedItems=len(done),
            totalItems=len(supported),
            completedBytes=completed_bytes,
            totalBytes=total_bytes,
            verifiedBytes=0 if c.paused.is_set() else completed_bytes,
            leftItems=len(left),
        )
        return status
