"""Connections API routes: create/browse/play games and sync stats."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from connections.repository import (
    create_game,
    get_game_by_code,
    list_my_games,
    list_played_codes,
    list_plays,
    list_public_games,
    load_stats,
    soft_delete_game,
    update_game,
    upsert_play,
    upsert_stats,
)
from connections.schemas import (
    ConnectionsGame,
    ConnectionsGameCreate,
    ConnectionsGameSummary,
    ConnectionsPlay,
    ConnectionsPlayCreate,
    ConnectionsStats,
)
from db import DB
from supabase_auth import AuthVerificationError, verify_supabase_token

_security = HTTPBearer()
_optional_security = HTTPBearer(auto_error=False)


def require_authenticated_user(
    credentials: HTTPAuthorizationCredentials = Depends(_security),
) -> str:
    try:
        return str(verify_supabase_token(credentials.credentials))
    except AuthVerificationError:
        raise HTTPException(status_code=401, detail="Invalid authentication token") from None


def optional_authenticated_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_optional_security),
) -> str | None:
    if credentials is None:
        return None
    try:
        return str(verify_supabase_token(credentials.credentials))
    except AuthVerificationError:
        return None


router = APIRouter()


@router.post("/games", response_model=ConnectionsGame)
def post_game(
    payload: ConnectionsGameCreate,
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> ConnectionsGame:
    return create_game(conn, user_id, payload)


@router.get("/games", response_model=list[ConnectionsGameSummary])
def get_public_games(
    conn: DB,
    limit: int = Query(default=60, ge=1, le=200),
    user_id: str | None = Depends(optional_authenticated_user),
) -> list[ConnectionsGameSummary]:
    if user_id is None:
        return list_public_games(conn, played_codes=set(), limit=limit)
    played_codes = list_played_codes(conn, user_id)
    return list_public_games(conn, played_codes=played_codes, limit=limit)


@router.get("/games/mine", response_model=list[ConnectionsGameSummary])
def get_my_games(
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> list[ConnectionsGameSummary]:
    return list_my_games(conn, user_id)


@router.get("/games/{code}", response_model=ConnectionsGame)
def get_game(
    code: str,
    conn: DB,
) -> ConnectionsGame:
    game = get_game_by_code(conn, code)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found")
    return game


@router.put("/games/{game_id}", response_model=ConnectionsGame)
def put_game(
    game_id: str,
    payload: ConnectionsGameCreate,
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> ConnectionsGame:
    game = update_game(conn, user_id, game_id, payload)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found")
    return game


@router.delete("/games/{game_id}")
def delete_game(
    game_id: str,
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> dict:
    deleted = soft_delete_game(conn, user_id, game_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Game not found")
    return {"deleted": True}


@router.get("/stats", response_model=ConnectionsStats)
def get_stats(
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> ConnectionsStats:
    return load_stats(conn, user_id)


@router.put("/stats", response_model=ConnectionsStats)
def put_stats(
    payload: ConnectionsStats,
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> ConnectionsStats:
    return upsert_stats(conn, user_id, payload)


@router.get("/plays", response_model=list[ConnectionsPlay])
def get_plays(
    conn: DB,
    limit: int = Query(default=100, ge=1, le=500),
    user_id: str = Depends(require_authenticated_user),
) -> list[ConnectionsPlay]:
    return list_plays(conn, user_id, limit)


@router.post("/plays", response_model=ConnectionsPlay)
def post_play(
    payload: ConnectionsPlayCreate,
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> ConnectionsPlay:
    return upsert_play(conn, user_id, payload)
