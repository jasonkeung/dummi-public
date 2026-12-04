"""PostgreSQL connection pool and FastAPI dependency."""

from __future__ import annotations

import os
from collections.abc import Iterator
from typing import Annotated

import psycopg
from fastapi import Depends, HTTPException, Request
from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


def create_pool(database_url: str | None = None) -> ConnectionPool | None:
    url = (database_url if database_url is not None else os.getenv("DATABASE_URL", "")).strip()
    if not url:
        return None
    return ConnectionPool(
        conninfo=url,
        min_size=1,
        max_size=10,
        open=True,
        kwargs={"row_factory": dict_row, "autocommit": True},
    )


def connect(database_url: str | None = None) -> Connection:
    url = (database_url if database_url is not None else os.getenv("DATABASE_URL", "")).strip()
    if not url:
        raise RuntimeError("Missing DATABASE_URL.")
    return psycopg.connect(url, row_factory=dict_row, autocommit=True)


def get_db(request: Request) -> Iterator[Connection]:
    pool: ConnectionPool | None = getattr(request.app.state, "db_pool", None)
    if pool is None:
        raise HTTPException(503, "Database is not configured")
    with pool.connection() as conn:
        yield conn


DB = Annotated[Connection, Depends(get_db)]
