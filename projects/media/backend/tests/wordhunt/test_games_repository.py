from datetime import datetime, timezone

import pytest

from wordhunt.repository import list_games, upsert_game
from wordhunt.schemas import WordHuntGame


class _FakeResponse:
    def __init__(self, data):
        self.data = data


class _FakeSelectQuery:
    def __init__(self, rows):
        self._rows = rows

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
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
        return _FakeSelectQuery(self._rows).select(*args, **kwargs)

    def upsert(self, row, on_conflict=None):
        return _FakeUpsertQuery(self).upsert(row, on_conflict=on_conflict)


class _FakeSupabase:
    def __init__(self, rows=None):
        self._table = _FakeTable(rows or [])

    def table(self, _name):
        return self._table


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
    supabase = _FakeSupabase(rows=[])

    games = list_games(supabase, "user-1", limit=50)

    assert games == []


def test_list_games_parses_rows():
    supabase = _FakeSupabase(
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

    games = list_games(supabase, "user-1", limit=50)

    assert len(games) == 1
    assert games[0].game_id == "game-1"
    assert games[0].grid_size == 5
    assert games[0].score == 1400
    assert [w.word for w in games[0].found_words] == ["later", "rate"]


def test_upsert_game_writes_user_scoped_row():
    supabase = _FakeSupabase()
    game = _game(game_id="game-2")

    result = upsert_game(supabase, "user-2", game)

    assert result.game_id == "game-2"
    assert supabase._table.upserted_row["user_id"] == "user-2"
    assert supabase._table.upserted_row["game_id"] == "game-2"
    assert supabase._table.upserted_on_conflict == "user_id,game_id"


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
