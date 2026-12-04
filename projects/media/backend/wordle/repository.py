"""PostgreSQL-backed persistence for Wordle player stats."""

from __future__ import annotations

from psycopg import Connection
from psycopg.types.json import Jsonb

from wordle.schemas import WordleGame, WordleStats

STATS_TABLE = "wordle_player_stats"
STATS_COLUMNS = "played, wins, current_streak, max_streak, distribution, last_recorded_game_id"

GAMES_TABLE = "wordle_player_games"
GAMES_COLUMNS = "game_id, answer, guesses, evaluations, won, guess_count, played_at"


def load_stats(conn: Connection, user_id: str) -> WordleStats:
    row = conn.execute(
        f"SELECT {STATS_COLUMNS} FROM {STATS_TABLE} WHERE user_id = %s LIMIT 1",
        (user_id,),
    ).fetchone()
    if row is None:
        return WordleStats()
    return WordleStats.model_validate(row)


def upsert_stats(conn: Connection, user_id: str, stats: WordleStats) -> WordleStats:
    data = stats.model_dump(mode="json")
    row = conn.execute(
        f"""
        INSERT INTO {STATS_TABLE} (
            user_id, played, wins, current_streak, max_streak, distribution, last_recorded_game_id
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (user_id) DO UPDATE SET
            played = EXCLUDED.played,
            wins = EXCLUDED.wins,
            current_streak = EXCLUDED.current_streak,
            max_streak = EXCLUDED.max_streak,
            distribution = EXCLUDED.distribution,
            last_recorded_game_id = EXCLUDED.last_recorded_game_id,
            updated_at = now()
        RETURNING {STATS_COLUMNS}
        """,
        (
            user_id,
            data["played"],
            data["wins"],
            data["current_streak"],
            data["max_streak"],
            Jsonb(data["distribution"]),
            data["last_recorded_game_id"],
        ),
    ).fetchone()
    if row is None:
        raise RuntimeError("Failed to save Wordle stats.")
    return WordleStats.model_validate(row)


def list_games(conn: Connection, user_id: str, limit: int) -> list[WordleGame]:
    rows = conn.execute(
        f"""
        SELECT {GAMES_COLUMNS}
        FROM {GAMES_TABLE}
        WHERE user_id = %s
        ORDER BY played_at DESC
        LIMIT %s
        """,
        (user_id, limit),
    ).fetchall()
    return [WordleGame.model_validate(row) for row in rows]


def upsert_game(conn: Connection, user_id: str, game: WordleGame) -> WordleGame:
    data = game.model_dump(mode="json")
    row = conn.execute(
        f"""
        INSERT INTO {GAMES_TABLE} (
            user_id, game_id, answer, guesses, evaluations, won, guess_count, played_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (user_id, game_id) DO UPDATE SET
            answer = EXCLUDED.answer,
            guesses = EXCLUDED.guesses,
            evaluations = EXCLUDED.evaluations,
            won = EXCLUDED.won,
            guess_count = EXCLUDED.guess_count,
            played_at = EXCLUDED.played_at
        RETURNING {GAMES_COLUMNS}
        """,
        (
            user_id,
            data["game_id"],
            data["answer"],
            Jsonb(data["guesses"]),
            Jsonb(data["evaluations"]),
            data["won"],
            data["guess_count"],
            data["played_at"],
        ),
    ).fetchone()
    if row is None:
        raise RuntimeError("Failed to save Wordle game.")
    return WordleGame.model_validate(row)
