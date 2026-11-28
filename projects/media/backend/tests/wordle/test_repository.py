import pytest

from wordle.repository import load_stats, upsert_stats
from wordle.schemas import WordleStats


class _FakeResponse:
    def __init__(self, data):
        self.data = data


class _FakeQuery:
    def __init__(self, rows):
        self._rows = rows

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def execute(self):
        return _FakeResponse(self._rows)


class _FakeUpsertQuery:
    def __init__(self, table):
        self._table = table

    def upsert(self, row, on_conflict=None):
        self._table.upserted_row = row
        self._table.upserted_on_conflict = on_conflict
        return self

    def execute(self):
        return _FakeResponse([self._table.upserted_row])


class _FakeTable:
    def __init__(self, rows):
        self._rows = rows
        self.upserted_row = None
        self.upserted_on_conflict = None

    def select(self, *args, **kwargs):
        return _FakeQuery(self._rows).select(*args, **kwargs)

    def upsert(self, row, on_conflict=None):
        return _FakeUpsertQuery(self).upsert(row, on_conflict=on_conflict)


class _FakeSupabase:
    def __init__(self, rows=None):
        self._table = _FakeTable(rows or [])

    def table(self, _name):
        return self._table


def test_load_stats_returns_default_when_no_row_exists():
    supabase = _FakeSupabase(rows=[])

    stats = load_stats(supabase, "user-1")

    assert stats == WordleStats()


def test_load_stats_parses_existing_row():
    supabase = _FakeSupabase(
        rows=[
            {
                "played": 10,
                "wins": 7,
                "current_streak": 3,
                "max_streak": 5,
                "distribution": [0, 1, 2, 2, 1, 1],
                "last_recorded_game_id": "game-9",
            }
        ]
    )

    stats = load_stats(supabase, "user-1")

    assert stats.played == 10
    assert stats.wins == 7
    assert stats.current_streak == 3
    assert stats.max_streak == 5
    assert stats.distribution == [0, 1, 2, 2, 1, 1]
    assert stats.last_recorded_game_id == "game-9"


def test_upsert_stats_writes_user_scoped_row():
    supabase = _FakeSupabase()
    payload = WordleStats(played=1, wins=1, current_streak=1, max_streak=1, distribution=[1, 0, 0, 0, 0, 0])

    result = upsert_stats(supabase, "user-2", payload)

    assert result == payload
    assert supabase._table.upserted_row["user_id"] == "user-2"
    assert supabase._table.upserted_row["played"] == 1
    assert supabase._table.upserted_on_conflict == "user_id"


def test_distribution_must_have_six_entries():
    with pytest.raises(ValueError):
        WordleStats(distribution=[1, 2, 3])
