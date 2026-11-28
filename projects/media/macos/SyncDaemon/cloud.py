import base64
import http.client
import json
from pathlib import PurePosixPath
from typing import Protocol
from urllib.parse import urlsplit
from uuid import UUID

MAX_JSON_BYTES = 1024 * 1024
LOOPBACK = {"127.0.0.1", "localhost", "::1"}


class CloudError(Exception):
    pass


def _address(url):
    parts = urlsplit(url)
    if (
        not parts.hostname
        or parts.username
        or parts.password
        or parts.fragment
        or parts.scheme not in {"http", "https"}
        or (parts.scheme == "http" and parts.hostname not in LOOPBACK)
    ):
        raise ValueError("Use HTTPS or a local development address")
    _ = parts.port
    return parts


def api_origin(url):
    parts = _address(url)
    if parts.path not in {"", "/"} or parts.query:
        raise ValueError("Use the API origin without a path")
    host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    port = parts.port
    return f"{parts.scheme}://{host}" + (
        f":{port}" if port and port != {"http": 80, "https": 443}[parts.scheme] else ""
    )


class BlobStore(Protocol):
    def devices(self) -> list[dict]: ...
    def upload(self, row: dict, path) -> None: ...
    def verify(self, row: dict) -> None: ...


class PresignedBlobStore:
    def __init__(self, origin, token):
        self.origin = api_origin(origin)
        self.token = token

    @staticmethod
    def _request(method, url, headers, body=None, *, read_json=False):
        connection = None
        try:
            parts = _address(url)
            connection_type = (
                http.client.HTTPSConnection
                if parts.scheme == "https"
                else http.client.HTTPConnection
            )
            connection = connection_type(parts.hostname, parts.port, timeout=30)
            target = parts.path or "/"
            if parts.query:
                target += "?" + parts.query
            connection.request(method, target, body, headers)
            response = connection.getresponse()
            result = None
            if read_json and 200 <= response.status < 300:
                raw = response.read(MAX_JSON_BYTES + 1)
                if len(raw) > MAX_JSON_BYTES:
                    raise CloudError("Cloud response was too large")
                result = json.loads(raw)
                if not isinstance(result, dict):
                    raise CloudError("Cloud response was not recognized")
            return response.status, response.headers, result
        except (OSError, http.client.HTTPException, ValueError) as error:
            raise CloudError("Could not reach the cloud") from error
        finally:
            if connection:
                connection.close()

    def _api(self, path, data=None):
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/json",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"
        status, _, result = self._request(
            "GET" if data is None else "POST",
            self.origin + "/api/media" + path,
            headers,
            None if data is None else json.dumps(data).encode(),
            read_json=True,
        )
        if result is None:
            raise CloudError(f"Cloud request did not succeed ({status})")
        return result

    def devices(self):
        devices = self._api("/devices").get("devices")
        if not isinstance(devices, list):
            raise CloudError("Cloud devices were not recognized")
        try:
            return [
                {"id": str(UUID(row["id"])), "name": str(row["name"])}
                for row in devices
            ]
        except (KeyError, TypeError, ValueError, AttributeError) as error:
            raise CloudError("Cloud devices were not recognized") from error

    @staticmethod
    def _payload(row):
        return {
            "device_id": row["cloud_device"],
            "filename": PurePosixPath(row["path"]).name,
            "sha256": row["sha256"],
            "size_bytes": row["size"],
            "content_md5": row["md5"],
        }

    def upload(self, row, path):
        data = self._payload(row)
        signed = self._api("/ingest/presign", data)
        if signed.get("already_exists") is not True:
            headers = signed.get("headers")
            url = signed.get("url")
            if (
                not isinstance(headers, dict)
                or not isinstance(url, str)
                or not all(
                    isinstance(key, str) and isinstance(value, str)
                    for key, value in headers.items()
                )
            ):
                raise CloudError("Cloud upload was not recognized")
            try:
                endpoint = _address(url)
            except ValueError as error:
                raise CloudError("Cloud upload address was not recognized") from error
            if (
                urlsplit(self.origin).hostname in LOOPBACK
                and endpoint.hostname not in LOOPBACK
            ):
                raise CloudError("Local validation cannot send files outside this Mac")
            by_name = {key.lower(): value for key, value in headers.items()}
            expected = {
                "if-none-match": "*",
                "content-md5": row["md5"],
                "content-length": str(row["size"]),
                "x-amz-meta-sha256": row["sha256"],
            }
            if (
                len(by_name) != len(headers)
                or set(by_name) != set(expected) | {"content-type"}
                or any(by_name.get(name) != value for name, value in expected.items())
            ):
                raise CloudError("Cloud upload lacked required integrity protections")
            with path.open("rb") as body:
                status, response_headers, _ = self._request("PUT", url, headers, body)
            if status not in {200, 201, 204, 412}:
                raise CloudError(f"Cloud upload did not succeed ({status})")
            if (
                status != 412
                and self._etag(row)
                != response_headers.get("ETag", "").strip('"').lower()
            ):
                raise CloudError("Cloud upload did not return the expected receipt")
        self.verify(row)

    @staticmethod
    def _etag(row):
        return base64.b64decode(row["md5"], validate=True).hex()

    def verify(self, row):
        # Complete is idempotent and rechecks R2 HEAD even on a previously verified asset.
        etag = self._etag(row)
        asset = self._api("/ingest/complete", {**self._payload(row), "etag": etag})
        if (
            asset.get("status") != "verified"
            or asset.get("sha256") != row["sha256"]
            or type(asset.get("size_bytes")) is not int
            or asset["size_bytes"] != row["size"]
            or asset.get("etag") != etag
        ):
            raise CloudError("Cloud backup did not pass verification")
