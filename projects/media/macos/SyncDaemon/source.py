import hashlib
import os
import plistlib
import re
import stat
import subprocess
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Protocol
from uuid import UUID

MEDIA_EXTENSIONS = {".mp4", ".mov", ".jpg", ".jpeg", ".png"}
MAX_UPLOAD_BYTES = 5 * 1024**3 - 5 * 1024**2
CHUNK_SIZE = 1024 * 1024
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK


class SourceChanged(OSError):
    pass


@dataclass(frozen=True)
class Volume:
    uuid: str
    name: str
    root: Path
    disk: str
    mount_device: int


@dataclass(frozen=True)
class Item:
    path: str
    device: int
    inode: int
    size: int
    mtime_ns: int

    @classmethod
    def from_stat(cls, path, info):
        return cls(path, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)

    @property
    def supported(self):
        name = PurePosixPath(self.path).name
        return (
            PurePosixPath(name).suffix.lower() in MEDIA_EXTENSIONS
            and 0 < self.size <= MAX_UPLOAD_BYTES
            and 0 < len(name) <= 255
            and name.isprintable()
            and "\\" not in name
        )


class IngestSource(Protocol):
    def discover_devices(self) -> list[Volume]: ...
    def scan_items(self, volume: Volume, paused) -> list[Item]: ...
    def copy_to_staging(
        self, volume: Volume, item: Item, destination
    ) -> tuple[bytes, bytes]: ...
    def delete_verified(self, volume: Volume, item: Item, authorized) -> None: ...
    def eject(self, volume: Volume) -> None: ...


def _diskutil(*args):
    return subprocess.run(
        ["/usr/sbin/diskutil", *args], check=True, capture_output=True, timeout=15
    ).stdout


class MountedVolumeSource:
    def __init__(self):
        self.mounts = Path("/Volumes")

    def _identify(self, path):
        try:
            local = path.lstat()
            if not stat.S_ISDIR(local.st_mode):
                return None
            info = plistlib.loads(_diskutil("info", "-plist", str(path)))
            disk = info["DeviceIdentifier"]
            if (
                info["MountPoint"] != str(path)
                or (
                    info.get("Internal") is not False
                    and info.get("RemovableMedia") is not True
                )
                or info.get("VirtualOrPhysical") != "Physical"
                or not re.fullmatch(r"disk\d+(?:s\d+)*", disk)
            ):
                return None
            uuid = str(UUID(info["VolumeUUID"]))
            if path.lstat().st_dev == local.st_dev:
                return Volume(
                    uuid,
                    str(info.get("VolumeName") or path.name),
                    path,
                    disk,
                    local.st_dev,
                )
        except (
            OSError,
            ValueError,
            TypeError,
            KeyError,
            plistlib.InvalidFileException,
            subprocess.SubprocessError,
        ):
            return None
        return None

    def discover_devices(self):
        return [
            volume
            for path in sorted(self.mounts.iterdir())
            if (volume := self._identify(path))
        ]

    def verify_mount(self, volume):
        current = self._identify(volume.root)
        if current is None or (current.uuid, current.disk, current.mount_device) != (
            volume.uuid,
            volume.disk,
            volume.mount_device,
        ):
            raise SourceChanged("Camera mount changed")

    @contextmanager
    def _root_fd(self, volume):
        self.verify_mount(volume)
        fd = os.open(volume.root, DIRECTORY_FLAGS)
        try:
            if os.fstat(fd).st_dev != volume.mount_device:
                raise SourceChanged("Camera mount changed")
            yield fd
        finally:
            os.close(fd)

    @contextmanager
    def _parent_fd(self, volume, path):
        parts = path.split("/")
        if (
            len(parts) < 2
            or parts[0] != "DCIM"
            or any(part in {"", ".", ".."} for part in parts)
        ):
            raise ValueError("Invalid camera path")
        with self._root_fd(volume) as root:
            parent = os.dup(root)
            try:
                for part in parts[:-1]:
                    child = os.open(part, DIRECTORY_FLAGS, dir_fd=parent)
                    os.close(parent)
                    parent = child
                    if os.fstat(parent).st_dev != volume.mount_device:
                        raise SourceChanged("Camera directory changed")
                yield parent, parts[-1]
            finally:
                os.close(parent)

    def scan_items(self, volume, paused):
        result = []
        with self._root_fd(volume) as root:
            try:
                dcim = os.open("DCIM", DIRECTORY_FLAGS, dir_fd=root)
            except FileNotFoundError:
                return result
            try:
                self._scan(dcim, volume.mount_device, "DCIM", result, paused)
            finally:
                os.close(dcim)
        return sorted(result, key=lambda item: item.path)

    def _scan(self, fd, device, path, result, paused):
        if os.fstat(fd).st_dev != device:
            return
        with os.scandir(fd) as entries:
            for entry in entries:
                if paused():
                    return
                if entry.name.startswith("."):
                    continue
                info = entry.stat(follow_symlinks=False)
                if info.st_dev != device:
                    continue
                child_path = f"{path}/{entry.name}"
                if stat.S_ISREG(info.st_mode):
                    if entry.name.lower().endswith(".lrf"):
                        continue
                    result.append(Item.from_stat(child_path, info))
                elif stat.S_ISDIR(info.st_mode):
                    child = os.open(entry.name, DIRECTORY_FLAGS, dir_fd=fd)
                    try:
                        self._scan(child, device, child_path, result, paused)
                    finally:
                        os.close(child)

    @staticmethod
    def _check(item, info):
        if not stat.S_ISREG(info.st_mode) or Item.from_stat(item.path, info) != item:
            raise SourceChanged("Camera file changed")

    def copy_to_staging(self, volume, item, destination):
        sha, md5 = hashlib.sha256(), hashlib.md5(usedforsecurity=False)
        with self._parent_fd(volume, item.path) as (parent, name):
            fd = os.open(name, FILE_FLAGS, dir_fd=parent)
            with os.fdopen(fd, "rb") as original:
                self._check(item, os.fstat(fd))
                remaining = item.size
                while remaining:
                    chunk = original.read(min(CHUNK_SIZE, remaining))
                    if not chunk:
                        raise SourceChanged("Camera file was truncated")
                    destination.write(chunk)
                    sha.update(chunk)
                    md5.update(chunk)
                    remaining -= len(chunk)
                self._check(item, os.fstat(fd))
                self._check(item, os.stat(name, dir_fd=parent, follow_symlinks=False))
        return sha.digest(), md5.digest()

    def delete_verified(self, volume, item, authorized):
        with self._parent_fd(volume, item.path) as (parent, name), authorized():
            self._check(item, os.stat(name, dir_fd=parent, follow_symlinks=False))
            os.unlink(name, dir_fd=parent)

    def eject(self, volume):
        self.verify_mount(volume)
        _diskutil("unmount", volume.disk)
        if volume.root.is_mount():
            raise OSError("Camera is still mounted")
