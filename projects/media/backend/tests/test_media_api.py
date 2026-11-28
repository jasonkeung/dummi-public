import hashlib
import json
from base64 import b64encode
from collections import defaultdict
from unittest.mock import create_autospec
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from supabase import ClientOptions, create_client

from media.backfill import adopt_archive
from media.router import router
from media.storage import Blob, BlobStore, SignedPut, derivative_key

OWNER = str(uuid4())
OTHER = str(uuid4())
DEVICE = str(uuid4())
CREATED = "2026-05-01T12:00:00+00:00"
BODY = b"synthetic DJI footage"
SHA256 = hashlib.sha256(BODY).hexdigest()
MD5 = hashlib.md5(BODY, usedforsecurity=False)
UPLOAD = {
    "device_id": DEVICE,
    "filename": "DJI_20260501190000_0001_D.MP4",
    "sha256": SHA256,
    "size_bytes": len(BODY),
    "content_md5": b64encode(MD5.digest()).decode("ascii"),
}


def bearer(token="owner-jwt"):
    return {"Authorization": f"Bearer {token}"}


class FakeSupabase:
    def __init__(self):
        self.tables = defaultdict(list)
        self.tables["media_devices"].append(
            {
                "id": DEVICE,
                "owner_id": OWNER,
                "name": "DJI",
                "auto_clear_verified": False,
                "created_at": CREATED,
            }
        )

    def request(self, request):
        assert request.url.host == "media.test"
        path = request.url.path
        if path == "/auth/v1/user":
            token = request.headers["Authorization"]
            if token not in ("Bearer owner-jwt", "Bearer other-jwt"):
                return httpx.Response(
                    401, json={"message": "Invalid JWT", "code": "bad_jwt"}
                )
            owner = token == "Bearer owner-jwt"
            return httpx.Response(
                200,
                json={
                    "id": OWNER if owner else OTHER,
                    "email": "owner@example.invalid" if owner else "other@example.invalid",
                    "aud": "authenticated",
                    "app_metadata": {},
                    "user_metadata": {},
                    "created_at": CREATED,
                },
            )

        assert request.headers["Authorization"] == "Bearer not-a-real-service-key"
        payload = json.loads(request.content) if request.content else None
        if path == "/rest/v1/rpc/register_media_asset":
            return httpx.Response(
                200,
                json=self.register(
                    {key.removeprefix("p_"): value for key, value in payload.items()}
                ),
            )

        table = self.tables[path.removeprefix("/rest/v1/")]
        if request.method == "POST":
            row = {"id": str(uuid4()), "created_at": CREATED, **payload}
            table.append(row)
            return httpx.Response(201, json=[row])

        params = request.url.params
        rows = list(table)
        for field, value in params.items():
            if value.startswith("eq."):
                rows = [row for row in rows if row[field] == value[3:]]
            if value.startswith("in.("):
                rows = [row for row in rows if row[field] in value[4:-1].split(",")]
        if request.method == "PATCH":
            for row in rows:
                row.update(payload)
        if request.method == "DELETE":
            for row in rows:
                table.remove(row)
        for order in reversed(params.get("order", "").split(",")):
            if order:
                field, direction, *_ = order.split(".")
                known = [row for row in rows if row.get(field) is not None]
                rows = sorted(
                    known, key=lambda row: row[field], reverse=direction == "desc"
                ) + [row for row in rows if row.get(field) is None]
        offset = int(params.get("offset", 0))
        rows = rows[offset : offset + int(params.get("limit", len(rows)))]
        columns = params.get("select", "*")
        if columns != "*":
            rows = [{field: row[field] for field in columns.split(",")} for row in rows]
        return httpx.Response(200, json=rows)

    def register(self, data):
        assets = self.tables["media_assets"]
        for asset in assets:
            if (
                asset["owner_id"] == data["owner_id"]
                and asset["storage_key"] == data["storage_key"]
            ):
                return asset
        asset = {"id": str(uuid4()), "created_at": CREATED, **data}
        assets.append(asset)
        self.tables["media_jobs"].extend(
            {
                "owner_id": data["owner_id"],
                "asset_id": asset["id"],
                "job_type": kind,
                "created_at": CREATED,
            }
            for kind in ("extract_metadata", "generate_proxy")
        )
        return asset


@pytest.fixture
def setup(monkeypatch):
    monkeypatch.setenv("MEDIA_OWNER_ID", OWNER)
    service = FakeSupabase()
    with httpx.Client(transport=httpx.MockTransport(service.request)) as transport:
        db = create_client(
            "https://media.test",
            "not-a-real-service-key",
            options=ClientOptions(
                httpx_client=transport, auto_refresh_token=False, persist_session=False
            ),
        )
        store = create_autospec(BlobStore, instance=True)
        app = FastAPI()
        app.state.media_supabase = db
        app.state.media_blob_store = store
        app.include_router(router, prefix="/api/media")
        with TestClient(app, base_url="http://testserver/api/media/") as client:
            yield client, db, service.tables, store


def new_token(client, *scopes):
    response = client.post(
        "tokens", headers=bearer(), json={"name": "Mac", "scopes": scopes}
    )
    assert response.status_code == 201, response.text
    assert response.headers["Cache-Control"] == "no-store"
    return response.json()


def test_authentication_pairing_and_revocation(setup):
    client, _, tables, _ = setup
    for token, expected in ((None, 401), ("expired-jwt", 401), ("other-jwt", 403)):
        headers = bearer(token) if token else {}
        assert client.get("devices", headers=headers).status_code == expected
    assert (
        client.get("devices", headers=[(b"authorization", b"Bearer \xff")]).status_code
        == 401
    )

    response = client.post("devices", headers=bearer(), json={"name": "  Pocket  "})
    assert response.status_code == 201
    device = response.json()
    assert device["name"] == "Pocket"
    assert not device["auto_clear_verified"]
    device_url = f"devices/{device['id']}"
    assert client.patch(
        device_url, headers=bearer(), json={"auto_clear_verified": True}
    ).json()["auto_clear_verified"]
    assert (
        client.patch(
            device_url, headers=bearer(), json={"auto_clear_verified": None}
        ).status_code
        == 422
    )

    for scope in ("originals:delete", "camera:clear"):
        assert (
            client.post(
                "tokens", headers=bearer(), json={"name": "Mac", "scopes": [scope]}
            ).status_code
            == 422
        )
    record = new_token(client, "ingest:write")
    token = record.pop("token")
    assert token.startswith("dm_")
    assert (
        tables["media_api_tokens"][0]["token_hash"]
        == hashlib.sha256(token.encode()).hexdigest()
    )
    assert client.get("tokens", headers=bearer()).json() == {"tokens": [record]}
    assert client.get("devices", headers=bearer(token)).status_code == 200
    assert (
        client.patch(
            device_url, headers=bearer(token), json={"auto_clear_verified": False}
        ).status_code
        == 403
    )
    for url in ("assets", "jobs", "tokens"):
        assert client.get(url, headers=bearer(token)).status_code == 403
    assert (
        client.delete(
            "tokens", headers=bearer(), params={"token_id": record["id"]}
        ).status_code
        == 204
    )
    assert client.get("devices", headers=bearer(token)).status_code == 401


def test_ingest_checks_remote_object_and_registers_only_once(setup):
    client, _, tables, store = setup
    headers = bearer(new_token(client, "ingest:write")["token"])
    store.presign_put.return_value = SignedPut(
        "https://blob.test/put", {"If-None-Match": "*"}
    )
    tables["media_devices"].append({"id": str(uuid4()), "owner_id": OTHER})
    assert (
        client.post(
            "ingest/presign",
            headers=headers,
            json={
                **UPLOAD,
                "device_id": tables["media_devices"][-1]["id"],
            },
        ).status_code
        == 404
    )

    response = client.post("ingest/presign", headers=headers, json=UPLOAD)
    assert response.status_code == 200
    key = f"originals/{SHA256[:2]}/{SHA256}.mp4"
    assert response.json() == {
        "storage_key": key,
        "already_exists": False,
        "url": "https://blob.test/put",
        "headers": {"If-None-Match": "*"},
        "expires_in": 3600,
    }
    store.presign_put.assert_called_once_with(
        key,
        expires_in=3600,
        size_bytes=len(BODY),
        content_type="video/mp4",
        content_md5=UPLOAD["content_md5"],
        sha256=SHA256,
    )

    payload = {**UPLOAD, "etag": f'"{MD5.hexdigest()}"'}
    blob = Blob(key, len(BODY), MD5.hexdigest(), "video/mp4", SHA256)
    for invalid in (
        None,
        Blob(key, len(BODY) - 1, blob.etag, sha256=SHA256),
        Blob(key, len(BODY), "0" * 32, sha256=SHA256),
        Blob(key, len(BODY), blob.etag),
    ):
        store.head.return_value = invalid
        assert (
            client.post("ingest/complete", headers=headers, json=payload).status_code
            == 409
        )
    assert tables["media_assets"] == tables["media_jobs"] == []

    store.head.return_value = blob
    row = client.post("ingest/complete", headers=headers, json=payload).json()
    assert row["status"] == "verified"
    assert row["storage_key"] == key and row["sha256"] == SHA256
    assert (
        client.post("ingest/complete", headers=headers, json=payload).json()["id"]
        == row["id"]
    )
    assert (
        client.get(f"assets/by-hash/{SHA256}", headers=headers).json()["id"]
        == row["id"]
    )
    assert client.post("ingest/presign", headers=headers, json=UPLOAD).json() == {
        "storage_key": key,
        "already_exists": True,
    }
    jobs = client.get("jobs", headers=bearer()).json()["jobs"]
    assert len(jobs) == 2 and {job["job_type"] for job in jobs} == {
        "extract_metadata",
        "generate_proxy",
    }

    store.head.return_value = None
    repair = client.post(
        "ingest/presign", headers=headers, json={**UPLOAD, "filename": "copy.mov"}
    ).json()
    assert repair["already_exists"] is False and repair["storage_key"] == key


@pytest.mark.parametrize(
    ("endpoint", "extra"),
    [("presign", {}), ("complete", {"etag": MD5.hexdigest()})],
)
def test_ingest_rejects_dji_preview_files(setup, endpoint, extra):
    client, _, tables, store = setup
    headers = bearer(new_token(client, "ingest:write")["token"])
    key = f"originals/{SHA256[:2]}/{SHA256}.lrf"
    store.presign_put.return_value = SignedPut("https://blob.test/put", {})
    store.head.return_value = Blob(key, len(BODY), MD5.hexdigest(), "video/mp4", SHA256)
    response = client.post(
        f"ingest/{endpoint}",
        headers=headers,
        json={**UPLOAD, **extra, "filename": "DJI_20260501190000_0001_D.LRF"},
    )

    assert response.status_code == 422
    assert [error["loc"] for error in response.json()["detail"]] == [
        ["body", "filename"]
    ]
    store.presign_put.assert_not_called()
    store.head.assert_not_called()
    assert tables["media_assets"] == tables["media_jobs"] == []


def test_library_pagination_scope_and_original_download(setup):
    client, _, tables, store = setup
    old_id, new_id, foreign_id = str(uuid4()), str(uuid4()), str(uuid4())
    old = {
        "id": old_id,
        "owner_id": OWNER,
        "filename": "old.mp4",
        "media_type": "video",
        "status": "adopted",
        "captured_at": "2026-04-30T00:00:00+00:00",
        "storage_key": "Trip/DCIM/folder/old.mp4",
        "created_at": CREATED,
        "device_id": DEVICE,
    }
    tables["media_assets"].extend(
        [
            old,
            {**old, "id": new_id, "captured_at": CREATED},
            {**old, "id": foreign_id, "owner_id": OTHER},
            {**old, "id": str(uuid4()), "media_type": "image"},
            {**old, "id": str(uuid4()), "status": "verified"},
            {**old, "id": str(uuid4()), "device_id": str(uuid4())},
        ]
    )
    thumbnail = derivative_key(UUID(new_id), "thumbnail")
    tables["media_derivatives"].extend(
        [
            {
                "owner_id": OWNER,
                "asset_id": new_id,
                "kind": "thumbnail",
                "status": "ready",
                "storage_key": thumbnail,
            },
            {
                "owner_id": OWNER,
                "asset_id": new_id,
                "kind": "proxy",
                "status": "failed",
                "storage_key": None,
            },
        ]
    )
    store.presign_get.return_value = "https://blob.test/media"
    first = client.get(
        "assets",
        params={
            "media_type": "video",
            "status": "adopted",
            "device_id": DEVICE,
            "limit": 1,
        },
        headers=bearer(),
    ).json()
    assert first["next_offset"] == 1
    [asset] = first["assets"]
    assert asset["id"] == new_id
    assert asset["derivatives"] == {
        "thumbnail": {"status": "ready", "url": "https://blob.test/media"},
        "proxy": {"status": "failed", "url": None},
    }
    store.presign_get.assert_called_once_with(thumbnail, expires_in=300)

    read_only = bearer(new_token(client, "catalog:read")["token"])
    second = client.get(
        "assets",
        params={
            "media_type": "video",
            "status": "adopted",
            "device_id": DEVICE,
            "limit": 1,
            "offset": 1,
        },
        headers=read_only,
    ).json()
    assert second["next_offset"] is None and second["assets"][0]["id"] == old_id
    assert (
        client.get(f"assets/{new_id}", headers=read_only).json()["derivatives"][
            "thumbnail"
        ]["url"]
        is None
    )
    assert client.get(f"assets/{foreign_id}", headers=read_only).status_code == 404
    assert client.get(f"assets/{old_id}/url", headers=read_only).status_code == 403
    assert (
        client.get(f"assets/{new_id}/url?kind=proxy", headers=bearer()).status_code
        == 404
    )

    url = client.get(f"assets/{old_id}/url?kind=original&download=1", headers=bearer())
    assert url.json() == {"url": "https://blob.test/media", "expires_in": 300}
    store.presign_get.assert_called_with(
        old["storage_key"], expires_in=300, filename="old.mp4"
    )


def test_backfill_preserves_keys_and_can_retry_without_moving_objects(setup):
    _, db, tables, store = setup
    stem = "Trips/East/DCIM/100MEDIA/DJI_20260501190000_0001_D"
    key = f"{stem}.MP4"
    store.list_prefix.side_effect = lambda prefix: iter(
        [
            Blob(key, 20, "multipart-etag-3"),
            Blob(f"{stem}.lrf", 20, "preview-etag"),
            Blob("Trip/DCIM/100MEDIA/._sample.MP4", 20, "ignored"),
            Blob("Trip/DCIM/100MEDIA/.DS_Store", 20, "ignored"),
            Blob("__dji-transfer-probe__/DCIM/fake.MP4", 20, "ignored"),
            Blob("originals/xx/outside.MP4", 20, "ignored"),
        ]
    )
    owner = UUID(OWNER)
    assert adopt_archive(store, None, owner) == 1
    assert tables["media_assets"] == []
    for _ in range(2):
        assert (
            adopt_archive(
                store, db, owner, camera_timezone=ZoneInfo("America/New_York")
            )
            == 1
        )
    [row] = tables["media_assets"]
    assert row["storage_key"] == key
    assert row["sha256"] is None
    assert row["status"] == "adopted" and row["etag"] == "multipart-etag-3"
    assert row["captured_at"] == "2026-05-01T19:00:00-04:00"
    assert len(tables["media_jobs"]) == 2
    store.get_range.assert_not_called()
    store.put_if_absent.assert_not_called()
