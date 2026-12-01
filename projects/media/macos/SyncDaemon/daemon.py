import argparse
import fcntl
import hmac
import json
import os
import secrets
import sqlite3
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from uuid import NAMESPACE_URL, UUID, uuid5

from cloud import CloudError, api_origin
from engine import Engine, FFmpegVerifier
from source import MountedVolumeSource, SourceChanged, Volume

MAX_BODY = 16 * 1024
LEGACY_CONFIG = Path.home() / ".config/dummi/media-archive.json"
APP_SUPPORT = Path.home() / "Library/Application Support/DummiMedia"
UUID_KEYS = {"volumeuuid", "volumeuuids", "pairedvolumeuuids", "pairedvolumes"}


def legacy_pairs():
    try:
        with LEGACY_CONFIG.open("rb") as config:
            raw = config.read(256 * 1024 + 1)
        if len(raw) > 256 * 1024:
            return []
        data = json.loads(raw)
    except (OSError, ValueError):
        return []
    found = {}

    def collect(value, eligible=False, name="Camera"):
        if isinstance(value, str) and eligible:
            try:
                found[str(UUID(value))] = name
            except ValueError:
                pass
        elif isinstance(value, list):
            for child in value:
                collect(child, eligible, name)
        elif isinstance(value, dict):
            label = value.get("name", name)
            if (
                not isinstance(label, str)
                or not label.isprintable()
                or len(label) > 100
            ):
                label = name
            for key, child in value.items():
                normalized = key.lower().replace("_", "").replace("-", "")
                if eligible and isinstance(child, dict):
                    collect(key, True, label)
                collect(child, normalized in UUID_KEYS, label)

    try:
        collect(data)
    except RecursionError:
        return []
    return list(found.items())


class ValidationSource(MountedVolumeSource):
    def __init__(self, root):
        self.volume = Volume(
            str(uuid5(NAMESPACE_URL, str(root))),
            "Sample camera",
            root,
            "",
            root.stat().st_dev,
        )
        self.mounted = True

    def discover_devices(self):
        return [self.volume] if self.mounted else []

    def verify_mount(self, volume):
        if volume != self.volume or not self.mounted:
            raise SourceChanged("Sample camera disconnected")

    def eject(self, volume):
        self.verify_mount(volume)
        self.mounted = False


class LocalServer(ThreadingHTTPServer):
    def __init__(self, engine, validation):
        super().__init__(("127.0.0.1", 0), Handler)
        self.engine = engine
        self.validation = validation
        self.token = secrets.token_urlsafe(32)


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def log_message(self, *_):
        pass

    def do_GET(self):
        self.handle_request()

    def do_POST(self):
        self.handle_request()

    def handle_request(self):
        headers = self.headers
        expected = f"Bearer {self.server.token}".encode()
        supplied = headers.get("Authorization", "").encode()
        if (
            headers.get("Host") != f"127.0.0.1:{self.server.server_port}"
            or headers.get("Origin") is not None
            or not hmac.compare_digest(supplied, expected)
        ):
            self.reply(403, {"error": "This connection is private"})
            return
        try:
            if self.command == "GET":
                self.reply(200, self.read())
            else:
                if self.headers.get_content_type() != "application/json":
                    raise ValueError
                size = int(self.headers.get("Content-Length", "-1"))
                if not 0 < size <= MAX_BODY:
                    raise ValueError
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict):
                    raise ValueError
                self.reply(200, self.write(data) or {})
        except LookupError:
            self.reply(404, {"error": "Action not found"})
        except (ValueError, TypeError):
            self.reply(400, {"error": "Check the settings or reconnect the camera"})
        except (CloudError, OSError, sqlite3.Error):
            self.reply(503, {"error": "Dummi Media could not finish. Try again."})

    def read(self):
        engine = self.server.engine
        match self.path:
            case "/status":
                return engine.status()
            case "/devices":
                return {"devices": engine.cloud_devices()}
            case "/legacy":
                return {"count": 0 if self.server.validation else len(legacy_pairs())}
            case _:
                raise LookupError

    def write(self, data):
        engine = self.server.engine
        match self.path:
            case "/configure":
                origin = api_origin(data["url"])
                allowed = "http://127.0.0.1:" if self.server.validation else "https://"
                if not origin.startswith(allowed):
                    raise ValueError
                engine.configure(origin, data["token"], data["cap"])
            case "/rescan":
                engine.rescan.set()
            case "/disk-disappeared" if not self.server.validation:
                engine.disk_disappeared(data["disk"])
            case "/pair":
                engine.pair(data["volume"], data["cloudDevice"])
            case "/auto-free":
                engine.set_auto_free(data["volume"], data["enabled"])
            case "/unplug":
                engine.unplug(data["connectionId"])
            case "/clear":
                return engine.clear(data.get("connectionId"), data.get("requestId"))
            case "/import" if not self.server.validation:
                engine.import_pairs(legacy_pairs())
            case _:
                raise LookupError

    def reply(self, status, data):
        raw = json.dumps(data).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            pass


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--ffprobe", required=True)
    cli.add_argument("--ffmpeg", required=True)
    cli.add_argument("--validation-volume", type=Path)
    cli.add_argument("--enable-camera-volumes", action="store_true")
    args = cli.parse_args()
    os.umask(0o077)
    if args.validation_volume:
        root = args.validation_volume.resolve(strict=True)
        temp = Path(tempfile.gettempdir()).resolve()
        if (
            not root.is_relative_to(temp)
            or root == temp
            or not (root / ".dummi-synthetic-volume").is_file()
        ):
            cli.error(
                "Validation requires a marked synthetic directory inside the system temporary directory"
            )
        source = ValidationSource(root)
        directory = root / ".dummi-state"
    elif sys.platform == "darwin" and args.enable_camera_volumes:
        source = MountedVolumeSource()
        directory = APP_SUPPORT
    else:
        cli.error(
            "Use a synthetic volume until mounted camera access has been validated"
        )
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if (
        directory.is_symlink()
        or directory.stat().st_uid != os.getuid()
        or directory.stat().st_mode & 0o077
    ):
        cli.error("Dummi Media state directory must be private")
    with (directory / "daemon.lock").open("ab") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            cli.error("Dummi Media is already running")
        engine = Engine(directory, source, FFmpegVerifier(args.ffprobe, args.ffmpeg))
        with LocalServer(engine, bool(args.validation_volume)) as server:

            def stop_with_parent():
                sys.stdin.buffer.read()
                engine.stop.set()
                server.shutdown()

            Thread(target=stop_with_parent, daemon=True).start()
            engine.start()
            print(
                json.dumps({"port": server.server_port, "token": server.token}),
                flush=True,
            )
            server.serve_forever()


if __name__ == "__main__":
    main()
