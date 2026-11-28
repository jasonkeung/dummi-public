import hashlib
import re
from dataclasses import dataclass
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from gotrue.errors import AuthApiError
from supabase import Client

from .config import configured_owner_id

Scope = Literal[
    "ingest:write", "catalog:read", "annotations:write", "edits:write", "media:presign"
]
TOKEN_PREFIX = "dm_"
_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class Principal:
    owner_id: UUID
    scopes: frozenset[str] | None = None

    def permits(self, scope: Scope) -> bool:
        return self.scopes is None or scope in self.scopes


def get_db(request: Request) -> Client:
    db = request.app.state.media_supabase
    if db is None:
        raise HTTPException(503, "Media storage is not configured")
    return db


CatalogDB = Annotated[Client, Depends(get_db)]
BearerCredentials = Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def unauthorized() -> HTTPException:
    return HTTPException(
        401, "Invalid authentication token", headers={"WWW-Authenticate": "Bearer"}
    )


def authenticate(credentials: BearerCredentials, db: CatalogDB) -> Principal:
    if credentials is None:
        raise unauthorized()
    token = credentials.credentials
    if not token.isascii():
        raise unauthorized()
    if token.startswith(TOKEN_PREFIX):
        if not re.fullmatch(r"dm_[a-zA-Z0-9_-]{43}", token):
            raise unauthorized()
        rows = (
            db.table("media_api_tokens")
            .select("owner_id,scopes")
            .eq("token_hash", token_hash(token))
            .limit(1)
            .execute()
            .data
        )
        if not rows:
            raise unauthorized()
        return Principal(UUID(rows[0]["owner_id"]), frozenset(rows[0]["scopes"]))

    try:
        response = db.auth.get_user(token)
    except AuthApiError:
        raise unauthorized() from None
    if response is None or response.user is None:
        raise unauthorized()
    user = response.user
    owner_id = UUID(user.id)
    if owner_id != configured_owner_id():
        raise HTTPException(403, "Forbidden")
    return Principal(owner_id)


Authenticated = Annotated[Principal, Depends(authenticate)]


def owner_only(principal: Authenticated) -> Principal:
    if principal.scopes is not None:
        raise HTTPException(403, "Owner sign-in required")
    return principal


Owner = Annotated[Principal, Depends(owner_only)]


def require_scope(scope: Scope):
    def dependency(principal: Authenticated) -> Principal:
        if not principal.permits(scope):
            raise HTTPException(403, "Token scope is insufficient")
        return principal

    return dependency
