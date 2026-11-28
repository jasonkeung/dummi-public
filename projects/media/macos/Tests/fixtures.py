import base64
import hashlib
import json
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread

DEVICE = "154ec482-88f6-42d5-9f47-3695fd47645b"
TOKEN = "dm_" + "x" * 43


class MockCloud:
    def __init__(self):
        self.puts = []
        self.heads = []
        self.objects = {}
        self.catalog = {}
        self.race = False
        self.fail_complete = False
        self.on_head = None
        self.stack = ExitStack()

    def __enter__(self):
        with ExitStack() as stack:
            self.object_origin = self._serve(stack, self._object)
            self.origin = self._serve(stack, self._api)
            self.stack = stack.pop_all()
        return self

    def __exit__(self, *exc):
        self.stack.close()

    @staticmethod
    def _serve(stack, handle):
        class Handler(BaseHTTPRequestHandler):
            def execute(self):
                data = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                status, headers, obj = handle(
                    self.command, self.path, self.headers, data
                )
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.end_headers()
                if obj is not None:
                    self.wfile.write(json.dumps(obj).encode())

            do_POST = do_PUT = do_GET = execute

            def log_message(self, *_):
                pass

        server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), Handler))
        thread = Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        thread.start()
        stack.callback(thread.join, 5)
        stack.callback(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}"

    def _api(self, method, path, headers, data):
        if headers.get("Authorization") != f"Bearer {TOKEN}":
            return 401, {}, {}
        if method == "GET" and path == "/api/media/devices":
            return 200, {}, {"devices": [{"id": DEVICE, "name": "Sample camera"}]}
        row = json.loads(data)
        if row["device_id"] != DEVICE:
            return 404, {}, {}
        sha = row["sha256"]
        size = row["size_bytes"]
        encoded_md5 = row["content_md5"]
        etag = base64.b64decode(encoded_md5).hex()
        if path == "/api/media/ingest/presign":
            if self.objects.get(sha) == (size, etag) and sha in self.catalog:
                return 200, {}, {"already_exists": True}
            return (
                200,
                {},
                {
                    "already_exists": False,
                    "url": f"{self.object_origin}/{sha}",
                    "headers": {
                        "Content-Type": "video/mp4",
                        "Content-Length": str(size),
                        "Content-MD5": encoded_md5,
                        "If-None-Match": "*",
                        "x-amz-meta-sha256": sha,
                    },
                },
            )
        if path == "/api/media/ingest/complete":
            self.heads.append(sha)
            if self.on_head:
                self.on_head()
            if (
                self.fail_complete
                or self.objects.get(sha) != (size, etag)
                or row.get("etag") != etag
            ):
                return 409, {}, {}
            asset = {
                "sha256": sha,
                "size_bytes": size,
                "etag": etag,
                "status": "verified",
            }
            self.catalog[sha] = asset
            return 200, {}, asset
        return 404, {}, {}

    def _object(self, method, path, headers, data):
        sha = hashlib.sha256(data).hexdigest()
        md5 = hashlib.md5(data, usedforsecurity=False).digest()
        self.puts.append(path)
        if (
            method != "PUT"
            or path != f"/{sha}"
            or headers.get("Authorization") is not None
            or headers.get("If-None-Match") != "*"
            or headers.get("x-amz-meta-sha256") != sha
            or headers.get("Content-MD5") != base64.b64encode(md5).decode()
        ):
            return 400, {}, None
        if sha in self.objects:
            return 412, {}, None
        self.objects[sha] = (len(data), md5.hex())
        if self.race:
            return 412, {}, None
        return 200, {"ETag": f'"{md5.hex()}"'}, None


if __name__ == "__main__":
    with MockCloud() as cloud:
        print(f"Mock API: {cloud.origin}\nFixture token: {TOKEN}", flush=True)
        try:
            Event().wait()
        except KeyboardInterrupt:
            pass
