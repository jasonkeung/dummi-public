"""Word Hunt API routes: fetch/save the logged-in user's player stats and games."""

from __future__ import annotations

import os

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client

from wordhunt.repository import (
    get_scoped_supabase_client,
    list_games,
    load_stats,
    upsert_game,
    upsert_stats,
)
from wordhunt.schemas import WordHuntGame, WordHuntStats

_security = HTTPBearer()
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


router = APIRouter()


@router.get("/stats", response_model=WordHuntStats)
def get_stats(auth: tuple[str, str] = Depends(require_authenticated_user)) -> WordHuntStats:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return load_stats(supabase, user_id)


@router.put("/stats", response_model=WordHuntStats)
def put_stats(
    payload: WordHuntStats,
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> WordHuntStats:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return upsert_stats(supabase, user_id, payload)


@router.get("/games", response_model=list[WordHuntGame])
def get_games(
    limit: int = Query(default=50, ge=1, le=200),
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> list[WordHuntGame]:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return list_games(supabase, user_id, limit)


@router.post("/games", response_model=WordHuntGame)
def post_game(
    payload: WordHuntGame,
    auth: tuple[str, str] = Depends(require_authenticated_user),
) -> WordHuntGame:
    user_id, token = auth
    supabase = get_scoped_supabase_client(token)
    return upsert_game(supabase, user_id, payload)
