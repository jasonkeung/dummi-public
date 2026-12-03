from datetime import datetime, timezone

import pytest

from wordhunt.repository import list_games, upsert_game
from wordhunt.schemas import WordHuntGame


class _FakeCursor:
    def __init__(self, rows):
        self._rows = rows

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return self._rows


class _FakeConn:
    def __init__(self, rows=None):
        self._rows = rows or []
        self.executed = []

    def execute(self, sql, params=()):
        self.executed.append((sql, params))
        if "INSERT INTO" in sql:
            return _FakeCursor(
                [
                    {
                        "game_id": params[1],
                        "letters": params[2].obj,
                        "grid_size": params[3],
                        "score": params[4],
                        "found_words": params[5].obj,
                        "played_at": params[6],
                    }
                ]
            )
        return _FakeCursor(self._rows)


def _game(**overrides):
    defaults = dict(
        game_id="game-1",
        letters=list("abletrqinoswertt"),
        grid_size=5,
        score=1400,
        found_words=[{"word": "later", "score": 800}, {"word": "later", "score": 800}],
        played_at=datetime(2026, 7, 11, tzinfo=timezone.utc),
    )
    defaults.update(overrides)
    return WordHuntGame(**defaults)


def test_list_games_returns_empty_when_no_rows():
    conn = _FakeConn(rows=[])

    games = list_games(conn, "user-1", limit=50)

    assert games == []


def test_list_games_parses_rows():
    conn = _FakeConn(
        rows=[
            {
                "game_id": "game-1",
                "letters": list("abletrqinoswertt"),
                "grid_size": 5,
                "score": 1400,
                "found_words": [{"word": "later", "score": 800}, {"word": "rate", "score": 400}],
                "played_at": "2026-07-11T00:00:00Z",
            }
        ]
    )

    games = list_games(conn, "user-1", limit=50)

    assert len(games) == 1
    assert games[0].game_id == "game-1"
    assert games[0].grid_size == 5
    assert games[0].score == 1400
    assert [w.word for w in games[0].found_words] == ["later", "rate"]


def test_upsert_game_writes_user_scoped_row():
    conn = _FakeConn()
    game = _game(game_id="game-2")

    result = upsert_game(conn, "user-2", game)

    assert result.game_id == "game-2"
    sql, params = conn.executed[-1]
    assert "ON CONFLICT (user_id, game_id)" in sql
    assert params[0] == "user-2"
    assert params[1] == "game-2"


def test_grid_size_must_be_at_least_two():
    with pytest.raises(ValueError):
        WordHuntGame(
            game_id="game-3",
            letters=["a"],
            grid_size=1,
            score=0,
            found_words=[],
            played_at=datetime(2026, 7, 11, tzinfo=timezone.utc),
        )
