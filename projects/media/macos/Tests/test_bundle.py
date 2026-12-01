import io
import plistlib
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bundle


class BundleConfigurationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        directory = Path(temp.name)
        self.binaries = directory / "binaries"
        self.binaries.mkdir()
        (self.binaries / "DummiMedia").touch()
        self.output = directory / "Fixture.app"
        self.argv = [
            "bundle.py",
            "--output", str(self.output),
            "--python", sys.executable,
            "--ffprobe", sys.executable,
            "--ffmpeg", sys.executable,
            "--supabase-url", "https://auth.example.invalid",
            "--supabase-publishable-key", "fixture",
            "--trusted-library-origin", "https://media.example.invalid",
        ]

    def test_camera_enabled_requires_an_api_origin_before_building(self):
        with (
            patch.object(sys, "argv", self.argv + ["--enable-camera-volumes"]),
            patch.object(bundle.subprocess, "run") as run,
            redirect_stderr(io.StringIO()) as stderr,
            self.assertRaises(SystemExit) as error,
        ):
            bundle.main()
        self.assertEqual(error.exception.code, 2)
        self.assertIn("--enable-camera-volumes requires --api-origin", stderr.getvalue())
        run.assert_not_called()

    def test_invalid_origins_fail_before_building(self):
        for origin in (
            "http://127.0.0.1:8000",
            "https://api.example.invalid/api/media",
            "https://api.example.invalid?",
            "https://api.example.invalid#",
            "https://api.example.invalid:0",
            "https://api.example.invalid:65536",
        ):
            with (
                self.subTest(origin=origin),
                patch.object(sys, "argv", self.argv + ["--api-origin", origin]),
                patch.object(bundle.subprocess, "run") as run,
                redirect_stderr(io.StringIO()),
                self.assertRaises(SystemExit) as error,
            ):
                bundle.main()
            self.assertEqual(error.exception.code, 2)
            run.assert_not_called()

    def build_plist(self, *options):
        with (
            patch.object(sys, "argv", self.argv + list(options)),
            patch.object(bundle.subprocess, "run"),
            patch.object(bundle.subprocess, "check_output", return_value=str(self.binaries)),
        ):
            bundle.main()
        return plistlib.loads((self.output / "Contents/Info.plist").read_bytes())

    def test_camera_enabled_uses_configured_https_origin(self):
        plist = self.build_plist("--enable-camera-volumes", "--api-origin", "https://api.example.invalid/")
        self.assertTrue(plist["DummiAllowCameraVolumes"])
        self.assertEqual(plist["DummiAPIOrigin"], "https://api.example.invalid")

    def test_camera_disabled_still_allows_an_unconfigured_api(self):
        plist = self.build_plist()
        self.assertFalse(plist["DummiAllowCameraVolumes"])
        self.assertNotIn("DummiAPIOrigin", plist)
