"""PostgreSQL-backed persistence for the Connections game."""

from __future__ import annotations

import secrets
import string
from typing import Optional

from psycopg import Connection, errors as pg_errors
from psycopg.types.json import Jsonb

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


def _row_to_game(row: dict) -> ConnectionsGame:
    creator_id = row.get("creator_id")
    return ConnectionsGame(
        id=str(row["id"]),
        code=row["code"],
        creator_id=str(creator_id) if creator_id is not None else None,
        title=row.get("title"),
        categories=[Category.model_validate(c) for c in row["categories"]],
        visibility=row["visibility"],
        created_at=row["created_at"],
    )


def _row_to_summary(row: dict, played_codes: set[str]) -> ConnectionsGameSummary:
    return ConnectionsGameSummary(
        id=str(row["id"]),
        code=row["code"],
        title=row.get("title"),
        visibility=row["visibility"],
        created_at=row["created_at"],
        played=row["code"] in played_codes,
    )


def _row_to_play(row: dict) -> ConnectionsPlay:
    game_id = row.get("game_id")
    return ConnectionsPlay.model_validate(
        {
            **row,
            "game_id": str(game_id) if game_id is not None else None,
        }
    )


def create_game(conn: Connection, user_id: str, payload: ConnectionsGameCreate) -> ConnectionsGame:
    categories = [c.model_dump() for c in payload.categories]
    last_error: Optional[Exception] = None
    for _ in range(CODE_GENERATION_ATTEMPTS):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        try:
            row = conn.execute(
                f"""
                INSERT INTO {GAMES_TABLE} (code, creator_id, title, categories, visibility)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING {GAMES_COLUMNS}
                """,
                (code, user_id, payload.title, Jsonb(categories), payload.visibility),
            ).fetchone()
            if row is not None:
                return _row_to_game(row)
        except pg_errors.UniqueViolation as error:
            last_error = error
            continue

    raise RuntimeError("Failed to generate a unique Connections game code.") from last_error


def update_game(
    conn: Connection,
    user_id: str,
    game_id: str,
    payload: ConnectionsGameCreate,
) -> Optional[ConnectionsGame]:
    categories = [c.model_dump() for c in payload.categories]
    row = conn.execute(
        f"""
        UPDATE {GAMES_TABLE}
        SET title = %s, categories = %s, visibility = %s, updated_at = now()
        WHERE id = %s AND creator_id = %s
        RETURNING {GAMES_COLUMNS}
        """,
        (payload.title, Jsonb(categories), payload.visibility, game_id, user_id),
    ).fetchone()
    if row is None:
        return None
    return _row_to_game(row)


def get_game_by_code(conn: Connection, code: str) -> Optional[ConnectionsGame]:
    row = conn.execute(
        f"""
        SELECT {GAMES_COLUMNS}
        FROM {GAMES_TABLE}
        WHERE code = %s AND deleted_at IS NULL
        LIMIT 1
        """,
        (code.upper(),),
    ).fetchone()
    if row is None:
        return None
    return _row_to_game(row)


def list_public_games(
    conn: Connection,
    played_codes: set[str],
    limit: int,
) -> list[ConnectionsGameSummary]:
    rows = conn.execute(
        f"""
        SELECT {GAMES_COLUMNS}
        FROM {GAMES_TABLE}
        WHERE visibility = 'public' AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT %s
        """,
        (limit,),
    ).fetchall()
    return [_row_to_summary(row, played_codes) for row in rows]


def list_my_games(conn: Connection, user_id: str) -> list[ConnectionsGameSummary]:
    rows = conn.execute(
        f"""
        SELECT {GAMES_COLUMNS}
        FROM {GAMES_TABLE}
        WHERE creator_id = %s AND deleted_at IS NULL
        ORDER BY created_at DESC
        """,
        (user_id,),
    ).fetchall()
    return [_row_to_summary(row, set()) for row in rows]


def soft_delete_game(conn: Connection, user_id: str, game_id: str) -> bool:
    row = conn.execute(
        f"""
        UPDATE {GAMES_TABLE}
        SET deleted_at = now(), updated_at = now()
        WHERE id = %s AND creator_id = %s
        RETURNING id
        """,
        (game_id, user_id),
    ).fetchone()
    return row is not None


def load_stats(conn: Connection, user_id: str) -> ConnectionsStats:
    row = conn.execute(
        f"SELECT {STATS_COLUMNS} FROM {STATS_TABLE} WHERE user_id = %s LIMIT 1",
        (user_id,),
    ).fetchone()
    if row is None:
        return ConnectionsStats()
    return ConnectionsStats.model_validate(row)


def upsert_stats(conn: Connection, user_id: str, stats: ConnectionsStats) -> ConnectionsStats:
    data = stats.model_dump(mode="json")
    row = conn.execute(
        f"""
        INSERT INTO {STATS_TABLE} (
            user_id, played, wins, current_streak, max_streak, mistake_distribution
        )
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (user_id) DO UPDATE SET
            played = EXCLUDED.played,
            wins = EXCLUDED.wins,
            current_streak = EXCLUDED.current_streak,
            max_streak = EXCLUDED.max_streak,
            mistake_distribution = EXCLUDED.mistake_distribution,
            updated_at = now()
        RETURNING {STATS_COLUMNS}
        """,
        (
            user_id,
            data["played"],
            data["wins"],
            data["current_streak"],
            data["max_streak"],
            Jsonb(data["mistake_distribution"]),
        ),
    ).fetchone()
    if row is None:
        raise RuntimeError("Failed to save Connections stats.")
    return ConnectionsStats.model_validate(row)


def list_plays(conn: Connection, user_id: str, limit: int) -> list[ConnectionsPlay]:
    rows = conn.execute(
        f"""
        SELECT {PLAYS_COLUMNS}
        FROM {PLAYS_TABLE}
        WHERE user_id = %s
        ORDER BY played_at DESC
        LIMIT %s
        """,
        (user_id, limit),
    ).fetchall()
    return [_row_to_play(row) for row in rows]


def list_played_codes(conn: Connection, user_id: str) -> set[str]:
    rows = conn.execute(
        f"SELECT code FROM {PLAYS_TABLE} WHERE user_id = %s",
        (user_id,),
    ).fetchall()
    return {row["code"] for row in rows}


def upsert_play(conn: Connection, user_id: str, play: ConnectionsPlayCreate) -> ConnectionsPlay:
    data = play.model_dump(mode="json")
    row = conn.execute(
        f"""
        INSERT INTO {PLAYS_TABLE} (
            user_id, game_id, code, title, won, mistakes, played_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (user_id, code) DO UPDATE SET
            game_id = EXCLUDED.game_id,
            title = EXCLUDED.title,
            won = EXCLUDED.won,
            mistakes = EXCLUDED.mistakes,
            played_at = EXCLUDED.played_at
        RETURNING {PLAYS_COLUMNS}
        """,
        (
            user_id,
            data["game_id"],
            data["code"],
            data["title"],
            data["won"],
            data["mistakes"],
            data["played_at"],
        ),
    ).fetchone()
    if row is None:
        raise RuntimeError("Failed to save Connections play.")
    return _row_to_play(row)
