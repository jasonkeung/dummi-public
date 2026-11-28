import base64
import hashlib
import http.client
import json
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from collections import namedtuple
from contextlib import nullcontext
from pathlib import Path
from select import select
from threading import Event, Thread
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "SyncDaemon"))

from daemon import LocalServer, ValidationSource, legacy_pairs
from engine import GB, Engine, FFmpegVerifier, MediaRejected
from fixtures import DEVICE, TOKEN, MockCloud
from source import MAX_UPLOAD_BYTES, SourceChanged


class SyncTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(directory)
        self.dcim = root / "camera/DCIM"
        self.dcim.mkdir(parents=True)
        self.state = root / "state"
        self.state.mkdir()
        self.source = ValidationSource(self.dcim.parent)
        self.cloud = self.enterContext(MockCloud())
        self.engine = self.new_engine()
        self.addCleanup(self.engine.stop.set)
        self.engine.scan()

    def new_engine(self, verifier=lambda _: None):
        engine = Engine(self.state, self.source, verifier)
        engine.configure(self.cloud.origin, TOKEN, GB)
        return engine

    def pair(self):
        self.engine.pair(self.source.volume.uuid, DEVICE)

    @property
    def connection(self):
        return self.engine.connections[self.source.volume.uuid]

    def clip(self, filename="clip.mp4", data=b"synthetic media"):
        path = self.dcim / filename
        path.write_bytes(data)
        return path

    def stage_and_upload(self):
        self.engine.scan()
        self.engine.upload()

    def states(self):
        with self.engine.store.connection() as db:
            return [
                row["state"]
                for row in db.execute("SELECT state FROM deletes ORDER BY id")
            ]

    def wait_ready(self):
        deadline = time.monotonic() + 5
        while self.connection.state == "preparing" and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertEqual(self.connection.state, "ready")

    def test_pairing_staging_dedupe_and_unsupported_items(self):
        backup = self.clip()
        duplicate = self.clip("second.mp4")
        sidecar = self.clip("clip.srt")
        previews = [self.clip("clip.lrf"), self.clip("second.LRF")]
        oversized = self.clip("large.mov")
        with oversized.open("r+b") as file:
            file.truncate(MAX_UPLOAD_BYTES + 1)
        self.engine.scan()
        self.assertFalse(self.engine.store.all_files())
        self.pair()
        self.engine.scan()
        staged = self.engine.store.all_files()
        self.assertEqual(
            [row["path"] for row in staged], ["DCIM/clip.mp4", "DCIM/second.mp4"]
        )
        keys = [row["id"] for row in staged]
        self.engine.scan()
        self.assertEqual([row["id"] for row in self.engine.store.all_files()], keys)
        self.engine.upload()
        status = self.engine.status()["devices"][0]
        self.assertEqual((status["completedItems"], status["leftItems"]), (2, 2))
        self.assertEqual(len(self.cloud.puts), 1)
        self.engine.clear_verified(self.connection, manual=False)
        self.assertTrue(backup.exists())
        self.engine.clear_verified(self.connection, manual=True)
        self.assertEqual(self.states(), ["deleted", "deleted"])
        self.assertFalse(duplicate.exists())
        self.assertTrue(sidecar.exists() and oversized.exists())
        self.assertTrue(all(preview.exists() for preview in previews))

    def test_cap_and_headroom_block_staging(self):
        self.pair()
        self.clip(data=b"12345")
        self.engine.cap = 4
        self.engine.scan()
        self.assertFalse(self.engine.store.all_files())
        self.engine.cap = GB
        usage = namedtuple("Usage", "total used free")(10 * GB, 5 * GB, 5 * GB)
        with patch("engine.shutil.disk_usage", return_value=usage):
            self.engine.scan()
        self.assertFalse(self.engine.store.all_files())
        self.assertIn("waiting for space", self.engine.status()["devices"][0]["notice"])

    def test_completion_failure_retries_from_staging_after_restart(self):
        self.pair()
        self.clip()
        self.cloud.fail_complete = True
        self.stage_and_upload()
        [row] = self.engine.store.all_files()
        staged = self.engine.staging.path(row["id"], row["path"])
        self.assertEqual(row["state"], "checked")
        self.assertTrue(staged.exists())
        self.cloud.fail_complete = False
        self.new_engine().upload()
        self.assertEqual(self.engine.store.all_files()[0]["state"], "verified")
        self.assertFalse(staged.exists())
        self.assertEqual(len(self.cloud.objects), 1)

    def test_conditional_put_race_requires_complete_and_then_fresh_head_to_clear(self):
        self.pair()
        backup = self.clip()
        self.cloud.race = True
        self.stage_and_upload()
        [sha] = self.cloud.heads
        del self.cloud.objects[sha]
        self.engine.clear_verified(self.connection, manual=True)
        self.assertEqual(self.cloud.heads, [sha, sha])
        self.assertTrue(backup.exists())
        self.assertEqual(self.states(), [])

    def test_unplug_waits_for_current_copy_and_still_uploads_staged_bytes(self):
        self.pair()
        self.clip("a.mp4")
        self.clip("b.mp4")
        entered, resume = Event(), Event()
        copy = self.source.copy_to_staging

        def slow_copy(*args):
            entered.set()
            if not resume.wait(5):
                raise TimeoutError
            return copy(*args)

        with patch.object(self.source, "copy_to_staging", side_effect=slow_copy):
            scan = Thread(target=self.engine.scan, daemon=True)
            scan.start()
            try:
                self.assertTrue(entered.wait(5))
                self.engine.unplug(self.connection.id)
                self.assertEqual(self.connection.state, "preparing")
                self.assertTrue(self.source.mounted)
            finally:
                resume.set()
                scan.join(5)
        self.wait_ready()
        self.engine.upload()
        [row] = self.engine.store.all_files()
        self.assertEqual((row["path"], row["state"]), ("DCIM/a.mp4", "verified"))
        self.assertTrue((self.dcim / "b.mp4").exists())

    def test_auto_free_stops_while_unplug_is_requested_during_fresh_head(self):
        self.pair()
        backup = self.clip()
        self.stage_and_upload()
        self.engine.set_auto_free(self.source.volume.uuid, True)
        self.cloud.on_head = lambda: self.engine.unplug(self.connection.id)
        self.engine.clear_verified(self.connection, manual=False)
        self.wait_ready()
        self.assertTrue(backup.exists())
        self.assertEqual(self.states(), [])

    def test_remount_rejects_stale_connection_actions(self):
        self.pair()
        previous = self.connection.id
        self.engine.unplug(previous)
        self.wait_ready()
        self.source.mounted = True
        self.engine.scan()
        self.assertNotEqual(previous, self.connection.id)
        with self.assertRaisesRegex(ValueError, "connection changed"):
            self.engine.unplug(previous)

    def test_failed_unmount_never_reports_ready_or_resumes_camera_reads(self):
        self.pair()
        previous = self.connection
        with patch.object(self.source, "eject", side_effect=OSError):
            self.engine.unplug(previous.id)
            deadline = time.monotonic() + 5
            while previous.state == "preparing" and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertEqual(previous.state, "connected")
            self.assertTrue(previous.paused.is_set() and self.source.mounted)
        with patch.object(
            self.source, "scan_items", wraps=self.source.scan_items
        ) as read:
            self.engine.scan()
            read.assert_not_called()
        self.engine.unplug(previous.id)
        self.wait_ready()

    def test_crash_reconciliation_never_uses_journal_as_delete_authority(self):
        self.pair()
        missing = self.clip("a.mp4")
        unchanged = self.clip("b.mp4", b"other content")
        self.stage_and_upload()
        for row in self.engine.store.all_files():
            self.engine.store.pending(row["id"])
        missing.unlink()
        self.engine = self.new_engine()
        self.engine.scan()
        self.assertEqual(self.states(), ["missing", "pending_delete"])
        self.assertTrue(unchanged.exists())
        self.cloud.fail_complete = True
        self.engine.clear_verified(self.connection, manual=True)
        self.assertTrue(unchanged.exists())
        self.cloud.fail_complete = False
        self.engine.clear_verified(self.connection, manual=True)
        self.assertEqual(self.states(), ["missing", "deleted"])
        self.assertFalse(unchanged.exists())

    def test_auto_free_removes_only_items_unchanged_after_cloud_confirmation(self):
        self.pair()
        altered = self.clip("a.mp4")
        good = self.clip("b.mp4", b"other content")
        self.stage_and_upload()
        self.engine.set_auto_free(self.source.volume.uuid, True)
        self.cloud.on_head = lambda: altered.write_bytes(b"replacement content")
        self.engine.clear_verified(self.connection, manual=False)
        self.assertTrue(altered.exists())
        self.assertFalse(good.exists())
        self.assertEqual(self.states(), ["pending_delete", "deleted"])
        self.engine.set_auto_free(self.source.volume.uuid, False)
        self.engine.scan()
        self.assertEqual(self.states(), ["changed", "deleted"])

    def test_restart_recovers_a_durable_copy_interrupted_before_rename(self):
        self.pair()
        path = self.clip()
        item = self.source.scan_items(self.source.volume, lambda: False)[0]
        key = "a" * 32
        partial = self.engine.staging.directory / f"{key}.part"
        raw = path.read_bytes()
        partial.write_bytes(raw)
        [pair] = self.engine.store.pairs()
        self.engine.store.stage(
            key,
            pair,
            item,
            hashlib.sha256(raw).hexdigest(),
            base64.b64encode(hashlib.md5(raw, usedforsecurity=False).digest()).decode(),
        )
        self.new_engine().upload()
        self.assertFalse(partial.exists())
        self.assertEqual(self.engine.store.all_files()[0]["state"], "verified")

    def test_symlink_swap_does_not_remove_a_target_outside_the_camera(self):
        path = self.clip()
        outside = self.state / "outside"
        outside.write_bytes(b"not a camera item")
        [item] = self.source.scan_items(self.source.volume, lambda: False)
        path.unlink()
        path.symlink_to(outside)
        with self.assertRaises(SourceChanged):
            self.source.delete_verified(self.source.volume, item, nullcontext)
        self.assertEqual(outside.read_bytes(), b"not a camera item")
        self.assertTrue(path.is_symlink())

    def test_loopback_requires_private_token_and_rejects_browser_requests(self):
        with LocalServer(self.engine, True) as server:
            thread = Thread(
                target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
            )
            thread.start()
            try:
                conn = http.client.HTTPConnection(
                    "127.0.0.1", server.server_port, timeout=5
                )
                for headers, status in [
                    ({}, 403),
                    (
                        {
                            "Authorization": f"Bearer {server.token}",
                            "Origin": "https://example.invalid",
                        },
                        403,
                    ),
                    (
                        {
                            "Authorization": f"Bearer {server.token}",
                            "Host": "other.invalid",
                        },
                        403,
                    ),
                    ({"Authorization": f"Bearer {server.token}"}, 200),
                ]:
                    conn.request("GET", "/status", headers=headers)
                    response = conn.getresponse()
                    self.assertEqual(response.status, status)
                    response.read()
                conn.close()
            finally:
                server.shutdown()
                thread.join(5)

    def test_service_prints_a_private_endpoint_and_stops_with_parent(self):
        root = self.dcim.parent
        (root / ".dummi-synthetic-volume").touch()
        script = Path(sys.path[0]) / "daemon.py"
        with subprocess.Popen(
            [
                sys.executable,
                str(script),
                "--validation-volume",
                str(root),
                "--ffprobe",
                "ffprobe",
                "--ffmpeg",
                "ffmpeg",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        ) as process:
            try:
                self.assertTrue(select([process.stdout], [], [], 5)[0])
                hello = json.loads(process.stdout.readline())
                conn = http.client.HTTPConnection("127.0.0.1", hello["port"], timeout=5)
                try:
                    conn.request(
                        "GET",
                        "/status",
                        headers={"Authorization": f"Bearer {hello['token']}"},
                    )
                    response = conn.getresponse()
                    self.assertEqual(response.status, 200)
                    response.read()
                finally:
                    conn.close()
                process.stdin.close()
                self.assertEqual(process.wait(timeout=5), 0)
            finally:
                if process.poll() is None:
                    process.kill()

    def test_legacy_import_preserves_pair_and_never_reads_credentials(self):
        old_volume = "0294224f-cdc9-41dd-89bc-74893800921c"
        legacy = self.state / "legacy.json"
        self.pair()
        self.engine.set_auto_free(self.source.volume.uuid, True)
        legacy.write_text(
            json.dumps(
                {
                    "paired_volumes": [
                        {"VolumeUUID": self.source.volume.uuid},
                        {"volume_uuid": old_volume},
                    ],
                    "secret_access_key": "fixture",
                }
            )
        )
        with patch("daemon.LEGACY_CONFIG", legacy):
            self.engine.import_pairs(legacy_pairs())
        devices = {row["volume"]: row for row in self.engine.store.pairs()}
        self.assertEqual(set(devices), {old_volume, self.source.volume.uuid})
        self.assertTrue(devices[self.source.volume.uuid]["auto_free"])
        self.assertIsNone(devices[old_volume]["cloud_device"])

    @unittest.skipUnless(
        shutil.which("ffmpeg") and shutil.which("ffprobe"),
        "requires FFmpeg and ffprobe",
    )
    def test_ffmpeg_accepts_complete_video_and_rejects_a_truncated_stream(self):
        clip = self.dcim / "valid.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=32x32:rate=5",
                "-t",
                "2",
                "-c:v",
                "mpeg4",
                "-movflags",
                "+faststart",
                str(clip),
            ],
            check=True,
            timeout=30,
        )
        verify = FFmpegVerifier(shutil.which("ffprobe"), shutil.which("ffmpeg"))
        verify(clip)
        corrupt = self.clip("truncated.mp4", clip.read_bytes()[:-128])
        with self.assertRaises(MediaRejected):
            verify(corrupt)
        self.engine.verifier = verify
        self.pair()
        self.stage_and_upload()
        self.assertEqual(len(self.cloud.puts), 1)
        self.assertTrue(corrupt.exists())
        self.assertIn(
            "rejected", {row["state"] for row in self.engine.store.all_files()}
        )


if __name__ == "__main__":
    unittest.main()
