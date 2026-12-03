"""Minimal in-memory psycopg Connection/Pool fake for Media API tests."""

from __future__ import annotations

import re
from collections import defaultdict
from contextlib import contextmanager
from uuid import uuid4

from psycopg.sql import Composable, Identifier, SQL
from psycopg.types.json import Jsonb


def _render_sql(query) -> str:
    if isinstance(query, str):
        return query
    if isinstance(query, Composable):
        return _flatten_composable(query)
    return str(query)


def _flatten_composable(node) -> str:
    if isinstance(node, SQL):
        return node._obj
    if isinstance(node, Identifier):
        return ".".join(node._obj)
    if hasattr(node, "_obj") and isinstance(node._obj, list):
        return "".join(_flatten_composable(part) for part in node._obj)
    return str(node)


def _unwrap(value):
    if isinstance(value, Jsonb):
        return value.obj
    return value


class FakeCursor:
    def __init__(self, rows: list[dict]):
        self._rows = rows

    def fetchone(self) -> dict | None:
        return dict(self._rows[0]) if self._rows else None

    def fetchall(self) -> list[dict]:
        return [dict(r) for r in self._rows]


class FakePostgres:
    def __init__(self, created: str = "2026-05-01T12:00:00+00:00"):
        self.tables: dict[str, list[dict]] = defaultdict(list)
        self.created = created

    @contextmanager
    def connection(self):
        yield self

    def execute(self, query, params=()):
        sql = " ".join(_render_sql(query).split())
        args = [_unwrap(p) for p in (params or ())]

        if "register_media_asset(" in sql:
            return FakeCursor([self._register_media_asset(args)])

        if "search_media_moments(" in sql:
            return FakeCursor(self._search_media_moments(args))

        if sql.startswith("INSERT INTO "):
            return FakeCursor(self._insert(sql, args))

        if sql.startswith("UPDATE "):
            return FakeCursor(self._update(sql, args))

        if sql.startswith("DELETE FROM "):
            return FakeCursor(self._delete(sql, args))

        if sql.startswith("SELECT "):
            return FakeCursor(self._select(sql, args))

        raise NotImplementedError(f"Unsupported SQL in FakePostgres: {sql}")

    def _register_media_asset(self, args: list) -> dict:
        (
            owner_id,
            storage_key,
            sha256,
            filename,
            media_type,
            content_type,
            size_bytes,
            etag,
            status,
            captured_at,
            device_id,
        ) = args
        assets = self.tables["media_assets"]
        for asset in assets:
            if asset["owner_id"] == owner_id and asset["storage_key"] == storage_key:
                return asset
        asset = {
            "id": str(uuid4()),
            "created_at": self.created,
            "owner_id": owner_id,
            "storage_key": storage_key,
            "sha256": sha256,
            "filename": filename,
            "media_type": media_type,
            "content_type": content_type,
            "size_bytes": size_bytes,
            "etag": etag,
            "status": status,
            "captured_at": captured_at,
            "device_id": device_id,
        }
        assets.append(asset)
        self.tables["media_jobs"].extend(
            {
                "id": str(uuid4()),
                "owner_id": owner_id,
                "asset_id": asset["id"],
                "job_type": kind,
                "created_at": self.created,
            }
            for kind in ("extract_metadata", "generate_proxy")
        )
        return asset

    def _search_media_moments(self, args: list) -> list[dict]:
        owner_id, _q, _embedding, source_kind, asset_id, limit = args
        rows = [
            row
            for row in self.tables["media_moments"]
            if row.get("owner_id") == owner_id
        ]
        if asset_id is not None:
            rows = [row for row in rows if row.get("asset_id") == asset_id]
        if source_kind is not None:
            rows = [row for row in rows if row.get("source_kind") == source_kind]
        return rows[:limit]

    def _insert(self, sql: str, args: list) -> list[dict]:
        match = re.match(
            r"INSERT INTO (\w+) \(([^)]+)\) VALUES \(([^)]+)\)(?: RETURNING (.+))?$",
            sql,
        )
        assert match, f"Cannot parse INSERT: {sql}"
        table_name, cols_raw, vals_raw, returning = match.groups()
        cols = [c.strip() for c in cols_raw.split(",")]
        val_tokens = [v.strip() for v in vals_raw.split(",")]
        row: dict = {"id": str(uuid4()), "created_at": self.created}
        arg_idx = 0
        for col, token in zip(cols, val_tokens, strict=True):
            if token == "%s":
                row[col] = args[arg_idx]
                arg_idx += 1
            elif token.upper() == "NULL":
                row[col] = None
            elif token.startswith("'") and token.endswith("'"):
                row[col] = token[1:-1]
            else:
                raise NotImplementedError(f"Unsupported value token: {token}")
        self.tables[table_name].append(row)
        if not returning:
            return []
        return [self._project(row, returning)]

    def _update(self, sql: str, args: list) -> list[dict]:
        match = re.match(
            r"UPDATE (\w+) SET (.+?) WHERE (.+?)(?: RETURNING (.+))?$",
            sql,
        )
        assert match, f"Cannot parse UPDATE: {sql}"
        table_name, set_raw, where_raw, returning = match.groups()
        set_cols = [part.split("=")[0].strip() for part in set_raw.split(",")]
        set_values = args[: len(set_cols)]
        where_args = args[len(set_cols) :]
        matched = self._filter(self.tables[table_name], where_raw, where_args)
        for row in matched:
            for col, val in zip(set_cols, set_values, strict=True):
                row[col] = val
        if not returning:
            return []
        return [self._project(row, returning) for row in matched]

    def _delete(self, sql: str, args: list) -> list[dict]:
        match = re.match(
            r"DELETE FROM (\w+) WHERE (.+?)(?: RETURNING (.+))?$",
            sql,
        )
        assert match, f"Cannot parse DELETE: {sql}"
        table_name, where_raw, returning = match.groups()
        matched = self._filter(self.tables[table_name], where_raw, args)
        for row in matched:
            self.tables[table_name].remove(row)
        if not returning:
            return []
        return [self._project(row, returning) for row in matched]

    def _select(self, sql: str, args: list) -> list[dict]:
        match = re.match(
            r"SELECT (.+?) FROM (\w+)"
            r"(?: WHERE (.+?))?"
            r"(?: ORDER BY (.+?))?"
            r"(?: LIMIT (%s|\d+))?"
            r"(?: OFFSET (%s|\d+))?$",
            sql,
        )
        assert match, f"Cannot parse SELECT: {sql}"
        cols_raw, table_name, where_raw, order_raw, limit_raw, offset_raw = match.groups()
        where_placeholders = where_raw.count("%s") if where_raw else 0
        where_args = args[:where_placeholders]
        tail_args = list(args[where_placeholders:])

        rows = (
            self._filter(self.tables[table_name], where_raw, where_args)
            if where_raw
            else list(self.tables[table_name])
        )
        if order_raw:
            for part in reversed([p.strip() for p in order_raw.split(",")]):
                tokens = part.split()
                field = tokens[0]
                desc = len(tokens) > 1 and tokens[1].upper() == "DESC"
                known = [r for r in rows if r.get(field) is not None]
                unknown = [r for r in rows if r.get(field) is None]
                rows = sorted(known, key=lambda r: r[field], reverse=desc) + unknown

        limit_val = None
        if limit_raw is not None:
            limit_val = tail_args.pop(0) if limit_raw == "%s" else int(limit_raw)
        offset_val = 0
        if offset_raw is not None:
            offset_val = tail_args.pop(0) if offset_raw == "%s" else int(offset_raw)

        if limit_val is not None:
            rows = rows[offset_val : offset_val + limit_val]
        elif offset_val:
            rows = rows[offset_val:]

        return [self._project(row, cols_raw) for row in rows]

    @staticmethod
    def _filter(rows: list[dict], where_raw: str, args: list) -> list[dict]:
        result = list(rows)
        arg_idx = 0
        for cond in [c.strip() for c in where_raw.split(" AND ")]:
            if m := re.match(r"^(\w+)\s*=\s*ANY\(%s(?:::[\w\[\]]+)?\)$", cond):
                col = m.group(1)
                expected = set(args[arg_idx])
                arg_idx += 1
                result = [r for r in result if r.get(col) in expected]
            elif m := re.match(r"^(\w+)\s*=\s*%s$", cond):
                col = m.group(1)
                expected = args[arg_idx]
                arg_idx += 1
                result = [r for r in result if r.get(col) == expected]
            elif m := re.match(r"^(\w+)\s*=\s*'([^']*)'$", cond):
                col, expected = m.group(1), m.group(2)
                result = [r for r in result if r.get(col) == expected]
            else:
                raise NotImplementedError(f"Unsupported WHERE condition: {cond}")
        return result

    @staticmethod
    def _project(row: dict, cols_raw: str) -> dict:
        cols_raw = cols_raw.strip()
        if cols_raw == "*":
            return dict(row)
        cols = [c.strip() for c in cols_raw.split(",")]
        return {col: row.get(col) for col in cols}
