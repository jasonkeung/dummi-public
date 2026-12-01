import sqlite3
from contextlib import contextmanager
from pathlib import Path

from source import Item

SCHEMA = """
CREATE TABLE IF NOT EXISTS pairs (
    volume TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    origin TEXT,
    cloud_device TEXT,
    auto_free INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    volume TEXT NOT NULL,
    origin TEXT NOT NULL,
    cloud_device TEXT NOT NULL,
    path TEXT NOT NULL,
    dev TEXT NOT NULL,
    inode TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime_ns INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    md5 TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('writing', 'staged', 'checked', 'rejected', 'verified')),
    UNIQUE(volume, origin, cloud_device, path, dev, inode, size, mtime_ns)
);
CREATE TABLE IF NOT EXISTS deletes (
    id INTEGER PRIMARY KEY,
    file TEXT NOT NULL REFERENCES files(id),
    state TEXT NOT NULL CHECK (state IN ('pending_delete', 'deleted', 'missing', 'changed')),
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TEXT
);
"""


class Store:
    def __init__(self, directory: Path):
        self.path = directory / "state.db"
        with self.connection() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("PRAGMA foreign_keys=ON")
            with db:
                yield db
        finally:
            db.close()

    def pairs(self):
        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute("SELECT * FROM pairs ORDER BY name, volume")
            ]

    def pair(self, volume, name, origin=None, cloud_device=None):
        with self.connection() as db:
            db.execute(
                """
                INSERT INTO pairs (volume, name, origin, cloud_device) VALUES (?, ?, ?, ?)
                ON CONFLICT(volume) DO UPDATE SET
                    name=excluded.name, origin=excluded.origin, cloud_device=excluded.cloud_device,
                    auto_free=CASE WHEN pairs.origin=excluded.origin AND
                        pairs.cloud_device=excluded.cloud_device THEN pairs.auto_free ELSE 0 END
                """,
                (volume, name, origin, cloud_device),
            )

    def auto_free(self, volume, enabled):
        with self.connection() as db:
            return (
                db.execute(
                    "UPDATE pairs SET auto_free=? WHERE volume=? AND cloud_device IS NOT NULL",
                    (enabled, volume),
                ).rowcount
                == 1
            )

    @staticmethod
    def item(row):
        return Item(
            row["path"],
            int(row["dev"]),
            int(row["inode"]),
            row["size"],
            row["mtime_ns"],
        )

    def rows(self, pair):
        with self.connection() as db:
            rows = db.execute(
                "SELECT * FROM files WHERE volume=? AND origin=? AND cloud_device=?",
                (pair["volume"], pair["origin"], pair["cloud_device"]),
            )
            return {self.item(row): dict(row) for row in rows}

    def all_files(self):
        with self.connection() as db:
            return [
                dict(row) for row in db.execute("SELECT * FROM files ORDER BY rowid")
            ]

    def upload_totals(self, origin):
        with self.connection() as db:
            return list(
                db.execute(
                    """
                    SELECT state, COUNT(*) AS items, SUM(size) AS bytes,
                           SUM(CASE WHEN origin = ? THEN 1 ELSE 0 END) AS matching_items
                    FROM files
                    WHERE state IN ('staged', 'checked', 'verified')
                    GROUP BY state
                    """,
                    (origin,),
                )
            )

    def stage(self, key, pair, item, sha256, md5):
        with self.connection() as db:
            db.execute(
                "INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'writing')",
                (
                    key,
                    pair["volume"],
                    pair["origin"],
                    pair["cloud_device"],
                    item.path,
                    str(item.device),
                    str(item.inode),
                    item.size,
                    item.mtime_ns,
                    sha256,
                    md5,
                ),
            )

    def state(self, key, state):
        with self.connection() as db:
            db.execute("UPDATE files SET state=? WHERE id=?", (state, key))

    def pending(self, file):
        with self.connection() as db:
            known = db.execute(
                "SELECT id FROM deletes WHERE file=? AND state='pending_delete'",
                (file,),
            ).fetchone()
            if known:
                return known["id"]
            return db.execute(
                "INSERT INTO deletes (file, state) VALUES (?, 'pending_delete')",
                (file,),
            ).lastrowid

    def finish_delete(self, transaction, state):
        with self.connection() as db:
            db.execute(
                "UPDATE deletes SET state=?, finished_at=CURRENT_TIMESTAMP WHERE id=?",
                (state, transaction),
            )

    def pending_deletes(self, volume):
        with self.connection() as db:
            return list(
                db.execute(
                    """
                SELECT files.*, deletes.id AS transaction_id FROM deletes
                JOIN files ON files.id=deletes.file
                WHERE files.volume=? AND deletes.state='pending_delete'
                """,
                    (volume,),
                )
            )
