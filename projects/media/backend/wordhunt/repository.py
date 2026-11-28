"""Supabase-backed persistence for Word Hunt player stats."""

from __future__ import annotations

import os

from supabase import Client, create_client

try:
    from supabase import ClientOptions
except ImportError:
    from supabase.lib.client_options import ClientOptions

from wordhunt.schemas import WordHuntGame, WordHuntStats

STATS_TABLE = "wordhunt_player_stats"
STATS_COLUMNS = "games_played, best_score, best_word, best_word_score"

GAMES_TABLE = "wordhunt_player_games"
GAMES_COLUMNS = "game_id, letters, grid_size, score, found_words, played_at"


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


def load_stats(supabase: Client, user_id: str) -> WordHuntStats:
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
        return WordHuntStats()
    return WordHuntStats.model_validate(rows[0])


def upsert_stats(supabase: Client, user_id: str, stats: WordHuntStats) -> WordHuntStats:
    row = {"user_id": user_id, **stats.model_dump(mode="json")}
    response = supabase.table(STATS_TABLE).upsert(row, on_conflict="user_id").execute()
    if not response.data:
        raise RuntimeError("Failed to save Word Hunt stats.")
    return WordHuntStats.model_validate(response.data[0])


def list_games(supabase: Client, user_id: str, limit: int) -> list[WordHuntGame]:
    rows = (
        supabase.table(GAMES_TABLE)
        .select(GAMES_COLUMNS)
        .eq("user_id", user_id)
        .order("played_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return [WordHuntGame.model_validate(row) for row in rows]


def upsert_game(supabase: Client, user_id: str, game: WordHuntGame) -> WordHuntGame:
    row = {"user_id": user_id, **game.model_dump(mode="json")}
    response = (
        supabase.table(GAMES_TABLE)
        .upsert(row, on_conflict="user_id,game_id")
        .execute()
    )
    if not response.data:
        raise RuntimeError("Failed to save Word Hunt game.")
    return WordHuntGame.model_validate(response.data[0])
