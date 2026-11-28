"""Pydantic models for the Connections game-creation and stats API."""

from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

CATEGORY_COUNT = 4
WORDS_PER_CATEGORY = 4
MISTAKE_DISTRIBUTION_LENGTH = 5  # index i = won having used exactly i mistakes


class Category(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    words: list[str] = Field(min_length=WORDS_PER_CATEGORY, max_length=WORDS_PER_CATEGORY)

    @field_validator("title")
    @classmethod
    def _strip_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title cannot be blank")
        return value

    @field_validator("words")
    @classmethod
    def _clean_words(cls, value: list[str]) -> list[str]:
        cleaned = [word.strip() for word in value]
        if any(not word for word in cleaned):
            raise ValueError("words cannot be blank")
        return cleaned


class ConnectionsGameCreate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=80)
    categories: list[Category] = Field(min_length=CATEGORY_COUNT, max_length=CATEGORY_COUNT)
    visibility: Literal["public", "private"] = "public"


class ConnectionsGame(BaseModel):
    id: str
    code: str
    creator_id: Optional[str] = None
    title: Optional[str] = None
    categories: list[Category]
    visibility: Literal["public", "private"]
    created_at: datetime


class ConnectionsGameSummary(BaseModel):
    id: str
    code: str
    title: Optional[str] = None
    visibility: Literal["public", "private"]
    created_at: datetime
    played: bool = False


class ConnectionsStats(BaseModel):
    played: int = Field(default=0, ge=0)
    wins: int = Field(default=0, ge=0)
    current_streak: int = Field(default=0, ge=0)
    max_streak: int = Field(default=0, ge=0)
    mistake_distribution: list[int] = Field(
        default_factory=lambda: [0] * MISTAKE_DISTRIBUTION_LENGTH
    )

    @field_validator("mistake_distribution")
    @classmethod
    def _validate_distribution(cls, value: list[int]) -> list[int]:
        if len(value) != MISTAKE_DISTRIBUTION_LENGTH:
            raise ValueError(f"mistake_distribution must have exactly {MISTAKE_DISTRIBUTION_LENGTH} entries")
        if any(count < 0 for count in value):
            raise ValueError("mistake_distribution values must be non-negative")
        return value


class ConnectionsPlayCreate(BaseModel):
    game_id: str
    code: str
    title: Optional[str] = None
    won: bool = False
    mistakes: int = Field(default=0, ge=0)
    played_at: datetime


class ConnectionsPlay(BaseModel):
    game_id: Optional[str] = None
    code: str
    title: Optional[str] = None
    won: bool
    mistakes: int
    played_at: datetime
