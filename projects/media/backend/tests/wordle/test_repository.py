import pytest

from wordle.repository import load_stats, upsert_stats
from wordle.schemas import WordleStats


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
                    "played": params[1],
                    "wins": params[2],
                    "current_streak": params[3],
                    "max_streak": params[4],
                    "distribution": params[5].obj,
                    "last_recorded_game_id": params[6],
                }
            )
        return _FakeCursor(self._row)


def test_load_stats_returns_default_when_no_row_exists():
    conn = _FakeConn(row=None)

    stats = load_stats(conn, "user-1")

    assert stats == WordleStats()


def test_load_stats_parses_existing_row():
    conn = _FakeConn(
        row={
            "played": 10,
            "wins": 7,
            "current_streak": 3,
            "max_streak": 5,
            "distribution": [0, 1, 2, 2, 1, 1],
            "last_recorded_game_id": "game-9",
        }
    )

    stats = load_stats(conn, "user-1")

    assert stats.played == 10
    assert stats.wins == 7
    assert stats.current_streak == 3
    assert stats.max_streak == 5
    assert stats.distribution == [0, 1, 2, 2, 1, 1]
    assert stats.last_recorded_game_id == "game-9"


def test_upsert_stats_writes_user_scoped_row():
    conn = _FakeConn()
    payload = WordleStats(
        played=1, wins=1, current_streak=1, max_streak=1, distribution=[1, 0, 0, 0, 0, 0]
    )

    result = upsert_stats(conn, "user-2", payload)

    assert result == payload
    sql, params = conn.executed[-1]
    assert "ON CONFLICT (user_id)" in sql
    assert params[0] == "user-2"
    assert params[1] == 1


def test_distribution_must_have_six_entries():
    with pytest.raises(ValueError):
        WordleStats(distribution=[1, 2, 3])
