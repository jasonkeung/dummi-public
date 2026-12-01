import base64
import hashlib
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from collections import namedtuple
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from select import select
from threading import Event, Thread
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "SyncDaemon"))

from daemon import LocalServer, ValidationSource, legacy_pairs
from engine import GB, HEAD_MAX_AGE, Engine, FFmpegVerifier, MediaRejected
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

    def rewrite_preserving_clear_metadata(self, path, data):
        before = path.stat()
        path.write_bytes(data)
        os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
        after = path.stat()
        self.assertEqual(
            (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns),
            (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns),
        )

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
        self.assertTrue(all(not preview.exists() for preview in previews))

    def preview_fixture(self):
        subpath = "100MEDIA/CLIPS"
        (self.dcim / subpath).mkdir(parents=True)
        root = self.dcim.parent
        thumbnails = root / "MISC/THM" / subpath
        thumbnails.mkdir(parents=True)
        video = self.clip(f"{subpath}/DJI_001.MP4", b"verified bytes")
        companions = [
            self.clip(f"{subpath}/dji_001.LrF"),
            thumbnails / "Dji_001.ThM",
            thumbnails / "DJI_001.SCR",
        ]
        for path in companions[1:]:
            path.write_bytes(b"preview")
        return video, thumbnails, companions

    def test_clear_removes_only_matching_dji_previews(self):
        video, thumbnails, companions = self.preview_fixture()
        other_folder = thumbnails.parent / "OTHER"
        other_folder.mkdir()
        index = self.dcim.parent / "MISC/IDX"
        index.mkdir()
        untouched = [
            video.with_name("DJI_002.LRF"),
            video.with_suffix(".srt"),
            video.with_suffix(".DNG"),
            thumbnails / "DJI_002.THM",
            thumbnails / "DJI_002.SCR",
            thumbnails / "DJI_001.LRF",
            other_folder / "DJI_001.THM",
            index / "DJI_001.SCR",
            self.dcim.parent / "MISC/OP-041.db",
        ]
        for path in untouched:
            path.write_bytes(b"keep")
        self.pair()
        self.stage_and_upload()
        self.engine.clear_verified(self.connection, manual=True)
        self.assertFalse(video.exists())
        self.assertTrue(all(not path.exists() for path in companions))
        self.assertTrue(all(path.read_bytes() == b"keep" for path in untouched))
        self.assertEqual(self.states(), ["deleted"])
        self.assertEqual(self.clear_status()["removedBytes"], len(b"verified bytes"))

    def test_clear_preserves_symlinked_preview_paths_and_hardlinks(self):
        video, thumbnails, companions = self.preview_fixture()
        external = self.state / "external"
        external.mkdir()
        target = external / "outside.bin"
        target.write_bytes(b"outside camera")
        companions[0].unlink()
        companions[0].symlink_to(target)
        companions[1].unlink()
        os.link(target, companions[1])
        companions[2].unlink()
        companions[2].mkdir()
        self.pair()
        self.stage_and_upload()
        self.engine.clear_verified(self.connection, manual=True)
        self.assertFalse(video.exists())
        self.assertTrue(companions[0].is_symlink())
        self.assertTrue(os.path.samefile(target, companions[1]))
        self.assertTrue(companions[2].is_dir())

        # A different verified video must not cause traversal via MISC/THM.
        self.clip("100MEDIA/CLIPS/DJI_002.MOV", b"distinct video")
        outside_thm = external / "100MEDIA/CLIPS"
        outside_thm.mkdir(parents=True)
        outside_preview = outside_thm / "DJI_002.THM"
        outside_preview.write_bytes(b"outside preview")
        thm = thumbnails.parents[1]
        thm.rename(thm.with_name("THM-preserved"))
        thm.symlink_to(external, target_is_directory=True)
        self.stage_and_upload()
        self.engine.clear_verified(self.connection, manual=True)
        self.assertTrue(thm.is_symlink())
        self.assertEqual(outside_preview.read_bytes(), b"outside preview")
        self.assertEqual(target.read_bytes(), b"outside camera")
        self.assertEqual(self.states(), ["deleted", "deleted"])

    def test_failed_original_clear_leaves_all_dji_previews(self):
        video, _, companions = self.preview_fixture()
        self.pair()
        self.stage_and_upload()
        self.rewrite_preserving_clear_metadata(video, b"modified bytes")
        self.engine.clear_verified(self.connection, manual=True)
        self.assertTrue(video.exists())
        self.assertTrue(all(path.is_file() for path in companions))
        self.assertEqual(self.states(), [])

    def test_failed_original_unlink_never_attempts_preview_removal(self):
        video, _, companions = self.preview_fixture()
        self.pair()
        self.stage_and_upload()
        with patch("source.os.unlink", side_effect=PermissionError("synthetic unlink error")) as unlink:
            self.engine.clear_verified(self.connection, manual=True)
            unlink.assert_called_once()
            self.assertEqual(unlink.call_args.args[0], video.name)
        self.assertTrue(video.exists() and all(path.is_file() for path in companions))
        self.assertEqual(self.states(), ["pending_delete"])
        self.assertEqual(self.clear_status()["removedItems"], 0)

    def test_preview_unlink_failure_leaves_original_clear_completed(self):
        video, _, companions = self.preview_fixture()
        self.pair()
        self.stage_and_upload()
        unlink = os.unlink

        def remove(name, **kwargs):
            if name == companions[0].name:
                self.assertFalse(video.exists())
                self.assertEqual(self.states(), ["deleted"])
                raise PermissionError("synthetic preview error")
            return unlink(name, **kwargs)

        with patch("source.os.unlink", side_effect=remove):
            self.engine.clear_verified(self.connection, manual=True)
        self.assertFalse(video.exists())
        self.assertTrue(companions[0].exists())
        self.assertTrue(all(not path.exists() for path in companions[1:]))
        self.assertEqual(self.clear_status()["state"], "completed")
        self.assertTrue(any("preview could not be removed" in d for d in self.engine.diagnostics))

    def test_cap_and_headroom_block_staging(self):
        self.assertEqual(self.engine.status()["devices"][0]["cameraState"], "unpaired")
        self.pair()
        self.clip(data=b"12345")
        self.engine.cap = 4
        self.engine.scan()
        self.assertFalse(self.engine.store.all_files())
        self.assertEqual(self.engine.status()["devices"][0]["cameraState"], "waiting_for_space")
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
                self.assertEqual(self.engine.status()["devices"][0]["cameraState"], "copying")
                self.engine.unplug(self.connection.id)
                self.assertEqual(self.connection.state, "preparing")
                self.assertEqual(self.engine.status()["devices"][0]["cameraState"], "preparing_unplug")
                self.assertTrue(self.source.mounted)
            finally:
                resume.set()
                scan.join(5)
        self.wait_ready()
        ready = self.engine.status()
        self.assertEqual(ready["devices"][0]["verifiedBytes"], 0)
        self.assertEqual(ready["devices"][0]["cameraState"], "ready_to_unplug")
        self.assertEqual(ready["cloudUploadState"], "uploading")
        self.assertEqual(ready["backgroundUploads"]["pendingItems"], 1)
        self.assertEqual(ready["backgroundUploads"]["pendingBytes"], len(b"synthetic media"))
        self.engine.upload()
        [row] = self.engine.store.all_files()
        self.assertEqual((row["path"], row["state"]), ("DCIM/a.mp4", "verified"))
        self.assertTrue((self.dcim / "b.mp4").exists())

    def test_background_progress_survives_unplug_and_restart_without_camera(self):
        self.pair()
        self.clip("verified.mp4", data=b"already backed up")
        self.stage_and_upload()
        self.clip("retry.mp4", data=b"still awaiting verification")
        self.clip("sidecar.srt", data=b"not a media item")
        self.cloud.fail_complete = True
        self.stage_and_upload()
        self.assertEqual(self.engine.store.all_files()[-1]["state"], "checked")
        self.engine.unplug(self.connection.id)
        self.wait_ready()
        self.engine.scan()
        ready = self.engine.status()
        self.assertEqual(ready["devices"][0]["state"], "ready")
        self.assertEqual(ready["cloudUploadState"], "retrying")
        before = {
            "pendingItems": 1,
            "pendingBytes": len(b"still awaiting verification"),
            "verifiedItems": 1,
            "verifiedBytes": len(b"already backed up"),
            "pendingItemsForCurrentConnection": 1,
        }
        self.assertEqual(ready["backgroundUploads"], before)

        restarted = Engine(self.state, self.source, lambda _: None)
        restarted.scan()
        offline = restarted.status()
        self.assertEqual(offline["devices"][0]["state"], "disconnected")
        self.assertEqual(offline["devices"][0]["cameraState"], "disconnected")
        self.assertEqual(offline["cloudUploadState"], "needs_connection")
        self.assertEqual(
            offline["backgroundUploads"],
            dict(before, pendingItemsForCurrentConnection=0),
        )
        restarted.configure("http://127.0.0.1:1", TOKEN, GB)
        self.assertEqual(restarted.status()["backgroundUploads"], offline["backgroundUploads"])
        restarted.configure(self.cloud.origin, TOKEN, GB)
        self.cloud.fail_complete = False
        restarted.upload()
        self.assertEqual(restarted.status()["cloudUploadState"], "idle")
        self.assertEqual(
            restarted.status()["backgroundUploads"],
            {
                "pendingItems": 0,
                "pendingBytes": 0,
                "verifiedItems": 2,
                "verifiedBytes": len(b"already backed up") + len(b"still awaiting verification"),
                "pendingItemsForCurrentConnection": 0,
            },
        )
        self.assertEqual(self.states(), [])

    def clear_status(self):
        return self.engine.status()["clearOperations"][0]

    def wait_clear(self):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            operation = self.clear_status()
            if operation["state"] != "running":
                return operation
            time.sleep(0.01)
        self.fail("Clear did not finish")

    def test_concurrent_clear_requests_share_a_fixed_target_and_can_be_replayed(self):
        self.pair()
        first = self.clip("a.mp4", data=b"first")
        self.stage_and_upload()
        pending = self.clip("b.mp4", data=b"second")
        sidecar = self.clip("sidecar.srt")
        self.engine.scan()
        status = self.engine.status()
        self.assertEqual(status["devices"][0]["cameraState"], "backed_up")
        self.assertEqual(status["cloudUploadState"], "uploading")
        request_ids = [str(uuid4()) for _ in range(8)]
        with patch.object(self.engine, "_launch_clear") as launch, ThreadPoolExecutor() as pool:
            requests = list(pool.map(lambda key: self.engine.clear(self.connection.id, key), request_ids))
            launch.assert_called_once()
            work = launch.call_args.args[0]
        accepted = requests[0]
        self.assertTrue(all(reply == accepted for reply in requests))
        self.assertEqual((accepted["state"], accepted["targetItems"], accepted["targetBytes"]), ("running", 1, 5))
        self.assertEqual(self.clear_status(), accepted)
        self.assertEqual(self.engine.status()["devices"][0]["cameraState"], "clearing")
        self.engine.upload()  # An upload becomes verified after acceptance.
        self.engine._run_clear(*work)
        final = self.wait_clear()
        self.assertEqual((final["state"], final["processedItems"], final["removedItems"]), ("completed", 1, 1))
        self.assertFalse(first.exists())
        self.assertTrue(pending.exists() and sidecar.exists())
        for key in request_ids:
            self.assertEqual(self.engine.clear(self.connection.id, key), final)
        next_clear = self.engine.clear(self.connection.id, str(uuid4()))
        self.assertNotEqual(next_clear["id"], accepted["id"])
        self.assertEqual(self.wait_clear()["removedItems"], 1)

    def test_private_clear_endpoint_returns_the_active_operation(self):
        self.pair()
        target = self.clip()
        self.stage_and_upload()
        with LocalServer(self.engine, True) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            client = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            headers = {
                "Authorization": f"Bearer {server.token}",
                "Content-Type": "application/json",
            }

            def request(method, endpoint, data=None):
                client.request(method, endpoint, json.dumps(data), headers)
                response = client.getresponse()
                return response.status, json.loads(response.read())

            try:
                with patch.object(self.engine, "_launch_clear") as launch:
                    fields = {"connectionId": self.connection.id}
                    self.assertEqual(request("POST", "/clear", fields)[0], 400)
                    fields["requestId"] = str(uuid4())
                    status, accepted = request("POST", "/clear", fields)
                    self.assertEqual((status, accepted["state"]), (200, "running"))
                    self.assertEqual(request("POST", "/clear", fields), (200, accepted))
                    status, body = request("GET", "/status")
                    self.assertEqual((status, body["clearOperations"]), (200, [accepted]))
                    launch.assert_called_once()
                self.assertTrue(target.exists())
            finally:
                client.close()
                server.shutdown()
                thread.join(5)

    def test_clear_reports_partial_attention_without_automatically_retrying_manual_targets(self):
        self.pair()
        missing_backup = self.clip("a.mp4", data=b"first")
        good = self.clip("b.mp4", data=b"second")
        self.stage_and_upload()
        del self.cloud.objects[hashlib.sha256(b"first").hexdigest()]

        acknowledgment = self.engine.clear(self.connection.id, str(uuid4()))
        final = self.wait_clear()
        self.assertEqual(final["id"], acknowledgment["id"])
        self.assertEqual(
            (final["state"], final["targetItems"], final["targetBytes"],
             final["processedItems"], final["processedBytes"], final["removedItems"],
             final["removedBytes"], final["skippedItems"], final["skippedBytes"]),
            ("attention", 2, 11, 2, 11, 1, 6, 1, 5),
        )
        self.assertTrue(missing_backup.exists())
        self.assertFalse(good.exists())
        self.engine.set_auto_free(self.source.volume.uuid, True)
        self.engine.scan()
        self.assertEqual(self.clear_status(), final)
        self.assertTrue(missing_backup.exists())

    def test_unplug_stops_reserved_clear_and_restart_does_not_resume_it(self):
        self.pair()
        target = self.clip()
        self.stage_and_upload()
        key = str(uuid4())
        connection_id = self.connection.id
        self.cloud.on_head = lambda: self.engine.unplug(connection_id)
        acceptance = self.engine.clear(connection_id, key)
        final = self.wait_clear()
        self.wait_ready()
        self.assertEqual(final["id"], acceptance["id"])
        self.assertEqual((final["state"], final["processedItems"], final["removedItems"]), ("stopped", 0, 0))
        self.assertEqual(self.engine.clear(connection_id, key), final)
        self.assertTrue(target.exists())
        self.assertEqual(self.states(), [])

        self.source.mounted = True
        self.engine = self.new_engine()
        self.engine.scan()
        self.assertEqual(self.engine.status()["clearOperations"], [])
        with self.assertRaisesRegex(ValueError, "connection changed"):
            self.engine.clear(connection_id, key)
        self.assertTrue(target.exists())

    def test_auto_clear_disallows_new_manual_request(self):
        self.pair()
        target = self.clip()
        self.stage_and_upload()
        self.engine.set_auto_free(self.source.volume.uuid, True)
        with self.assertRaisesRegex(ValueError, "not ready"):
            self.engine.clear(self.connection.id, str(uuid4()))
        self.assertEqual(self.engine.status()["clearOperations"], [])
        self.assertTrue(target.exists())

    def test_auto_clear_does_not_use_pending_journal_after_restart(self):
        self.pair()
        target = self.clip()
        self.stage_and_upload()
        self.engine.set_auto_free(self.source.volume.uuid, True)
        self.engine.store.pending(self.engine.store.all_files()[0]["id"])
        self.engine = self.new_engine()
        with patch.object(self.engine, "_launch_clear") as launch:
            self.engine.scan()
        launch.assert_not_called()
        self.assertEqual(self.engine.status()["clearOperations"], [])
        self.assertEqual(self.states(), ["pending_delete"])
        self.assertTrue(target.exists())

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

    def test_manual_and_automatic_clear_reject_changed_bytes_with_matching_metadata(self):
        self.pair()
        target = self.clip(data=b"old contents")
        self.stage_and_upload()
        self.rewrite_preserving_clear_metadata(target, b"new contents")
        upload_checks = list(self.cloud.heads)
        for manual in (True, False):
            with self.subTest(manual=manual):
                if not manual:
                    self.engine = self.new_engine()
                    self.engine.scan()
                self.engine.set_auto_free(self.source.volume.uuid, not manual)
                self.engine.clear_verified(self.connection, manual=manual)
                self.assertEqual(self.clear_status()["skippedItems"], 1)
                self.assertEqual(target.read_bytes(), b"new contents")
                self.assertEqual(self.cloud.heads, upload_checks)
                self.assertEqual(self.states(), [])

    def test_clear_rejects_in_place_mutation_during_cloud_check(self):
        self.pair()
        target = self.clip(data=b"old contents")
        self.stage_and_upload()
        self.cloud.on_head = lambda: self.rewrite_preserving_clear_metadata(
            target, b"new contents"
        )
        self.engine.clear_verified(self.connection, manual=True)
        self.assertEqual(target.read_bytes(), b"new contents")
        self.assertEqual(self.states(), ["pending_delete"])

    def test_clear_rejects_replaced_path_during_cloud_check(self):
        self.pair()
        target = self.clip()
        self.stage_and_upload()
        original = self.state / "original.mp4"

        def replace_target():
            target.rename(original)
            target.write_bytes(b"synthetic media")

        self.cloud.on_head = replace_target
        self.engine.clear_verified(self.connection, manual=True)
        self.assertTrue(target.exists() and original.exists())
        self.assertEqual(self.states(), ["pending_delete"])

    def test_matching_content_clear_journals_before_unlink(self):
        self.pair()
        target = self.clip()
        self.stage_and_upload()
        original_unlink = os.unlink
        prepare_delete = self.source.prepare_delete
        hash_verified = Event()
        checked = Event()

        @contextmanager
        def record_hash(*args):
            with prepare_delete(*args) as unlink:
                hash_verified.set()
                yield unlink

        def after_hash():
            self.assertTrue(hash_verified.is_set())
            self.assertEqual(self.states(), [])
            checked.set()

        def journaled_unlink(*args, **kwargs):
            self.assertTrue(checked.is_set())
            self.assertEqual(self.states(), ["pending_delete"])
            return original_unlink(*args, **kwargs)

        self.cloud.on_head = after_hash
        with (
            patch.object(self.source, "prepare_delete", side_effect=record_hash),
            patch("source.os.unlink", side_effect=journaled_unlink) as unlink,
        ):
            self.engine.clear_verified(self.connection, manual=True)
            unlink.assert_called_once()
        self.assertFalse(target.exists())
        self.assertEqual(self.states(), ["deleted"])

    def test_clear_does_not_unlink_when_cloud_check_expires_during_journal(self):
        self.pair()
        target = self.clip()
        self.stage_and_upload()
        pending = self.engine.store.pending
        clock = 100

        def journal(*args):
            nonlocal clock
            result = pending(*args)
            clock += HEAD_MAX_AGE + 1
            return result

        with (
            patch("engine.time.monotonic", side_effect=lambda: clock),
            patch.object(self.engine.store, "pending", side_effect=journal),
        ):
            self.engine.clear_verified(self.connection, manual=True)
        self.assertTrue(target.exists())
        self.assertEqual(self.states(), ["pending_delete"])

    def test_unplug_cancels_clear_during_chunked_hash_before_cloud_check(self):
        self.pair()
        target = self.clip(data=b"contents in several chunks")
        self.stage_and_upload()
        hashed = Event()
        connection = self.connection

        def update(_):
            hashed.set()
            self.engine.unplug(connection.id)

        with patch("source.CHUNK_SIZE", 4), patch("source.hashlib.sha256") as sha:
            sha.return_value.update.side_effect = update
            thread = Thread(
                target=self.engine.clear_verified,
                args=(connection,),
                kwargs={"manual": True},
                daemon=True,
            )
            thread.start()
            thread.join(5)
            self.assertFalse(thread.is_alive())
            self.assertTrue(hashed.is_set())
            sha.return_value.update.assert_called_once_with(b"cont")
            sha.return_value.hexdigest.assert_not_called()
        self.wait_ready()
        self.assertTrue(target.exists())
        self.assertEqual(len(self.cloud.heads), 1)  # Original upload only.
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
            self.assertEqual(self.engine.status()["devices"][0]["cameraState"], "paused")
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
        with self.assertRaises(SourceChanged), self.source.prepare_delete(
            self.source.volume,
            item,
            hashlib.sha256(b"synthetic media").hexdigest(),
            lambda: False,
        ):
            self.fail("A symlink was accepted for removal")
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
        progress = self.engine.status()["backgroundUploads"]
        self.assertEqual(
            (progress["pendingItems"], progress["pendingBytes"], progress["verifiedItems"]),
            (0, 0, 1),
        )


if __name__ == "__main__":
    unittest.main()
