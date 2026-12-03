import re
import secrets
from base64 import b64decode
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from fastapi.routing import APIRoute
from postgrest.exceptions import APIError
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from .auth import (
    TOKEN_PREFIX,
    Authenticated,
    CatalogDB,
    Owner,
    Principal,
    Scope,
    require_scope,
    token_hash,
)
from .captions import format_srt, format_vtt, rebase_utterances_for_clips
from .catalog import AssetRegistration, AssetStatus, MediaType, media_format
from .config import configured_blob_store
from .providers import (
    EmbeddingProvider,
    ProviderNotConfiguredError,
    TranslationProvider,
)
from .storage import (
    DERIVATIVE_FILENAMES,
    Blob,
    BlobStore,
    StorageError,
    normalized_etag,
    original_key,
)

GET_TTL = 300
PUT_TTL = 3600
MAX_UPLOAD_BYTES = 5 * 1024**3 - 5 * 1024**2
NAME = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
TITLE = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
SHA256_PATTERN = r"^[0-9a-f]{64}$"
TOKEN_FIELDS = ("id", "name", "scopes", "created_at")
DISPLAY_DERIVATIVES = ("thumbnail", "proxy")


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def private_handler(request: Request) -> Response:
            try:
                response = await handler(request)
            except StorageError:
                raise HTTPException(503, "Media storage unavailable") from None
            except APIError:
                raise HTTPException(502, "Media catalog unavailable") from None
            response.headers["Cache-Control"] = "no-store"
            return response

        return private_handler


router = APIRouter(route_class=PrivateRoute)
IngestWriter = Annotated[Principal, Depends(require_scope("ingest:write"))]
CatalogReader = Annotated[Principal, Depends(require_scope("catalog:read"))]
UrlSigner = Annotated[Principal, Depends(require_scope("media:presign"))]
EditWriter = Annotated[Principal, Depends(require_scope("edits:write"))]
AnnotationWriter = Annotated[Principal, Depends(require_scope("annotations:write"))]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DeviceCreate(Input):
    name: NAME
    auto_clear_verified: bool = False


class DeviceUpdate(Input):
    name: NAME | None = None
    auto_clear_verified: bool | None = None

    @field_validator("name", "auto_clear_verified")
    @classmethod
    def reject_explicit_null(cls, value):
        if value is None:
            raise ValueError("Device fields cannot be null")
        return value


class TokenCreate(Input):
    name: NAME
    scopes: list[Scope] = Field(min_length=1, max_length=5)


class Clip(Input):
    asset_id: UUID
    start_ms: int = Field(ge=0)
    end_ms: int = Field(ge=0)

    @model_validator(mode="after")
    def ordered_window(self):
        if self.end_ms <= self.start_ms:
            raise ValueError("end_ms must be greater than start_ms")
        return self


class CaptionOptions(Input):
    enabled: bool = True
    language: str | None = None
    burn_in: bool = False
    exclude_background: bool = True


class EditCreate(Input):
    title: TITLE
    clips: list[Clip] = Field(min_length=1, max_length=100)
    captions: CaptionOptions = Field(default_factory=CaptionOptions)
    quality: Literal["proxy", "original"] = "proxy"


class SpeakerCreate(Input):
    name: NAME
    is_recurring: bool = True


class SpeakerUpdate(Input):
    name: NAME | None = None
    is_recurring: bool | None = None

    @field_validator("name", "is_recurring")
    @classmethod
    def reject_explicit_null(cls, value):
        if value is None:
            raise ValueError("Speaker fields cannot be null")
        return value


class UtteranceUpdate(Input):
    speaker_id: UUID | None = None
    is_background: bool | None = None


class Upload(Input):
    device_id: UUID
    filename: str = Field(min_length=1, max_length=255)
    sha256: str = Field(pattern=SHA256_PATTERN)
    size_bytes: int = Field(gt=0, le=MAX_UPLOAD_BYTES, strict=True)
    content_md5: str = Field(pattern=r"^[A-Za-z0-9+/]{22}==$")

    @field_validator("filename")
    @classmethod
    def media_filename(cls, filename: str) -> str:
        if (
            not filename.isprintable()
            or "/" in filename
            or "\\" in filename
            or not media_format(filename)
        ):
            raise ValueError(
                "Expected a supported media filename without directory components"
            )
        return filename

    @property
    def key(self) -> str:
        return original_key(self.sha256, self.filename)

    @property
    def md5_hex(self) -> str:
        return b64decode(self.content_md5).hex()


class UploadComplete(Upload):
    etag: str = Field(min_length=32, max_length=34)
    captured_at: AwareDatetime | None = None

    @field_validator("etag")
    @classmethod
    def single_part_etag(cls, etag: str) -> str:
        if not re.fullmatch(r'(?:[0-9a-fA-F]{32}|"[0-9a-fA-F]{32}")', etag):
            raise ValueError("Expected a single-part ETag")
        return normalized_etag(etag).lower()


def _store(request: Request) -> BlobStore:
    return (
        getattr(request.app.state, "media_blob_store", None) or configured_blob_store()
    )


def _owned(db, table: str, principal: Principal, columns: str = "*"):
    return db.table(table).select(columns).eq("owner_id", str(principal.owner_id))


def _find(query) -> dict | None:
    rows = query.limit(1).execute().data
    return rows[0] if rows else None


def _asset(db, principal: Principal, asset_id: UUID) -> dict:
    row = _find(_owned(db, "media_assets", principal).eq("id", str(asset_id)))
    if row is None:
        raise HTTPException(404, "Media asset not found")
    return row


def _device(db, principal: Principal, device_id: UUID) -> dict:
    row = _find(_owned(db, "media_devices", principal).eq("id", str(device_id)))
    if row is None:
        raise HTTPException(404, "Media device not found")
    return row


def _by_hash(db, principal: Principal, sha256: str) -> dict | None:
    return _find(_owned(db, "media_assets", principal).eq("sha256", sha256))


def _matches_upload(blob: Blob, data: Upload) -> bool:
    return (
        blob.size_bytes == data.size_bytes
        and blob.etag.lower() == data.md5_hex
        and blob.sha256 == data.sha256
    )


@router.get("/devices")
def list_devices(principal: Authenticated, db: CatalogDB):
    if not (principal.permits("catalog:read") or principal.permits("ingest:write")):
        raise HTTPException(403, "Token scope is insufficient")
    return {
        "devices": _owned(db, "media_devices", principal)
        .order("created_at")
        .execute()
        .data
    }


@router.post("/devices", status_code=201)
def create_device(data: DeviceCreate, principal: Owner, db: CatalogDB):
    return (
        db.table("media_devices")
        .insert({"owner_id": str(principal.owner_id), **data.model_dump()})
        .execute()
        .data[0]
    )


@router.patch("/devices/{device_id}")
def update_device(device_id: UUID, data: DeviceUpdate, principal: Owner, db: CatalogDB):
    changes = data.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one device field is required")
    rows = (
        db.table("media_devices")
        .update(changes)
        .eq("owner_id", str(principal.owner_id))
        .eq("id", str(device_id))
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "Media device not found")
    return rows[0]


@router.post("/ingest/presign")
def presign_ingest(
    request: Request, data: Upload, principal: IngestWriter, db: CatalogDB
):
    _device(db, principal, data.device_id)
    existing = _by_hash(db, principal, data.sha256)
    store = _store(request)
    key = data.key
    _, content_type = media_format(data.filename)
    if existing:
        if (
            existing["status"] != "verified"
            or existing["size_bytes"] != data.size_bytes
            or existing["etag"] != data.md5_hex
        ):
            raise HTTPException(409, "Digest conflicts with an existing catalog entry")
        key, content_type = existing["storage_key"], existing["content_type"]
        blob = store.head(key)
        if blob:
            if not _matches_upload(blob, data):
                raise HTTPException(409, "Stored object did not pass verification")
            return {"storage_key": key, "already_exists": True}
    signed = store.presign_put(
        key,
        expires_in=PUT_TTL,
        size_bytes=data.size_bytes,
        content_type=content_type,
        content_md5=data.content_md5,
        sha256=data.sha256,
    )
    return {
        "storage_key": key,
        "already_exists": False,
        "url": signed.url,
        "headers": signed.headers,
        "expires_in": PUT_TTL,
    }


@router.post("/ingest/complete")
def complete_ingest(
    request: Request, data: UploadComplete, principal: IngestWriter, db: CatalogDB
):
    _device(db, principal, data.device_id)
    existing = _by_hash(db, principal, data.sha256)
    key = (
        existing["storage_key"]
        if existing and existing["status"] == "verified"
        else data.key
    )
    blob = _store(request).head(key)
    if blob is None or data.etag != data.md5_hex or not _matches_upload(blob, data):
        raise HTTPException(409, "Uploaded object did not pass verification")

    media_type, content_type = media_format(data.filename)
    try:
        return AssetRegistration(
            storage_key=key,
            filename=data.filename,
            media_type=media_type,
            content_type=content_type,
            size_bytes=data.size_bytes,
            etag=data.etag,
            status="verified",
            captured_at=data.captured_at,
            sha256=data.sha256,
            device_id=data.device_id,
        ).register(db, principal.owner_id)
    except APIError as exc:
        if exc.code == "23505":
            raise HTTPException(
                409, "Digest conflicts with an existing catalog entry"
            ) from None
        raise


def _with_derivatives(
    request: Request, rows: list[dict], principal: Principal, db
) -> list[dict]:
    if not rows:
        return rows
    derivatives = (
        _owned(db, "media_derivatives", principal, "asset_id,kind,status,storage_key")
        .in_("asset_id", [row["id"] for row in rows])
        .in_("kind", list(DISPLAY_DERIVATIVES))
        .execute()
        .data
    )
    by_asset_kind = {(row["asset_id"], row["kind"]): row for row in derivatives}
    store = None
    for asset in rows:
        asset["derivatives"] = {}
        for kind in DISPLAY_DERIVATIVES:
            derivative = by_asset_kind.get((asset["id"], kind), {"status": "pending"})
            url = None
            if derivative["status"] == "ready" and principal.permits("media:presign"):
                if store is None:
                    store = _store(request)
                url = store.presign_get(derivative["storage_key"], expires_in=GET_TTL)
            asset["derivatives"][kind] = {"status": derivative["status"], "url": url}
    return rows


@router.get("/assets")
def list_assets(
    request: Request,
    principal: CatalogReader,
    db: CatalogDB,
    media_type: MediaType | None = None,
    device_id: UUID | None = None,
    status: AssetStatus | None = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
):
    query = _owned(db, "media_assets", principal)
    for field, value in {
        "media_type": media_type,
        "device_id": device_id,
        "status": status,
    }.items():
        if value is not None:
            query = query.eq(field, str(value))
    rows = (
        query.order("captured_at", desc=True, nullsfirst=False)
        .order("created_at", desc=True)
        .order("id", desc=True)
        .range(offset, offset + limit)
        .execute()
        .data
    )
    return {
        "assets": _with_derivatives(request, rows[:limit], principal, db),
        "next_offset": offset + limit if len(rows) > limit else None,
    }


@router.get("/assets/by-hash/{sha256}")
def asset_by_hash(
    sha256: Annotated[str, Path(pattern=SHA256_PATTERN)],
    principal: Authenticated,
    db: CatalogDB,
):
    if not (principal.permits("catalog:read") or principal.permits("ingest:write")):
        raise HTTPException(403, "Token scope is insufficient")
    row = _by_hash(db, principal, sha256)
    if row is None:
        raise HTTPException(404, "Media asset not found")
    return row


@router.get("/assets/{asset_id}")
def get_asset(
    request: Request, asset_id: UUID, principal: CatalogReader, db: CatalogDB
):
    return _with_derivatives(request, [_asset(db, principal, asset_id)], principal, db)[
        0
    ]


@router.get("/assets/{asset_id}/url")
def get_asset_url(
    request: Request,
    asset_id: UUID,
    principal: UrlSigner,
    db: CatalogDB,
    kind: Literal["original", "proxy", "thumbnail"] = "original",
    download: Annotated[int, Query(ge=0, le=1)] = 0,
):
    asset = _asset(db, principal, asset_id)
    if kind == "original":
        key, filename = asset["storage_key"], asset["filename"]
    else:
        row = _find(
            _owned(db, "media_derivatives", principal, "storage_key")
            .eq("asset_id", str(asset_id))
            .eq("kind", kind)
            .eq("status", "ready")
        )
        if row is None:
            raise HTTPException(404, "Media derivative is not ready")
        key, filename = row["storage_key"], DERIVATIVE_FILENAMES[kind]
    url = _store(request).presign_get(
        key, expires_in=GET_TTL, filename=filename if download else None
    )
    return {"url": url, "expires_in": GET_TTL}


@router.get("/tokens")
def list_tokens(principal: Owner, db: CatalogDB):
    rows = (
        _owned(db, "media_api_tokens", principal, ",".join(TOKEN_FIELDS))
        .order("created_at")
        .execute()
        .data
    )
    return {"tokens": rows}


@router.post("/tokens", status_code=201)
def create_token(data: TokenCreate, principal: Owner, db: CatalogDB):
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    row = (
        db.table("media_api_tokens")
        .insert(
            {
                "owner_id": str(principal.owner_id),
                "name": data.name,
                "scopes": sorted(set(data.scopes)),
                "token_hash": token_hash(token),
            }
        )
        .execute()
        .data[0]
    )
    return {**{field: row[field] for field in TOKEN_FIELDS}, "token": token}


@router.delete("/tokens", status_code=204)
@router.delete("/tokens/{token_id}", status_code=204)
def delete_token(token_id: UUID, principal: Owner, db: CatalogDB):
    rows = (
        db.table("media_api_tokens")
        .delete()
        .eq("owner_id", str(principal.owner_id))
        .eq("id", str(token_id))
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "Media token not found")


@router.get("/jobs")
def list_jobs(
    principal: Owner, db: CatalogDB, limit: Annotated[int, Query(ge=1, le=100)] = 50
):
    return {
        "jobs": _owned(db, "media_jobs", principal)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
        .data
    }


def _embedding_provider(request: Request) -> EmbeddingProvider:
    return (
        getattr(request.app.state, "media_embedding_provider", None)
        or EmbeddingProvider.from_env()
    )


def _translation_provider(request: Request) -> TranslationProvider:
    return (
        getattr(request.app.state, "media_translation_provider", None)
        or TranslationProvider.from_env()
    )


def _utterances(db, principal: Principal, asset_id: UUID) -> list[dict]:
    return (
        _owned(db, "media_utterances", principal)
        .eq("asset_id", str(asset_id))
        .order("start_ms")
        .execute()
        .data
    )


def _attach_speakers(
    db, principal: Principal, utterances: list[dict]
) -> list[dict]:
    """Resolve ``speaker_id`` to a real speaker name, falling back to the
    diarization label, and store the result on each utterance's ``speaker``."""
    speaker_ids = {u["speaker_id"] for u in utterances if u.get("speaker_id")}
    names: dict[str, str] = {}
    if speaker_ids:
        rows = (
            _owned(db, "media_speakers", principal, "id,name")
            .in_("id", list(speaker_ids))
            .execute()
            .data
        )
        names = {row["id"]: row["name"] for row in rows}
    for utterance in utterances:
        speaker_id = utterance.get("speaker_id")
        resolved = names.get(speaker_id) if speaker_id else None
        utterance["speaker"] = (
            resolved or utterance.get("diarization_label") or utterance.get("speaker")
        )
    return utterances


def _speech(rows: list[dict], include_background: bool) -> list[dict]:
    if include_background:
        return rows
    return [row for row in rows if not (row.get("is_background") or row.get("background"))]


def _source_language(utterances: list[dict]) -> str:
    for utterance in utterances:
        language = utterance.get("language")
        if language:
            return language
    return "en"


def _cues_from_utterances(utterances: list[dict]) -> list[dict]:
    cues = []
    for utterance in utterances:
        cue = {
            "start_ms": utterance["start_ms"],
            "end_ms": utterance["end_ms"],
            "text": utterance["text"],
        }
        speaker = utterance.get("speaker") or utterance.get("diarization_label")
        if speaker:
            cue["speaker"] = speaker
        cues.append(cue)
    return cues


def _caption_track(
    db,
    principal: Principal,
    *,
    asset_id: UUID | None,
    edit_id: UUID | None,
    language: str,
    format: str,
    include_background: bool,
) -> dict | None:
    query = (
        _owned(db, "media_caption_tracks", principal)
        .eq("language", language)
        .eq("format", format)
    )
    if asset_id is not None:
        query = query.eq("asset_id", str(asset_id))
    if edit_id is not None:
        query = query.eq("edit_id", str(edit_id))
    for row in query.execute().data:
        if bool(row.get("include_background")) is include_background:
            return row
    return None


def _translated_cues(
    request: Request, provider: TranslationProvider, cues: list[dict], language: str
) -> list[dict]:
    try:
        return provider.translate_cues(cues, language)
    except ProviderNotConfiguredError:
        raise HTTPException(503, "Translation provider is not configured") from None


def _attach_moment_proxy_urls(
    request: Request, principal: Principal, db, results: list[dict]
) -> list[dict]:
    if not results:
        return results
    asset_ids = list({row["asset_id"] for row in results if row.get("asset_id")})
    by_asset: dict[str, str] = {}
    if asset_ids:
        derivatives = (
            _owned(db, "media_derivatives", principal, "asset_id,status,storage_key")
            .in_("asset_id", asset_ids)
            .eq("kind", "proxy")
            .eq("status", "ready")
            .execute()
            .data
        )
        by_asset = {row["asset_id"]: row["storage_key"] for row in derivatives}
    sign = principal.permits("media:presign")
    store = None
    for row in results:
        asset_id = row.get("asset_id")
        key = by_asset.get(asset_id) if asset_id else None
        url = None
        if sign and key:
            if store is None:
                store = _store(request)
            url = store.presign_get(key, expires_in=GET_TTL)
        row["proxy_url"] = url
    return results


@router.get("/search")
def search_media(
    request: Request,
    principal: CatalogReader,
    db: CatalogDB,
    q: Annotated[str, Query(min_length=1, max_length=500)],
    source_kind: Literal["transcript", "visual", "annotation"] | None = None,
    asset_id: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
):
    provider = _embedding_provider(request)
    vector = provider.embed(q) if provider is not None else None
    results = (
        db.rpc(
            "search_media_moments",
            {
                "p_owner_id": str(principal.owner_id),
                "p_query_text": q,
                "p_query_embedding": vector,
                "p_source_kind": source_kind,
                "p_asset_id": str(asset_id) if asset_id else None,
                "p_limit": limit,
            },
        )
        .execute()
        .data
    )
    return {
        "query": q,
        "mode": "hybrid" if vector is not None else "keyword",
        "results": _attach_moment_proxy_urls(request, principal, db, results),
    }


@router.get("/assets/{asset_id}/transcript")
def get_asset_transcript(
    asset_id: UUID,
    principal: CatalogReader,
    db: CatalogDB,
    include_background: bool = False,
):
    _asset(db, principal, asset_id)
    utterances = _attach_speakers(db, principal, _utterances(db, principal, asset_id))
    utterances = _speech(utterances, include_background)
    return {"asset_id": str(asset_id), "utterances": utterances}


@router.get("/assets/{asset_id}/captions")
def get_asset_captions(
    request: Request,
    asset_id: UUID,
    principal: CatalogReader,
    db: CatalogDB,
    language: str | None = None,
    format: Literal["vtt", "srt"] = "vtt",
    include_background: bool = False,
):
    _asset(db, principal, asset_id)
    utterances = _attach_speakers(db, principal, _utterances(db, principal, asset_id))
    utterances = _speech(utterances, include_background)
    source_language = _source_language(utterances)
    resolved_language = language or source_language

    cached = _caption_track(
        db,
        principal,
        asset_id=asset_id,
        edit_id=None,
        language=resolved_language,
        format=format,
        include_background=include_background,
    )
    if cached is not None:
        return {
            "asset_id": str(asset_id),
            "language": resolved_language,
            "format": format,
            "content": cached["content"],
        }

    cues = _cues_from_utterances(utterances)
    if resolved_language != source_language:
        cues = _translated_cues(request, _translation_provider(request), cues, resolved_language)
    content = format_vtt(cues) if format == "vtt" else format_srt(cues)
    db.table("media_caption_tracks").insert(
        {
            "owner_id": str(principal.owner_id),
            "asset_id": str(asset_id),
            "edit_id": None,
            "language": resolved_language,
            "format": format,
            "include_background": include_background,
            "content": content,
        }
    ).execute()
    return {
        "asset_id": str(asset_id),
        "language": resolved_language,
        "format": format,
        "content": content,
    }


@router.get("/speakers")
def list_speakers(principal: CatalogReader, db: CatalogDB):
    return {
        "speakers": _owned(
            db, "media_speakers", principal, "id,name,is_recurring,created_at"
        )
        .order("name")
        .execute()
        .data
    }


@router.post("/speakers", status_code=201)
def create_speaker(data: SpeakerCreate, principal: AnnotationWriter, db: CatalogDB):
    return (
        db.table("media_speakers")
        .insert({"owner_id": str(principal.owner_id), **data.model_dump()})
        .execute()
        .data[0]
    )


@router.patch("/speakers/{speaker_id}")
def update_speaker(
    speaker_id: UUID, data: SpeakerUpdate, principal: AnnotationWriter, db: CatalogDB
):
    changes = data.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one speaker field is required")
    rows = (
        db.table("media_speakers")
        .update(changes)
        .eq("owner_id", str(principal.owner_id))
        .eq("id", str(speaker_id))
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "Speaker not found")
    return rows[0]


@router.delete("/speakers/{speaker_id}", status_code=204)
def delete_speaker(speaker_id: UUID, principal: AnnotationWriter, db: CatalogDB):
    rows = (
        db.table("media_speakers")
        .delete()
        .eq("owner_id", str(principal.owner_id))
        .eq("id", str(speaker_id))
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "Speaker not found")


@router.patch("/utterances/{utterance_id}")
def update_utterance(
    utterance_id: UUID, data: UtteranceUpdate, principal: AnnotationWriter, db: CatalogDB
):
    changes = data.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one utterance field is required")
    speaker_id = changes.get("speaker_id")
    if speaker_id is not None:
        speaker = _find(
            _owned(db, "media_speakers", principal).eq("id", str(speaker_id))
        )
        if speaker is None:
            raise HTTPException(404, "Speaker not found")
        changes["speaker_id"] = str(speaker_id)
    rows = (
        db.table("media_utterances")
        .update(changes)
        .eq("owner_id", str(principal.owner_id))
        .eq("id", str(utterance_id))
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "Utterance not found")
    utterance = rows[0]
    db.table("media_caption_tracks").delete().eq(
        "owner_id", str(principal.owner_id)
    ).eq("asset_id", str(utterance["asset_id"])).execute()
    return utterance


@router.post("/edits", status_code=201)
def create_edit(data: EditCreate, principal: EditWriter, db: CatalogDB):
    for clip in data.clips:
        _asset(db, principal, clip.asset_id)
    instructions = {
        "clips": [
            {
                "asset_id": str(clip.asset_id),
                "start_ms": clip.start_ms,
                "end_ms": clip.end_ms,
            }
            for clip in data.clips
        ],
        "captions": data.captions.model_dump(),
        "quality": data.quality,
    }
    edit = (
        db.table("media_edits")
        .insert(
            {
                "owner_id": str(principal.owner_id),
                "title": data.title,
                "status": "queued",
                "instructions": instructions,
            }
        )
        .execute()
        .data[0]
    )
    db.table("media_jobs").insert(
        {
            "owner_id": str(principal.owner_id),
            "edit_id": edit["id"],
            "job_type": "render_edit",
            "payload": {"quality": data.quality},
        }
    ).execute()
    return edit


@router.get("/edits")
def list_edits(
    principal: CatalogReader,
    db: CatalogDB,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
):
    rows = (
        _owned(db, "media_edits", principal)
        .order("created_at", desc=True)
        .order("id", desc=True)
        .range(offset, offset + limit)
        .execute()
        .data
    )
    return {
        "edits": rows[:limit],
        "next_offset": offset + limit if len(rows) > limit else None,
    }


@router.get("/edits/{edit_id}")
def get_edit(
    request: Request, edit_id: UUID, principal: CatalogReader, db: CatalogDB
):
    edit = _find(_owned(db, "media_edits", principal).eq("id", str(edit_id)))
    if edit is None:
        raise HTTPException(404, "Media edit not found")
    output_url = None
    if edit.get("status") == "ready" and principal.permits("media:presign"):
        key = edit.get("output_storage_key")
        if key:
            output_url = _store(request).presign_get(key, expires_in=GET_TTL)
    return {**edit, "output_url": output_url}


@router.get("/edits/{edit_id}/url")
def get_edit_url(
    request: Request,
    edit_id: UUID,
    principal: UrlSigner,
    db: CatalogDB,
    download: Annotated[int, Query(ge=0, le=1)] = 0,
):
    edit = _find(_owned(db, "media_edits", principal).eq("id", str(edit_id)))
    key = edit.get("output_storage_key") if edit else None
    if edit is None or edit.get("status") != "ready" or not key:
        raise HTTPException(404, "Media edit is not ready")
    quality = ((edit.get("instructions") or {}).get("quality")) or "proxy"
    filename = "render_720p.mp4" if quality == "proxy" else "render_original.mp4"
    url = _store(request).presign_get(
        key, expires_in=GET_TTL, filename=filename if download else None
    )
    return {"url": url, "expires_in": GET_TTL}


@router.get("/edits/{edit_id}/captions")
def get_edit_captions(
    request: Request,
    edit_id: UUID,
    principal: CatalogReader,
    db: CatalogDB,
    language: str | None = None,
    format: Literal["vtt", "srt"] = "vtt",
    include_background: bool = False,
):
    edit = _find(_owned(db, "media_edits", principal).eq("id", str(edit_id)))
    if edit is None:
        raise HTTPException(404, "Media edit not found")

    clips = (edit.get("instructions") or {}).get("clips", [])
    utterances_by_asset: dict[str, list[dict]] = {}
    all_utterances: list[dict] = []
    for clip in clips:
        asset_id = clip["asset_id"]
        utterances = _utterances(db, principal, UUID(asset_id))
        utterances_by_asset[asset_id] = utterances
        all_utterances.extend(utterances)
    _attach_speakers(db, principal, all_utterances)
    source_language = _source_language(all_utterances)
    resolved_language = language or source_language

    cached = _caption_track(
        db,
        principal,
        asset_id=None,
        edit_id=edit_id,
        language=resolved_language,
        format=format,
        include_background=include_background,
    )
    if cached is not None:
        return {
            "edit_id": str(edit_id),
            "language": resolved_language,
            "format": format,
            "content": cached["content"],
        }

    cues = rebase_utterances_for_clips(
        clips, utterances_by_asset, exclude_background=(not include_background)
    )
    if resolved_language != source_language:
        cues = _translated_cues(request, _translation_provider(request), cues, resolved_language)
    content = format_vtt(cues) if format == "vtt" else format_srt(cues)
    db.table("media_caption_tracks").insert(
        {
            "owner_id": str(principal.owner_id),
            "asset_id": None,
            "edit_id": str(edit_id),
            "language": resolved_language,
            "format": format,
            "include_background": include_background,
            "content": content,
        }
    ).execute()
    return {
        "edit_id": str(edit_id),
        "language": resolved_language,
        "format": format,
        "content": content,
    }
