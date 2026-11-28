import pytest

from wordhunt.repository import load_stats, upsert_stats
from wordhunt.schemas import WordHuntStats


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

    assert stats == WordHuntStats()


def test_load_stats_parses_existing_row():
    supabase = _FakeSupabase(
        rows=[
            {
                "games_played": 12,
                "best_score": 4200,
                "best_word": "quilters",
                "best_word_score": 2200,
            }
        ]
    )

    stats = load_stats(supabase, "user-1")

    assert stats.games_played == 12
    assert stats.best_score == 4200
    assert stats.best_word == "quilters"
    assert stats.best_word_score == 2200


def test_upsert_stats_writes_user_scoped_row():
    supabase = _FakeSupabase()
    payload = WordHuntStats(games_played=1, best_score=800, best_word="apple", best_word_score=800)

    result = upsert_stats(supabase, "user-2", payload)

    assert result == payload
    assert supabase._table.upserted_row["user_id"] == "user-2"
    assert supabase._table.upserted_row["games_played"] == 1
    assert supabase._table.upserted_row["best_score"] == 800
    assert supabase._table.upserted_on_conflict == "user_id"


def test_stats_reject_negative_values():
    with pytest.raises(ValueError):
        WordHuntStats(games_played=-1)
