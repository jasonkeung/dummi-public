import json
from collections import defaultdict
from unittest.mock import create_autospec
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from supabase import ClientOptions, create_client

from media.router import router
from media.storage import BlobStore

OWNER = str(uuid4())
OTHER = str(uuid4())
CREATED = "2026-05-01T12:00:00+00:00"
ASSET_A = str(uuid4())
ASSET_B = str(uuid4())
FOREIGN = str(uuid4())
SPEAKER_MOM = str(uuid4())
SPEAKER_ALEX = str(uuid4())
FOREIGN_SPEAKER = str(uuid4())


def bearer(token="owner-jwt"):
    return {"Authorization": f"Bearer {token}"}


def asset_row(asset_id, owner=OWNER, filename="clip.mp4"):
    return {
        "id": asset_id,
        "owner_id": owner,
        "filename": filename,
        "media_type": "video",
        "status": "verified",
        "storage_key": f"originals/testing/{asset_id}.mp4",
        "content_type": "video/mp4",
        "size_bytes": 100,
        "etag": "etag",
        "created_at": CREATED,
    }


def speaker_row(speaker_id, name, owner=OWNER, is_recurring=True):
    return {
        "id": speaker_id,
        "owner_id": owner,
        "name": name,
        "is_recurring": is_recurring,
        "created_at": CREATED,
    }


def utterance(
    asset_id,
    start_ms,
    end_ms,
    text,
    *,
    speaker_id=None,
    diarization_label=None,
    is_background=False,
    language="en",
    owner=OWNER,
):
    return {
        "id": str(uuid4()),
        "owner_id": owner,
        "asset_id": asset_id,
        "start_ms": start_ms,
        "end_ms": end_ms,
        "speaker_id": speaker_id,
        "diarization_label": diarization_label,
        "is_background": is_background,
        "language": language,
        "text": text,
    }


class FakeSupabase:
    def __init__(self):
        self.tables = defaultdict(list)
        self.tables["media_assets"].extend(
            [
                asset_row(ASSET_A, filename="a.mp4"),
                asset_row(ASSET_B, filename="b.mp4"),
                asset_row(FOREIGN, owner=OTHER, filename="foreign.mp4"),
            ]
        )
        self.tables["media_speakers"].extend(
            [
                speaker_row(SPEAKER_MOM, "Mom"),
                speaker_row(SPEAKER_ALEX, "Alex", is_recurring=False),
                speaker_row(FOREIGN_SPEAKER, "Stranger", owner=OTHER),
            ]
        )
        self.tables["media_utterances"].extend(
            [
                utterance(
                    ASSET_A,
                    0,
                    2000,
                    "first words",
                    speaker_id=SPEAKER_MOM,
                    diarization_label="SPEAKER_00",
                ),
                utterance(
                    ASSET_A,
                    2500,
                    4000,
                    "second sentence",
                    diarization_label="SPEAKER_01",
                ),
                utterance(ASSET_A, 5000, 6000, "background noise", is_background=True),
                utterance(
                    ASSET_B,
                    0,
                    1500,
                    "clip b start",
                    speaker_id=SPEAKER_ALEX,
                    diarization_label="SPEAKER_00",
                ),
                utterance(
                    FOREIGN,
                    0,
                    1000,
                    "foreign words",
                    owner=OTHER,
                ),
            ]
        )

    def request(self, request):
        assert request.url.host == "media.test"
        path = request.url.path
        if path == "/auth/v1/user":
            token = request.headers["Authorization"]
            if token not in ("Bearer owner-jwt", "Bearer other-jwt"):
                return httpx.Response(401, json={"message": "Invalid JWT"})
            return httpx.Response(
                200,
                json={
                    "id": OWNER if token == "Bearer owner-jwt" else OTHER,
                    "email": "owner@example.invalid",
                    "aud": "authenticated",
                    "app_metadata": {},
                    "user_metadata": {},
                    "created_at": CREATED,
                },
            )

        payload = json.loads(request.content) if request.content else None
        table = self.tables[path.removeprefix("/rest/v1/")]
        params = request.url.params
        method = request.method

        if method == "POST":
            row = {"id": str(uuid4()), "created_at": CREATED, **payload}
            table.append(row)
            return httpx.Response(201, json=[row])

        rows = list(table)
        for field, value in params.items():
            if value.startswith("eq."):
                expected = value[3:]
                rows = [row for row in rows if row.get(field) == expected]
            elif value.startswith("in.("):
                expected = value[4:-1].split(",")
                rows = [row for row in rows if row.get(field) in expected]

        if method == "PATCH":
            for row in rows:
                row.update(payload)
            return httpx.Response(200, json=rows)

        if method == "DELETE":
            for row in rows:
                table.remove(row)
            return httpx.Response(200, json=rows)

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
            rows = [
                {field: row.get(field) for field in columns.split(",")} for row in rows
            ]
        return httpx.Response(200, json=rows)


@pytest.fixture
def setup(monkeypatch):
    monkeypatch.setenv("MEDIA_OWNER_ID", OWNER)
    monkeypatch.delenv("MEDIA_EMBEDDING_API_KEY", raising=False)
    monkeypatch.delenv("MEDIA_TRANSLATE_API_KEY", raising=False)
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
            yield client, db, service.tables, store, app


def new_token(client, *scopes):
    response = client.post(
        "tokens", headers=bearer(), json={"name": "Mac", "scopes": list(scopes)}
    )
    assert response.status_code == 201, response.text
    return response.json()


# --- speakers CRUD ----------------------------------------------------------


def test_list_speakers_ordered_by_name_and_owner_scoped(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    response = client.get("speakers", headers=bearer(read))
    assert response.status_code == 200, response.text
    speakers = response.json()["speakers"]
    assert [s["name"] for s in speakers] == ["Alex", "Mom"]
    assert set(speakers[0]) == {"id", "name", "is_recurring", "created_at"}
    assert speakers[0]["is_recurring"] is False
    assert speakers[1]["is_recurring"] is True


def test_create_speaker_trims_and_validates_name(setup):
    client, _, tables, _, _ = setup
    write = new_token(client, "annotations:write")["token"]

    assert (
        client.post("speakers", headers=bearer(write), json={"name": "   "}).status_code
        == 422
    )
    assert (
        client.post(
            "speakers", headers=bearer(write), json={"name": "x" * 101}
        ).status_code
        == 422
    )

    response = client.post(
        "speakers", headers=bearer(write), json={"name": "  Dad  "}
    )
    assert response.status_code == 201, response.text
    speaker = response.json()
    assert speaker["name"] == "Dad"
    assert speaker["is_recurring"] is True
    assert speaker["owner_id"] == OWNER

    recurring = client.post(
        "speakers",
        headers=bearer(write),
        json={"name": "Kid", "is_recurring": False},
    ).json()
    assert recurring["is_recurring"] is False
    assert len(tables["media_speakers"]) == 5


def test_update_speaker_requires_field_and_404s_foreign(setup):
    client, _, tables, _, _ = setup
    write = new_token(client, "annotations:write")["token"]

    assert (
        client.patch(f"speakers/{SPEAKER_MOM}", headers=bearer(write), json={}).status_code
        == 422
    )
    assert (
        client.patch(
            f"speakers/{FOREIGN_SPEAKER}",
            headers=bearer(write),
            json={"name": "Nope"},
        ).status_code
        == 404
    )
    assert (
        client.patch(
            f"speakers/{uuid4()}", headers=bearer(write), json={"name": "Nope"}
        ).status_code
        == 404
    )

    response = client.patch(
        f"speakers/{SPEAKER_MOM}",
        headers=bearer(write),
        json={"name": "Mother", "is_recurring": False},
    )
    assert response.status_code == 200, response.text
    assert response.json()["name"] == "Mother"
    assert response.json()["is_recurring"] is False
    assert tables["media_speakers"][0]["name"] == "Mother"


def test_delete_speaker_204_and_404s_foreign(setup):
    client, _, tables, _, _ = setup
    write = new_token(client, "annotations:write")["token"]

    assert (
        client.delete(f"speakers/{FOREIGN_SPEAKER}", headers=bearer(write)).status_code
        == 404
    )
    assert (
        client.delete(f"speakers/{uuid4()}", headers=bearer(write)).status_code == 404
    )

    response = client.delete(f"speakers/{SPEAKER_ALEX}", headers=bearer(write))
    assert response.status_code == 204
    assert len(tables["media_speakers"]) == 2
    assert all(s["id"] != SPEAKER_ALEX for s in tables["media_speakers"])


def test_speakers_require_scope(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    assert client.get("speakers", headers=bearer(read)).status_code == 200
    assert (
        client.post("speakers", headers=bearer(read), json={"name": "Nope"}).status_code
        == 403
    )
    assert (
        client.patch(
            f"speakers/{SPEAKER_MOM}", headers=bearer(read), json={"name": "Nope"}
        ).status_code
        == 403
    )
    assert client.delete(f"speakers/{SPEAKER_MOM}", headers=bearer(read)).status_code == 403


# --- utterance annotation ---------------------------------------------------


def test_assign_speaker_to_utterance_and_invalidate_captions(setup):
    client, _, tables, _, _ = setup
    write = new_token(client, "annotations:write")["token"]
    read = new_token(client, "catalog:read")["token"]

    # Prime the caption cache for ASSET_A.
    client.get(f"assets/{ASSET_A}/captions", headers=bearer(read))
    assert len(tables["media_caption_tracks"]) == 1

    target = tables["media_utterances"][1]  # "second sentence", no speaker yet
    response = client.patch(
        f"utterances/{target['id']}",
        headers=bearer(write),
        json={"speaker_id": SPEAKER_ALEX},
    )
    assert response.status_code == 200, response.text
    assert response.json()["speaker_id"] == SPEAKER_ALEX
    assert target["speaker_id"] == SPEAKER_ALEX

    # Caption cache for the utterance's asset was invalidated.
    assert len(tables["media_caption_tracks"]) == 0


def test_toggle_background_and_invalidate_captions(setup):
    client, _, tables, _, _ = setup
    write = new_token(client, "annotations:write")["token"]
    read = new_token(client, "catalog:read")["token"]

    client.get(f"assets/{ASSET_A}/captions", headers=bearer(read))
    assert len(tables["media_caption_tracks"]) == 1

    target = tables["media_utterances"][0]
    assert target["is_background"] is False
    response = client.patch(
        f"utterances/{target['id']}",
        headers=bearer(write),
        json={"is_background": True},
    )
    assert response.status_code == 200, response.text
    assert response.json()["is_background"] is True
    assert target["is_background"] is True
    assert len(tables["media_caption_tracks"]) == 0


def test_utterance_update_validation_and_ownership(setup):
    client, _, tables, _, _ = setup
    write = new_token(client, "annotations:write")["token"]

    # 422 when neither field is provided.
    assert (
        client.patch(
            f"utterances/{uuid4()}", headers=bearer(write), json={}
        ).status_code
        == 422
    )

    owned_utterance = next(
        u for u in tables["media_utterances"] if u["owner_id"] == OWNER
    )
    # 404 when the speaker belongs to another owner.
    assert (
        client.patch(
            f"utterances/{owned_utterance['id']}",
            headers=bearer(write),
            json={"speaker_id": FOREIGN_SPEAKER},
        ).status_code
        == 404
    )

    # 404 when the utterance belongs to another owner.
    foreign_utterance = next(
        u for u in tables["media_utterances"] if u["owner_id"] == OTHER
    )
    assert (
        client.patch(
            f"utterances/{foreign_utterance['id']}",
            headers=bearer(write),
            json={"is_background": True},
        ).status_code
        == 404
    )


def test_utterance_update_requires_scope(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    assert (
        client.patch(
            f"utterances/{uuid4()}", headers=bearer(read), json={"is_background": True}
        ).status_code
        == 403
    )


# --- speaker name resolution in transcripts & captions ---------------------


def test_transcript_resolves_speaker_names_and_falls_back(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    response = client.get(
        f"assets/{ASSET_A}/transcript",
        params={"include_background": True},
        headers=bearer(read),
    )
    assert response.status_code == 200, response.text
    utterances = response.json()["utterances"]
    by_text = {u["text"]: u for u in utterances}
    assert by_text["first words"]["speaker"] == "Mom"
    assert by_text["second sentence"]["speaker"] == "SPEAKER_01"
    assert by_text["background noise"]["speaker"] is None


def test_asset_captions_use_resolved_speaker_names(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    response = client.get(f"assets/{ASSET_A}/captions", headers=bearer(read))
    assert response.status_code == 200, response.text
    content = response.json()["content"]
    assert "Mom: first words" in content
    assert "SPEAKER_01: second sentence" in content


def test_edit_captions_use_resolved_speaker_names(setup):
    client, _, _, _, _ = setup
    write = new_token(client, "edits:write")["token"]
    read = new_token(client, "catalog:read")["token"]
    edit = client.post(
        "edits",
        headers=bearer(write),
        json={
            "title": "Cut",
            "clips": [{"asset_id": ASSET_B, "start_ms": 0, "end_ms": 1500}],
        },
    ).json()
    response = client.get(f"edits/{edit['id']}/captions", headers=bearer(read))
    assert response.status_code == 200, response.text
    assert "Alex: clip b start" in response.json()["content"]
