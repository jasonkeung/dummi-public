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
from .catalog import AssetRegistration, AssetStatus, MediaType, media_format
from .config import configured_blob_store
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
