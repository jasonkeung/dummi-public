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
VIDEO_EXTENSIONS = {".mp4", ".mov"}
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
    def prepare_delete(self, volume: Volume, item: Item, expected_sha256: str, cancelled): ...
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
                or not re.fullmatch(r"disk\d+(?:s\d+)*", disk)
                or not self._is_physical_disk(disk, info)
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

    @staticmethod
    def _is_physical_disk(disk, info):
        # diskutil reports VirtualOrPhysical on the whole device, not on
        # ordinary filesystem partitions such as an ExFAT camera card.
        if info.get("WholeDisk") is True:
            return (
                re.fullmatch(r"disk\d+", disk) is not None
                and info.get("VirtualOrPhysical") == "Physical"
            )
        parent = info.get("ParentWholeDisk")
        if (
            not isinstance(parent, str)
            or not re.fullmatch(r"disk\d+", parent)
            or not disk.startswith(parent + "s")
        ):
            return False
        whole = plistlib.loads(_diskutil("info", "-plist", parent))
        return (
            isinstance(whole, dict)
            and whole.get("DeviceIdentifier") == parent
            and whole.get("WholeDisk") is True
            and whole.get("VirtualOrPhysical") == "Physical"
        )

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
        with self._directory_fd(volume, parts[:-1]) as parent:
            yield parent, parts[-1]

    @contextmanager
    def _directory_fd(self, volume, parts):
        with self._root_fd(volume) as root:
            parent = os.dup(root)
            try:
                for part in parts:
                    child = os.open(part, DIRECTORY_FLAGS, dir_fd=parent)
                    os.close(parent)
                    parent = child
                    if os.fstat(parent).st_dev != volume.mount_device:
                        raise SourceChanged("Camera directory changed")
                yield parent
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

    @contextmanager
    def prepare_delete(self, volume, item, expected_sha256, cancelled):
        """Hash and pin the source while the caller checks the cloud backup."""
        if cancelled():
            raise SourceChanged("Clear cancelled")
        with self._parent_fd(volume, item.path) as (parent, name):
            parent_snapshot = os.fstat(parent)
            entry = os.stat(name, dir_fd=parent, follow_symlinks=False)
            self._check(item, entry)
            fd = os.open(name, FILE_FLAGS, dir_fd=parent)
            with os.fdopen(fd, "rb", buffering=0) as original:
                snapshot = os.fstat(fd)
                self._check(item, snapshot)
                if entry.st_ctime_ns != snapshot.st_ctime_ns:
                    raise SourceChanged("Camera file changed")

                def unchanged(directory, leaf):
                    for info in (
                        os.fstat(fd),
                        os.stat(leaf, dir_fd=directory, follow_symlinks=False),
                    ):
                        self._check(item, info)
                        if info.st_ctime_ns != snapshot.st_ctime_ns:
                            raise SourceChanged("Camera file changed")

                sha = hashlib.sha256()
                remaining = item.size
                while remaining:
                    if cancelled():
                        raise SourceChanged("Clear cancelled")
                    chunk = original.read(min(CHUNK_SIZE, remaining))
                    if not chunk:
                        raise SourceChanged("Camera file was truncated")
                    sha.update(chunk)
                    remaining -= len(chunk)
                if cancelled() or sha.hexdigest() != expected_sha256:
                    raise SourceChanged("Camera file could not be verified")
                unchanged(parent, name)

                def unlink(authorized):
                    # Reopen the current camera path after the cloud check, not
                    # just the retained directory which could have been moved.
                    with self._parent_fd(volume, item.path) as (current, leaf):
                        if not os.path.samestat(parent_snapshot, os.fstat(current)):
                            raise SourceChanged("Camera directory changed")
                        with authorized() as check_freshness:
                            unchanged(current, leaf)
                            check_freshness()
                            os.unlink(leaf, dir_fd=current)
                    if PurePosixPath(name).suffix.lower() in VIDEO_EXTENSIONS:
                        return lambda: self._remove_video_previews(
                            volume, item.path, parent_snapshot, cancelled
                        )

                yield unlink

    def _remove_video_previews(self, volume, path, parent_snapshot, cancelled):
        # The caller still owns the camera I/O lock. Never infer preview roots
        # from the camera's metadata or look recursively outside these paths.
        parts = path.split("/")
        stem = PurePosixPath(parts[-1]).stem.casefold()
        if cancelled():
            return True
        try:
            with self._parent_fd(volume, path) as (parent, _):
                if not os.path.samestat(parent_snapshot, os.fstat(parent)):
                    return False
                # Two videos sharing a stem can share their preview files.
                with os.scandir(parent) as entries:
                    if any(
                        PurePosixPath(entry.name).stem.casefold() == stem
                        and PurePosixPath(entry.name).suffix.lower() in VIDEO_EXTENSIONS
                        for entry in entries
                    ):
                        return True
                clean = self._unlink_previews(
                    parent, volume.mount_device, stem, {".lrf"}, cancelled
                )
        except FileNotFoundError:
            return True
        except OSError:
            return False
        if len(parts) > 2 and not cancelled():
            try:
                with self._directory_fd(volume, ("MISC", "THM", *parts[1:-1])) as parent:
                    clean = self._unlink_previews(
                        parent, volume.mount_device, stem, {".thm", ".scr"}, cancelled
                    ) and clean
            except FileNotFoundError:
                pass
            except OSError:
                clean = False
        return clean

    @staticmethod
    def _unlink_previews(parent, device, stem, suffixes, cancelled):
        def eligible(info):
            return (
                stat.S_ISREG(info.st_mode)
                and info.st_dev == device
                and info.st_nlink == 1
            )

        clean = True
        with os.scandir(parent) as entries:
            for entry in entries:
                if cancelled():
                    break
                name = PurePosixPath(entry.name)
                if name.stem.casefold() != stem or name.suffix.lower() not in suffixes:
                    continue
                try:
                    before = os.stat(entry.name, dir_fd=parent, follow_symlinks=False)
                    if not eligible(before):
                        continue
                    fd = os.open(entry.name, FILE_FLAGS, dir_fd=parent)
                    try:
                        pinned = os.fstat(fd)
                        current = os.stat(entry.name, dir_fd=parent, follow_symlinks=False)
                        if (
                            eligible(pinned)
                            and eligible(current)
                            and os.path.samestat(before, pinned)
                            and os.path.samestat(pinned, current)
                            and not cancelled()
                        ):
                            os.unlink(entry.name, dir_fd=parent)
                    finally:
                        os.close(fd)
                except FileNotFoundError:
                    continue
                except OSError:
                    clean = False
        return clean

    def eject(self, volume):
        self.verify_mount(volume)
        _diskutil("unmount", volume.disk)
        if volume.root.is_mount():
            raise OSError("Camera is still mounted")
