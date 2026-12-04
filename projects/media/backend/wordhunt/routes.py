"""Word Hunt API routes: fetch/save the logged-in user's player stats and games."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from db import DB
from supabase_auth import AuthVerificationError, verify_supabase_token
from wordhunt.repository import (
    list_games,
    load_stats,
    upsert_game,
    upsert_stats,
)
from wordhunt.schemas import WordHuntGame, WordHuntStats

_security = HTTPBearer()


def require_authenticated_user(
    credentials: HTTPAuthorizationCredentials = Depends(_security),
) -> str:
    try:
        return str(verify_supabase_token(credentials.credentials))
    except AuthVerificationError:
        raise HTTPException(status_code=401, detail="Invalid authentication token") from None


router = APIRouter()


@router.get("/stats", response_model=WordHuntStats)
def get_stats(
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> WordHuntStats:
    return load_stats(conn, user_id)


@router.put("/stats", response_model=WordHuntStats)
def put_stats(
    payload: WordHuntStats,
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> WordHuntStats:
    return upsert_stats(conn, user_id, payload)


@router.get("/games", response_model=list[WordHuntGame])
def get_games(
    conn: DB,
    limit: int = Query(default=50, ge=1, le=200),
    user_id: str = Depends(require_authenticated_user),
) -> list[WordHuntGame]:
    return list_games(conn, user_id, limit)


@router.post("/games", response_model=WordHuntGame)
def post_game(
    payload: WordHuntGame,
    conn: DB,
    user_id: str = Depends(require_authenticated_user),
) -> WordHuntGame:
    return upsert_game(conn, user_id, payload)
