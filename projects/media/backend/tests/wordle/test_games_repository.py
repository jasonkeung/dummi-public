from datetime import datetime, timezone

import pytest

from wordle.repository import list_games, upsert_game
from wordle.schemas import WordleGame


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
                        "answer": params[2],
                        "guesses": params[3].obj,
                        "evaluations": params[4].obj,
                        "won": params[5],
                        "guess_count": params[6],
                        "played_at": params[7],
                    }
                ]
            )
        return _FakeCursor(self._rows)


def _game(**overrides):
    defaults = dict(
        game_id="game-1",
        answer="crane",
        guesses=["crate", "crane"],
        evaluations=[["correct", "correct", "correct", "absent", "correct"], ["correct"] * 5],
        won=True,
        guess_count=2,
        played_at=datetime(2026, 7, 11, tzinfo=timezone.utc),
    )
    defaults.update(overrides)
    return WordleGame(**defaults)


def test_list_games_returns_empty_when_no_rows():
    conn = _FakeConn(rows=[])

    games = list_games(conn, "user-1", limit=50)

    assert games == []


def test_list_games_parses_rows():
    conn = _FakeConn(
        rows=[
            {
                "game_id": "game-1",
                "answer": "crane",
                "guesses": ["crate", "crane"],
                "evaluations": [["correct"] * 5, ["correct"] * 5],
                "won": True,
                "guess_count": 2,
                "played_at": "2026-07-11T00:00:00Z",
            }
        ]
    )

    games = list_games(conn, "user-1", limit=50)

    assert len(games) == 1
    assert games[0].game_id == "game-1"
    assert games[0].answer == "crane"
    assert games[0].won is True


def test_upsert_game_writes_user_scoped_row():
    conn = _FakeConn()
    game = _game()

    result = upsert_game(conn, "user-2", game)

    assert result.game_id == game.game_id
    sql, params = conn.executed[-1]
    assert "ON CONFLICT (user_id, game_id)" in sql
    assert params[0] == "user-2"
    assert params[1] == "game-1"


def test_evaluations_must_be_list_of_lists():
    with pytest.raises(ValueError):
        WordleGame(
            game_id="game-2",
            answer="crane",
            guesses=["crane"],
            evaluations=["correct", "correct", "correct", "correct", "correct"],
            won=True,
            guess_count=1,
            played_at=datetime(2026, 7, 11, tzinfo=timezone.utc),
        )
