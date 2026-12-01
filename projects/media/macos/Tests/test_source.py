import plistlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "SyncDaemon"))
from source import MountedVolumeSource


class MountedVolumeSourceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.mount = Path(self.temp.name) / "DJI"
        self.mount.mkdir()
        self.source = MountedVolumeSource()
        self.source.mounts = self.mount.parent
        self.uuid = "06ad04e5-ee44-451d-99be-33783c11733f"
        self.partition = {
            "MountPoint": str(self.mount),
            "DeviceIdentifier": "disk84s1",
            "ParentWholeDisk": "disk84",
            "WholeDisk": False,
            "Internal": False,
            "RemovableMedia": True,
            "BusProtocol": "USB",
            "VolumeUUID": self.uuid.upper(),
        }
        self.whole = {
            "DeviceIdentifier": "disk84",
            "WholeDisk": True,
            "VirtualOrPhysical": "Physical",
        }

    def mock_diskutil(self, partition, *whole):
        return patch(
            "source._diskutil",
            side_effect=[plistlib.dumps(doc) for doc in (partition, *whole)],
        )

    def test_partition_without_class_uses_its_physical_whole_disk(self):
        with self.mock_diskutil(self.partition, self.whole) as diskutil:
            [volume] = self.source.discover_devices()
        self.assertEqual(volume.uuid, self.uuid)
        self.assertEqual(volume.disk, "disk84s1")
        self.assertEqual(volume.root, self.mount)
        self.assertEqual(
            diskutil.call_args_list,
            [call("info", "-plist", str(self.mount)), call("info", "-plist", "disk84")],
        )

    def test_virtual_or_unverified_whole_disk_is_not_discovered(self):
        for whole in (
            dict(self.whole, VirtualOrPhysical="Virtual"),
            {"DeviceIdentifier": "disk84", "WholeDisk": True},
            dict(self.whole, DeviceIdentifier="disk85"),
            dict(self.whole, WholeDisk=False),
            [],
        ):
            with self.subTest(whole=whole), self.mock_diskutil(self.partition, whole):
                self.assertEqual(self.source.discover_devices(), [])

    def test_invalid_or_unrelated_parent_is_never_queried(self):
        for parent in ("disk8", "disk85", "disk84s1", "/dev/disk84"):
            with (
                self.subTest(parent=parent),
                self.mock_diskutil(dict(self.partition, ParentWholeDisk=parent)) as diskutil,
            ):
                self.assertEqual(self.source.discover_devices(), [])
                diskutil.assert_called_once_with("info", "-plist", str(self.mount))

    def test_physical_whole_mount_needs_no_second_lookup(self):
        whole_mount = dict(self.partition, **self.whole)
        with self.mock_diskutil(whole_mount) as diskutil:
            [volume] = self.source.discover_devices()
        self.assertEqual(volume.disk, "disk84")
        diskutil.assert_called_once_with("info", "-plist", str(self.mount))
