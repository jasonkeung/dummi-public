"""PostgreSQL-backed persistence for Word Hunt player stats."""

from __future__ import annotations

from psycopg import Connection
from psycopg.types.json import Jsonb

from wordhunt.schemas import WordHuntGame, WordHuntStats

STATS_TABLE = "wordhunt_player_stats"
STATS_COLUMNS = "games_played, best_score, best_word, best_word_score"

GAMES_TABLE = "wordhunt_player_games"
GAMES_COLUMNS = "game_id, letters, grid_size, score, found_words, played_at"


def load_stats(conn: Connection, user_id: str) -> WordHuntStats:
    row = conn.execute(
        f"SELECT {STATS_COLUMNS} FROM {STATS_TABLE} WHERE user_id = %s LIMIT 1",
        (user_id,),
    ).fetchone()
    if row is None:
        return WordHuntStats()
    return WordHuntStats.model_validate(row)


def upsert_stats(conn: Connection, user_id: str, stats: WordHuntStats) -> WordHuntStats:
    data = stats.model_dump(mode="json")
    row = conn.execute(
        f"""
        INSERT INTO {STATS_TABLE} (
            user_id, games_played, best_score, best_word, best_word_score
        )
        VALUES (%s, %s, %s, %s, %s)
        ON CONFLICT (user_id) DO UPDATE SET
            games_played = EXCLUDED.games_played,
            best_score = EXCLUDED.best_score,
            best_word = EXCLUDED.best_word,
            best_word_score = EXCLUDED.best_word_score,
            updated_at = now()
        RETURNING {STATS_COLUMNS}
        """,
        (
            user_id,
            data["games_played"],
            data["best_score"],
            data["best_word"],
            data["best_word_score"],
        ),
    ).fetchone()
    if row is None:
        raise RuntimeError("Failed to save Word Hunt stats.")
    return WordHuntStats.model_validate(row)


def list_games(conn: Connection, user_id: str, limit: int) -> list[WordHuntGame]:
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
    return [WordHuntGame.model_validate(row) for row in rows]


def upsert_game(conn: Connection, user_id: str, game: WordHuntGame) -> WordHuntGame:
    data = game.model_dump(mode="json")
    row = conn.execute(
        f"""
        INSERT INTO {GAMES_TABLE} (
            user_id, game_id, letters, grid_size, score, found_words, played_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (user_id, game_id) DO UPDATE SET
            letters = EXCLUDED.letters,
            grid_size = EXCLUDED.grid_size,
            score = EXCLUDED.score,
            found_words = EXCLUDED.found_words,
            played_at = EXCLUDED.played_at
        RETURNING {GAMES_COLUMNS}
        """,
        (
            user_id,
            data["game_id"],
            Jsonb(data["letters"]),
            data["grid_size"],
            data["score"],
            Jsonb(data["found_words"]),
            data["played_at"],
        ),
    ).fetchone()
    if row is None:
        raise RuntimeError("Failed to save Word Hunt game.")
    return WordHuntGame.model_validate(row)
