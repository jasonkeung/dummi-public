"""Pydantic models for the Wordle player-stats API."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, field_validator

DISTRIBUTION_LENGTH = 6
DEFAULT_DISTRIBUTION = [0] * DISTRIBUTION_LENGTH


class WordleStats(BaseModel):
    played: int = Field(default=0, ge=0)
    wins: int = Field(default=0, ge=0)
    current_streak: int = Field(default=0, ge=0)
    max_streak: int = Field(default=0, ge=0)
    distribution: list[int] = Field(default_factory=lambda: list(DEFAULT_DISTRIBUTION))
    last_recorded_game_id: Optional[str] = None

    @field_validator("distribution")
    @classmethod
    def _validate_distribution(cls, value: list[int]) -> list[int]:
        if len(value) != DISTRIBUTION_LENGTH:
            raise ValueError(f"distribution must have exactly {DISTRIBUTION_LENGTH} entries")
        if any(count < 0 for count in value):
            raise ValueError("distribution values must be non-negative")
        return value


class WordleGame(BaseModel):
    game_id: str
    answer: str
    guesses: list[str] = Field(default_factory=list)
    evaluations: list[list[str]] = Field(default_factory=list)
    won: bool = False
    guess_count: int = Field(default=0, ge=0)
    played_at: datetime
