import hashlib
import re
from dataclasses import dataclass
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg import Connection

from db import get_db
from supabase_auth import AuthVerificationError, verify_supabase_token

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


CatalogDB = Annotated[Connection, Depends(get_db)]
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
        row = db.execute(
            "SELECT owner_id, scopes FROM media_api_tokens WHERE token_hash = %s LIMIT 1",
            (token_hash(token),),
        ).fetchone()
        if row is None:
            raise unauthorized()
        owner_id = row["owner_id"]
        if not isinstance(owner_id, UUID):
            owner_id = UUID(str(owner_id))
        return Principal(owner_id, frozenset(row["scopes"]))

    try:
        owner_id = verify_supabase_token(token)
    except AuthVerificationError:
        raise unauthorized() from None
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
