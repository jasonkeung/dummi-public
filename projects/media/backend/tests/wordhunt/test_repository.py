import pytest

from wordhunt.repository import load_stats, upsert_stats
from wordhunt.schemas import WordHuntStats


class _FakeCursor:
    def __init__(self, row):
        self._row = row

    def fetchone(self):
        return self._row


class _FakeConn:
    def __init__(self, row=None):
        self._row = row
        self.executed = []

    def execute(self, sql, params=()):
        self.executed.append((sql, params))
        if "INSERT INTO" in sql:
            return _FakeCursor(
                {
                    "games_played": params[1],
                    "best_score": params[2],
                    "best_word": params[3],
                    "best_word_score": params[4],
                }
            )
        return _FakeCursor(self._row)


def test_load_stats_returns_default_when_no_row_exists():
    conn = _FakeConn(row=None)

    stats = load_stats(conn, "user-1")

    assert stats == WordHuntStats()


def test_load_stats_parses_existing_row():
    conn = _FakeConn(
        row={
            "games_played": 12,
            "best_score": 4200,
            "best_word": "quilters",
            "best_word_score": 2200,
        }
    )

    stats = load_stats(conn, "user-1")

    assert stats.games_played == 12
    assert stats.best_score == 4200
    assert stats.best_word == "quilters"
    assert stats.best_word_score == 2200


def test_upsert_stats_writes_user_scoped_row():
    conn = _FakeConn()
    payload = WordHuntStats(
        games_played=1, best_score=800, best_word="apple", best_word_score=800
    )

    result = upsert_stats(conn, "user-2", payload)

    assert result == payload
    sql, params = conn.executed[-1]
    assert "ON CONFLICT (user_id)" in sql
    assert params[0] == "user-2"
    assert params[1] == 1
    assert params[2] == 800


def test_stats_reject_negative_values():
    with pytest.raises(ValueError):
        WordHuntStats(games_played=-1)
