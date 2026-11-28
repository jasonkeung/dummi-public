"""Connections API routes: create/browse/play games and sync stats."""

from __future__ import annotations

import os

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client

from connections.repository import (
    create_game,
    get_anon_supabase_client,
    get_game_by_code,
    get_scoped_supabase_client,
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

_security = HTTPBearer()
_optional_security = HTTPBearer(auto_error=False)
_verify_supabase_client: Client | None = None


def _get_verify_supabase_client() -> Client:
    global _verify_supabase_client
    if _verify_supabase_client is not None:
        return _verify_supabase_client

    supabase_url = os.getenv("SUPABASE_URL")
    supabase_key = os.getenv("SUPABASE_SERVICE_KEY") or os.getenv("SUPABASE_ANON_KEY")
    if not supabase_url or not supabase_key:
        raise RuntimeError("Missing SUPABASE_URL and SUPABASE_SERVICE_KEY/SUPABASE_ANON_KEY.")

    _verify_supabase_client = create_client(supabase_url, supabase_key)
    return _verify_supabase_client


def require_authenticated_user(
    credentials: HTTPAuthorizationCredentials = Depends(_security),
) -> tuple[str, str]:
    token = credentials.credentials
    try:
        user = _get_verify_supabase_client().auth.get_user(token)
        user_id = user.user.id
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid authentication token")
    return user_id, token


def optional_authenticated_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_optional_security),
) -> tuple[str, str] | None:
    if credentials is None:
        return None
    try:
        user = _get_verify_supabase_client().auth.get_user(credentials.credentials)
        return user.user.id, credentials.credentials
    except Exception:
        return None


router = APIRouter()


@router.post("/games", response_model=ConnectionsGame)
def post_game(
    payload: ConnectionsGameCreate,
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> ConnectionsGame:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return create_game(supabase, user_id, payload)


@router.get("/games", response_model=list[ConnectionsGameSummary])
def get_public_games(
    limit: int = Query(default=60, ge=1, le=200),
    auth: tuple[str, str] | None = Depends(optional_authenticated_user),
) -> list[ConnectionsGameSummary]:
    if auth is None:
        supabase = get_anon_supabase_client()
        return list_public_games(supabase, played_codes=set(), limit=limit)

    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    played_codes = list_played_codes(supabase, user_id)
    return list_public_games(supabase, played_codes=played_codes, limit=limit)


@router.get("/games/mine", response_model=list[ConnectionsGameSummary])
def get_my_games(auth: tuple[str, str] = Depends(require_authenticated_user)) -> list[ConnectionsGameSummary]:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return list_my_games(supabase, user_id)


@router.get("/games/{code}", response_model=ConnectionsGame)
def get_game(
    code: str,
    auth: tuple[str, str] | None = Depends(optional_authenticated_user),
) -> ConnectionsGame:
    supabase = get_scoped_supabase_client(auth[1]) if auth else get_anon_supabase_client()
    game = get_game_by_code(supabase, code)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found")
    return game


@router.put("/games/{game_id}", response_model=ConnectionsGame)
def put_game(
    game_id: str,
    payload: ConnectionsGameCreate,
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> ConnectionsGame:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    game = update_game(supabase, user_id, game_id, payload)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found")
    return game


@router.delete("/games/{game_id}")
def delete_game(game_id: str, auth: tuple[str, str] = Depends(require_authenticated_user)) -> dict:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    deleted = soft_delete_game(supabase, user_id, game_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Game not found")
    return {"deleted": True}


@router.get("/stats", response_model=ConnectionsStats)
def get_stats(auth: tuple[str, str] = Depends(require_authenticated_user)) -> ConnectionsStats:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return load_stats(supabase, user_id)


@router.put("/stats", response_model=ConnectionsStats)
def put_stats(
    payload: ConnectionsStats,
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> ConnectionsStats:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return upsert_stats(supabase, user_id, payload)


@router.get("/plays", response_model=list[ConnectionsPlay])
def get_plays(
    limit: int = Query(default=100, ge=1, le=500),
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> list[ConnectionsPlay]:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return list_plays(supabase, user_id, limit)


@router.post("/plays", response_model=ConnectionsPlay)
def post_play(
    payload: ConnectionsPlayCreate,
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> ConnectionsPlay:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return upsert_play(supabase, user_id, payload)
