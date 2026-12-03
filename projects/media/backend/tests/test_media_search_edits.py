import json
from collections import defaultdict
from unittest.mock import create_autospec
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from supabase import ClientOptions, create_client

from media.captions import format_srt, format_vtt, rebase_utterances_for_clips
from media.providers import (
    EmbeddingProvider,
    ProviderNotConfiguredError,
    TranslationProvider,
)
from media.router import router
from media.storage import BlobStore, edit_output_key

OWNER = str(uuid4())
OTHER = str(uuid4())
CREATED = "2026-05-01T12:00:00+00:00"
ASSET_A = str(uuid4())
ASSET_B = str(uuid4())
FOREIGN = str(uuid4())

VECTOR = [0.1, 0.2, 0.3]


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


def utterance(asset_id, start_ms, end_ms, text, *, speaker=None, background=False, language="en", words=None):
    return {
        "id": str(uuid4()),
        "owner_id": OWNER,
        "asset_id": asset_id,
        "start_ms": start_ms,
        "end_ms": end_ms,
        "text": text,
        "speaker": speaker,
        "language": language,
        "background": background,
        "words": words,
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
        self.tables["media_utterances"].extend(
            [
                utterance(ASSET_A, 0, 2000, "first words", speaker="Alice"),
                utterance(ASSET_A, 2500, 4000, "second sentence", speaker="Bob"),
                utterance(ASSET_A, 5000, 6000, "background noise", background=True),
                utterance(ASSET_B, 0, 1500, "clip b start", speaker="Carol"),
                utterance(ASSET_B, 2000, 3500, "clip b end", speaker="Carol"),
            ]
        )
        self.tables["media_moments"].extend(
            [
                {
                    "id": str(uuid4()),
                    "owner_id": OWNER,
                    "asset_id": ASSET_A,
                    "start_ms": 0,
                    "end_ms": 2000,
                    "description": "first words",
                    "source_kind": "transcript",
                },
                {
                    "id": str(uuid4()),
                    "owner_id": OWNER,
                    "asset_id": ASSET_A,
                    "start_ms": 2500,
                    "end_ms": 4000,
                    "description": "second sentence",
                    "source_kind": "transcript",
                },
                {
                    "id": str(uuid4()),
                    "owner_id": OWNER,
                    "asset_id": ASSET_B,
                    "start_ms": 0,
                    "end_ms": 1500,
                    "description": "clip b start",
                    "source_kind": "visual",
                },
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
        if path == "/rest/v1/rpc/search_media_moments":
            return self._search(payload)

        table = self.tables[path.removeprefix("/rest/v1/")]
        if request.method == "POST":
            row = {"id": str(uuid4()), "created_at": CREATED, **payload}
            table.append(row)
            return httpx.Response(201, json=[row])

        params = request.url.params
        rows = list(table)
        for field, value in params.items():
            if value.startswith("eq."):
                expected = value[3:]
                rows = [row for row in rows if row.get(field) == expected]
            elif value.startswith("in.("):
                expected = value[4:-1].split(",")
                rows = [row for row in rows if row.get(field) in expected]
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
            rows = [{field: row.get(field) for field in columns.split(",")} for row in rows]
        return httpx.Response(200, json=rows)

    def _search(self, payload):
        rows = list(self.tables["media_moments"])
        rows = [row for row in rows if row.get("owner_id") == payload.get("p_owner_id")]
        if payload.get("p_asset_id"):
            rows = [row for row in rows if row.get("asset_id") == payload["p_asset_id"]]
        if payload.get("p_source_kind"):
            rows = [
                row
                for row in rows
                if row.get("source_kind") == payload["p_source_kind"]
            ]
        return httpx.Response(200, json=rows[: payload.get("p_limit", 20)])


class FakeEmbeddingProvider:
    def __init__(self, vector=VECTOR):
        self.vector = vector
        self.calls = 0

    def embed(self, text):
        self.calls += 1
        return self.vector if text else None


class FakeTranslationProvider:
    def __init__(self):
        self.calls = 0

    def translate_cues(self, cues, target_language):
        self.calls += 1
        return [{**cue, "text": f"{target_language}:{cue['text']}"} for cue in cues]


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


def create_edit(client, token, *, clips=None, title="My Edit", captions=None, quality="proxy"):
    body = {
        "title": title,
        "clips": clips or [{"asset_id": ASSET_A, "start_ms": 0, "end_ms": 2000}],
        "quality": quality,
    }
    if captions is not None:
        body["captions"] = captions
    return client.post("edits", headers=bearer(token), json=body)


# --- captions.py unit tests -------------------------------------------------


def test_format_vtt_srt_timestamps_speakers_and_empty():
    cues = [
        {"start_ms": 1000, "end_ms": 2000, "text": "hello", "speaker": "Alice"},
        {"start_ms": 2500, "end_ms": 3000, "text": "world"},
    ]
    assert format_vtt(cues) == (
        "WEBVTT\n"
        "\n"
        "00:00:01.000 --> 00:00:02.000\n"
        "Alice: hello\n"
        "\n"
        "00:00:02.500 --> 00:00:03.000\n"
        "world"
    )
    assert format_srt(cues) == (
        "1\n"
        "00:00:01,000 --> 00:00:02,000\n"
        "Alice: hello\n"
        "\n"
        "2\n"
        "00:00:02,500 --> 00:00:03,000\n"
        "world"
    )
    assert format_vtt([]) == "WEBVTT"
    assert format_srt([]) == ""


def test_rebase_utterances_slices_clamps_and_rebases_two_clips():
    clips = [
        {"asset_id": "a", "start_ms": 1000, "end_ms": 4000},
        {"asset_id": "b", "start_ms": 0, "end_ms": 2000},
    ]
    utterances_by_asset = {
        "a": [
            {"start_ms": 500, "end_ms": 2000, "text": "A1", "speaker": "x"},
            {"start_ms": 2500, "end_ms": 3000, "text": "A2"},
        ],
        "b": [
            {"start_ms": 0, "end_ms": 1000, "text": "B1"},
        ],
    }
    assert rebase_utterances_for_clips(clips, utterances_by_asset) == [
        {"start_ms": 0, "end_ms": 1000, "text": "A1", "speaker": "x"},
        {"start_ms": 1500, "end_ms": 2000, "text": "A2"},
        {"start_ms": 3000, "end_ms": 4000, "text": "B1"},
    ]


def test_rebase_word_level_trims_to_clip_boundaries():
    clips = [{"asset_id": "a", "start_ms": 1000, "end_ms": 4200}]
    utterances_by_asset = {
        "a": [
            {
                "start_ms": 0,
                "end_ms": 10000,
                "text": "one two three four",
                "speaker": "A",
                "words": [
                    {"text": "one", "start_ms": 0, "end_ms": 1000},
                    {"text": "two", "start_ms": 1500, "end_ms": 2500},
                    {"text": "three", "start_ms": 3000, "end_ms": 4000},
                    {"text": "four", "start_ms": 4500, "end_ms": 5500},
                ],
            }
        ]
    }
    assert rebase_utterances_for_clips(clips, utterances_by_asset) == [
        {"start_ms": 500, "end_ms": 3000, "text": "two three", "speaker": "A"}
    ]


def test_rebase_exclude_background():
    clips = [{"asset_id": "a", "start_ms": 0, "end_ms": 2000}]
    utterances_by_asset = {
        "a": [
            {"start_ms": 0, "end_ms": 1000, "text": "bg", "background": True},
            {"start_ms": 1000, "end_ms": 2000, "text": "speech", "background": False},
        ]
    }
    excluded = rebase_utterances_for_clips(
        clips, utterances_by_asset, exclude_background=True
    )
    assert excluded == [{"start_ms": 1000, "end_ms": 2000, "text": "speech"}]
    included = rebase_utterances_for_clips(
        clips, utterances_by_asset, exclude_background=False
    )
    assert included == [
        {"start_ms": 0, "end_ms": 1000, "text": "bg"},
        {"start_ms": 1000, "end_ms": 2000, "text": "speech"},
    ]


def test_edit_output_key():
    edit_id = UUID("00000000-0000-0000-0000-000000000001")
    assert edit_output_key(edit_id) == f"edits/{edit_id}/render_720p.mp4"
    assert edit_output_key(edit_id, "proxy") == f"edits/{edit_id}/render_720p.mp4"
    assert edit_output_key(edit_id, "original") == f"edits/{edit_id}/render_original.mp4"
    with pytest.raises(ValueError):
        edit_output_key(edit_id, "bogus")


# --- providers.py unit tests ------------------------------------------------


def test_embedding_provider_unconfigured_returns_none(monkeypatch):
    monkeypatch.delenv("MEDIA_EMBEDDING_API_KEY", raising=False)
    assert EmbeddingProvider.from_env().embed("hello") is None


def test_embedding_provider_embeds():
    def handler(request):
        assert "/embeddings" in request.url.path
        return httpx.Response(200, json={"data": [{"embedding": VECTOR}]})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        provider = EmbeddingProvider(api_key="k", client=http)
        assert provider.embed("hello") == VECTOR


def test_translation_provider_unconfigured_raises(monkeypatch):
    monkeypatch.delenv("MEDIA_TRANSLATE_API_KEY", raising=False)
    monkeypatch.delenv("MEDIA_EMBEDDING_API_KEY", raising=False)
    with pytest.raises(ProviderNotConfiguredError):
        TranslationProvider.from_env().translate_cues([], "es")


def test_translation_provider_preserves_index_and_timings():
    def handler(request):
        assert "/chat/completions" in request.url.path
        body = json.loads(request.content)
        cues = json.loads(body["messages"][1]["content"])["cues"]
        translations = [
            {"index": cue["index"], "text": f"es:{cue['text']}"} for cue in cues
        ]
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": json.dumps({"translations": translations})}}]},
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        provider = TranslationProvider(api_key="k", client=http)
        result = provider.translate_cues(
            [{"start_ms": 0, "end_ms": 1000, "text": "hi", "speaker": "A"}], "es"
        )
    assert result == [{"start_ms": 0, "end_ms": 1000, "text": "es:hi", "speaker": "A"}]


# --- search API -------------------------------------------------------------


def test_search_hybrid_with_embedding_and_signed_proxy(setup):
    client, _, tables, store, app = setup
    fake = FakeEmbeddingProvider()
    app.state.media_embedding_provider = fake
    tables["media_derivatives"].append(
        {
            "owner_id": OWNER,
            "asset_id": ASSET_A,
            "kind": "proxy",
            "status": "ready",
            "storage_key": f"derivatives/{ASSET_A}/proxy_720p.mp4",
        }
    )
    store.presign_get.return_value = "https://blob.test/media"
    token = new_token(client, "catalog:read", "media:presign")["token"]
    response = client.get("search", params={"q": "hello"}, headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["mode"] == "hybrid"
    assert body["query"] == "hello"
    assert fake.calls == 1
    by_asset = {row["asset_id"]: row["proxy_url"] for row in body["results"]}
    assert by_asset[ASSET_A] == "https://blob.test/media"
    assert by_asset[ASSET_B] is None


def test_search_keyword_fallback_without_provider(setup):
    client, _, _, _, _ = setup
    token = new_token(client, "catalog:read")["token"]
    response = client.get("search", params={"q": "hello"}, headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["mode"] == "keyword"
    assert body["results"][0]["proxy_url"] is None


def test_search_scope_enforced_and_query_validated(setup):
    client, _, _, _, _ = setup
    edit_token = new_token(client, "edits:write")["token"]
    assert client.get("search", params={"q": "x"}, headers=bearer(edit_token)).status_code == 403
    read = new_token(client, "catalog:read")["token"]
    assert client.get("search", headers=bearer(read)).status_code == 422
    assert client.get("search", params={"q": "x" * 501}, headers=bearer(read)).status_code == 422


# --- transcript + asset captions --------------------------------------------


def test_transcript_ownership_ordering_and_background_flags(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    assert client.get(f"assets/{FOREIGN}/transcript", headers=bearer(read)).status_code == 404
    assert client.get(f"assets/{uuid4()}/transcript", headers=bearer(read)).status_code == 404

    response = client.get(f"assets/{ASSET_A}/transcript", headers=bearer(read))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["asset_id"] == ASSET_A
    assert [u["text"] for u in body["utterances"]] == ["first words", "second sentence"]
    assert [u["start_ms"] for u in body["utterances"]] == [0, 2500]

    with_background = client.get(
        f"assets/{ASSET_A}/transcript", params={"include_background": True}, headers=bearer(read)
    ).json()
    assert len(with_background["utterances"]) == 3


def test_asset_captions_original_formats_and_cache(setup):
    client, _, tables, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    vtt = client.get(f"assets/{ASSET_A}/captions", headers=bearer(read))
    assert vtt.status_code == 200, vtt.text
    assert vtt.json()["content"] == (
        "WEBVTT\n"
        "\n"
        "00:00:00.000 --> 00:00:02.000\n"
        "Alice: first words\n"
        "\n"
        "00:00:02.500 --> 00:00:04.000\n"
        "Bob: second sentence"
    )
    assert vtt.json()["language"] == "en"

    srt = client.get(
        f"assets/{ASSET_A}/captions", params={"format": "srt"}, headers=bearer(read)
    ).json()
    assert srt["content"].startswith("1\n00:00:00,000 --> 00:00:02,000\nAlice: first words")

    # A second identical request is served from the cache, not re-inserted.
    height = len(tables["media_caption_tracks"])
    client.get(f"assets/{ASSET_A}/captions", headers=bearer(read))
    assert len(tables["media_caption_tracks"]) == height


def test_asset_captions_translated_and_cached(setup):
    client, _, tables, _, app = setup
    fake = FakeTranslationProvider()
    app.state.media_translation_provider = fake
    read = new_token(client, "catalog:read")["token"]
    response = client.get(
        f"assets/{ASSET_A}/captions", params={"language": "es"}, headers=bearer(read)
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["language"] == "es"
    assert "es:first words" in body["content"]
    assert fake.calls == 1

    client.get(f"assets/{ASSET_A}/captions", params={"language": "es"}, headers=bearer(read))
    assert fake.calls == 1  # second call hit the cache


def test_asset_captions_unconfigured_translation_503(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    response = client.get(
        f"assets/{ASSET_A}/captions", params={"language": "es"}, headers=bearer(read)
    )
    assert response.status_code == 503


# --- edits ------------------------------------------------------------------


def test_create_edit_validates_and_enqueues_render_job(setup):
    client, _, tables, _, _ = setup
    write = new_token(client, "edits:write")["token"]

    assert client.post("edits", headers=bearer(write), json={"title": "", "clips": []}).status_code == 422
    assert (
        client.post(
            "edits",
            headers=bearer(write),
            json={"title": "Bad", "clips": [{"asset_id": ASSET_A, "start_ms": 10, "end_ms": 10}]},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "edits",
            headers=bearer(write),
            json={"title": "Foreign", "clips": [{"asset_id": FOREIGN, "start_ms": 0, "end_ms": 100}]},
        ).status_code
        == 404
    )

    response = create_edit(
        client,
        write,
        title="Highlights",
        clips=[
            {"asset_id": ASSET_A, "start_ms": 0, "end_ms": 2000},
            {"asset_id": ASSET_B, "start_ms": 500, "end_ms": 2500},
        ],
        captions={"enabled": True, "language": "en", "burn_in": True, "exclude_background": True},
    )
    assert response.status_code == 201, response.text
    edit = response.json()
    assert edit["title"] == "Highlights"
    assert edit["status"] == "queued"
    assert edit["instructions"]["quality"] == "proxy"
    assert edit["instructions"]["captions"]["burn_in"] is True
    assert len(edit["instructions"]["clips"]) == 2

    [job] = tables["media_jobs"]
    assert job["owner_id"] == OWNER
    assert job["edit_id"] == edit["id"]
    assert job["job_type"] == "render_edit"
    assert job["payload"] == {"quality": "proxy"}


def test_create_edit_requires_scope(setup):
    client, _, _, _, _ = setup
    read = new_token(client, "catalog:read")["token"]
    assert client.post(
        "edits",
        headers=bearer(read),
        json={
            "title": "Nope",
            "clips": [{"asset_id": ASSET_A, "start_ms": 0, "end_ms": 100}],
        },
    ).status_code == 403


def test_list_and_get_edit_pagination_and_output_url(setup):
    client, _, tables, store, _ = setup
    write = new_token(client, "edits:write")["token"]
    read = new_token(client, "catalog:read")["token"]
    first = create_edit(client, write, title="One").json()
    second = create_edit(client, write, title="Two").json()

    listing = client.get("edits", headers=bearer(read)).json()
    ids = [edit["id"] for edit in listing["edits"]]
    assert set(ids) == {first["id"], second["id"]}

    page = client.get("edits", params={"limit": 1}, headers=bearer(read)).json()
    assert page["next_offset"] == 1 and [edit["id"] for edit in page["edits"]] == ids[:1]
    rest = client.get(
        "edits", params={"limit": 1, "offset": 1}, headers=bearer(read)
    ).json()
    assert rest["next_offset"] is None and [edit["id"] for edit in rest["edits"]] == ids[1:]

    detail = client.get(f"edits/{first['id']}", headers=bearer(read)).json()
    assert detail["status"] == "queued" and detail["output_url"] is None

    tables["media_edits"][0].update(
        status="ready", output_storage_key=f"edits/{first['id']}/render_720p.mp4"
    )
    signing = new_token(client, "catalog:read", "media:presign")["token"]
    store.presign_get.return_value = "https://blob.test/edit"
    ready = client.get(f"edits/{first['id']}", headers=bearer(signing)).json()
    assert ready["output_url"] == "https://blob.test/edit"


def test_edit_url_requires_ready_and_presign_scope(setup):
    client, _, tables, store, _ = setup
    write = new_token(client, "edits:write")["token"]
    edit = create_edit(client, write).json()

    presign = new_token(client, "media:presign")["token"]
    assert client.get(f"edits/{edit['id']}/url", headers=bearer(presign)).status_code == 404

    tables["media_edits"][0].update(
        status="ready", output_storage_key=f"edits/{edit['id']}/render_720p.mp4"
    )
    read_only = new_token(client, "catalog:read")["token"]
    assert client.get(f"edits/{edit['id']}/url", headers=bearer(read_only)).status_code == 403

    store.presign_get.return_value = "https://blob.test/url"
    response = client.get(
        f"edits/{edit['id']}/url", params={"download": 1}, headers=bearer(presign)
    )
    assert response.status_code == 200, response.text
    assert response.json() == {"url": "https://blob.test/url", "expires_in": 300}
    store.presign_get.assert_called_once_with(
        f"edits/{edit['id']}/render_720p.mp4",
        expires_in=300,
        filename="render_720p.mp4",
    )


def test_edit_captions_rebases_two_clips_and_caches_translation(setup):
    client, _, tables, _, app = setup
    write = new_token(client, "edits:write")["token"]
    read = new_token(client, "catalog:read")["token"]
    edit = create_edit(
        client,
        write,
        clips=[
            {"asset_id": ASSET_A, "start_ms": 0, "end_ms": 2000},
            {"asset_id": ASSET_B, "start_ms": 0, "end_ms": 1500},
        ],
    ).json()

    response = client.get(f"edits/{edit['id']}/captions", headers=bearer(read))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["edit_id"] == edit["id"]
    assert body["content"] == (
        "WEBVTT\n"
        "\n"
        "00:00:00.000 --> 00:00:02.000\n"
        "Alice: first words\n"
        "\n"
        "00:00:02.000 --> 00:00:03.500\n"
        "Carol: clip b start"
    )
    height = len(tables["media_caption_tracks"])
    client.get(f"edits/{edit['id']}/captions", headers=bearer(read))
    assert len(tables["media_caption_tracks"]) == height

    fake = FakeTranslationProvider()
    app.state.media_translation_provider = fake
    translated = client.get(
        f"edits/{edit['id']}/captions", params={"language": "es"}, headers=bearer(read)
    )
    assert translated.status_code == 200, translated.text
    assert "es:first words" in translated.json()["content"]
    assert fake.calls == 1