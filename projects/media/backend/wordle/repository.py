"""Supabase-backed persistence for Wordle player stats."""

from __future__ import annotations

import os

from supabase import Client, create_client

try:
    from supabase import ClientOptions
except ImportError:
    from supabase.lib.client_options import ClientOptions

from wordle.schemas import WordleGame, WordleStats

STATS_TABLE = "wordle_player_stats"
STATS_COLUMNS = "played, wins, current_streak, max_streak, distribution, last_recorded_game_id"

GAMES_TABLE = "wordle_player_games"
GAMES_COLUMNS = "game_id, answer, guesses, evaluations, won, guess_count, played_at"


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


def load_stats(supabase: Client, user_id: str) -> WordleStats:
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
        return WordleStats()
    return WordleStats.model_validate(rows[0])


def upsert_stats(supabase: Client, user_id: str, stats: WordleStats) -> WordleStats:
    row = {"user_id": user_id, **stats.model_dump(mode="json")}
    response = supabase.table(STATS_TABLE).upsert(row, on_conflict="user_id").execute()
    if not response.data:
        raise RuntimeError("Failed to save Wordle stats.")
    return WordleStats.model_validate(response.data[0])


def list_games(supabase: Client, user_id: str, limit: int) -> list[WordleGame]:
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
    return [WordleGame.model_validate(row) for row in rows]


def upsert_game(supabase: Client, user_id: str, game: WordleGame) -> WordleGame:
    row = {"user_id": user_id, **game.model_dump(mode="json")}
    response = (
        supabase.table(GAMES_TABLE)
        .upsert(row, on_conflict="user_id,game_id")
        .execute()
    )
    if not response.data:
        raise RuntimeError("Failed to save Wordle game.")
    return WordleGame.model_validate(response.data[0])
