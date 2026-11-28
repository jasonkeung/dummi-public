"""Supabase-backed persistence for the Connections game."""

from __future__ import annotations

import os
import secrets
import string
from typing import Optional

from postgrest.exceptions import APIError
from supabase import Client, create_client

try:
    from supabase import ClientOptions
except ImportError:
    from supabase.lib.client_options import ClientOptions

from connections.schemas import (
    Category,
    ConnectionsGame,
    ConnectionsGameCreate,
    ConnectionsGameSummary,
    ConnectionsPlay,
    ConnectionsPlayCreate,
    ConnectionsStats,
)

GAMES_TABLE = "connections_games"
GAMES_COLUMNS = "id, code, creator_id, title, categories, visibility, created_at"

STATS_TABLE = "connections_player_stats"
STATS_COLUMNS = "played, wins, current_streak, max_streak, mistake_distribution"

PLAYS_TABLE = "connections_player_plays"
PLAYS_COLUMNS = "game_id, code, title, won, mistakes, played_at"

CODE_ALPHABET = string.ascii_uppercase
CODE_LENGTH = 4
CODE_GENERATION_ATTEMPTS = 12

_UNIQUE_VIOLATION = "23505"


def get_scoped_supabase_client(access_token: str) -> Client:
    """Client that carries the user's own JWT, so RLS scopes reads/writes to them."""
    supabase_url = os.getenv("SUPABASE_URL")
    supabase_key = os.getenv("SUPABASE_ANON_KEY") or os.getenv("SUPABASE_SERVICE_KEY")
    if not supabase_url or not supabase_key:
        raise RuntimeError("Missing SUPABASE_URL and SUPABASE_ANON_KEY/SUPABASE_SERVICE_KEY.")
    return create_client(
        supabase_url,
        supabase_key,
        options=ClientOptions(headers={"Authorization": f"Bearer {access_token}"}),
    )


def get_anon_supabase_client() -> Client:
    """Unauthenticated client for reads that don't require a signed-in user."""
    supabase_url = os.getenv("SUPABASE_URL")
    supabase_key = os.getenv("SUPABASE_ANON_KEY") or os.getenv("SUPABASE_SERVICE_KEY")
    if not supabase_url or not supabase_key:
        raise RuntimeError("Missing SUPABASE_URL and SUPABASE_ANON_KEY/SUPABASE_SERVICE_KEY.")
    return create_client(supabase_url, supabase_key)


def _row_to_game(row: dict) -> ConnectionsGame:
    return ConnectionsGame(
        id=row["id"],
        code=row["code"],
        creator_id=row.get("creator_id"),
        title=row.get("title"),
        categories=[Category.model_validate(c) for c in row["categories"]],
        visibility=row["visibility"],
        created_at=row["created_at"],
    )


def _row_to_summary(row: dict, played_codes: set[str]) -> ConnectionsGameSummary:
    return ConnectionsGameSummary(
        id=row["id"],
        code=row["code"],
        title=row.get("title"),
        visibility=row["visibility"],
        created_at=row["created_at"],
        played=row["code"] in played_codes,
    )


def create_game(supabase: Client, user_id: str, payload: ConnectionsGameCreate) -> ConnectionsGame:
    row = {
        "creator_id": user_id,
        "title": payload.title,
        "categories": [c.model_dump() for c in payload.categories],
        "visibility": payload.visibility,
    }

    last_error: Optional[Exception] = None
    for _ in range(CODE_GENERATION_ATTEMPTS):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        try:
            response = (
                supabase.table(GAMES_TABLE)
                .insert({**row, "code": code})
                .execute()
            )
            if response.data:
                return _row_to_game(response.data[0])
        except APIError as error:
            last_error = error
            if getattr(error, "code", None) == _UNIQUE_VIOLATION:
                continue
            raise

    raise RuntimeError("Failed to generate a unique Connections game code.") from last_error


def update_game(supabase: Client, user_id: str, game_id: str, payload: ConnectionsGameCreate) -> Optional[ConnectionsGame]:
    row = {
        "title": payload.title,
        "categories": [c.model_dump() for c in payload.categories],
        "visibility": payload.visibility,
    }
    response = (
        supabase.table(GAMES_TABLE)
        .update(row)
        .eq("id", game_id)
        .eq("creator_id", user_id)
        .execute()
    )
    if not response.data:
        return None
    return _row_to_game(response.data[0])


def get_game_by_code(supabase: Client, code: str) -> Optional[ConnectionsGame]:
    rows = (
        supabase.table(GAMES_TABLE)
        .select(GAMES_COLUMNS)
        .eq("code", code.upper())
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    return _row_to_game(rows[0])


def list_public_games(supabase: Client, played_codes: set[str], limit: int) -> list[ConnectionsGameSummary]:
    rows = (
        supabase.table(GAMES_TABLE)
        .select(GAMES_COLUMNS)
        .eq("visibility", "public")
        .is_("deleted_at", "null")
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return [_row_to_summary(row, played_codes) for row in rows]


def list_my_games(supabase: Client, user_id: str) -> list[ConnectionsGameSummary]:
    rows = (
        supabase.table(GAMES_TABLE)
        .select(GAMES_COLUMNS)
        .eq("creator_id", user_id)
        .is_("deleted_at", "null")
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    return [_row_to_summary(row, set()) for row in rows]


def soft_delete_game(supabase: Client, user_id: str, game_id: str) -> bool:
    response = (
        supabase.table(GAMES_TABLE)
        .update({"deleted_at": "now()"})
        .eq("id", game_id)
        .eq("creator_id", user_id)
        .execute()
    )
    return bool(response.data)


def load_stats(supabase: Client, user_id: str) -> ConnectionsStats:
    rows = (
        supabase.table(STATS_TABLE)
        .select(STATS_COLUMNS)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return ConnectionsStats()
    return ConnectionsStats.model_validate(rows[0])


def upsert_stats(supabase: Client, user_id: str, stats: ConnectionsStats) -> ConnectionsStats:
    row = {"user_id": user_id, **stats.model_dump(mode="json")}
    response = supabase.table(STATS_TABLE).upsert(row, on_conflict="user_id").execute()
    if not response.data:
        raise RuntimeError("Failed to save Connections stats.")
    return ConnectionsStats.model_validate(response.data[0])


def list_plays(supabase: Client, user_id: str, limit: int) -> list[ConnectionsPlay]:
    rows = (
        supabase.table(PLAYS_TABLE)
        .select(PLAYS_COLUMNS)
        .eq("user_id", user_id)
        .order("played_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return [ConnectionsPlay.model_validate(row) for row in rows]


def list_played_codes(supabase: Client, user_id: str) -> set[str]:
    rows = (
        supabase.table(PLAYS_TABLE)
        .select("code")
        .eq("user_id", user_id)
        .execute()
        .data
        or []
    )
    return {row["code"] for row in rows}


def upsert_play(supabase: Client, user_id: str, play: ConnectionsPlayCreate) -> ConnectionsPlay:
    row = {"user_id": user_id, **play.model_dump(mode="json")}
    response = (
        supabase.table(PLAYS_TABLE)
        .upsert(row, on_conflict="user_id,code")
        .execute()
    )
    if not response.data:
        raise RuntimeError("Failed to save Connections play.")
    return ConnectionsPlay.model_validate(response.data[0])
