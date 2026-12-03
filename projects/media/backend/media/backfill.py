import argparse
import re
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import psycopg
from dotenv import load_dotenv
from psycopg import Connection

from db import connect

from .catalog import AssetRegistration, media_format
from .config import configured_blob_store, configured_owner_id
from .storage import BlobStore, StorageError

_DJI_TIMESTAMP = re.compile(r"^DJI_(\d{14})(?:_|\.)", re.IGNORECASE)


def _capture_time(filename: str, camera_timezone: ZoneInfo | None) -> datetime | None:
    match = _DJI_TIMESTAMP.match(filename)
    if not match or camera_timezone is None:
        return None
    try:
        local = datetime.strptime(match[1], "%Y%m%d%H%M%S")
    except ValueError:
        return None
    first = local.replace(tzinfo=camera_timezone, fold=0)
    second = local.replace(tzinfo=camera_timezone, fold=1)
    # A camera filename does not disambiguate daylight-saving transitions.
    return first if first.utcoffset() == second.utcoffset() else None


def adopt_archive(
    store: BlobStore,
    db: Connection | None,
    owner_id: UUID,
    *,
    prefix: str = "",
    camera_timezone: ZoneInfo | None = None,
) -> int:
    """Count eligible objects and register them if a write connection was supplied."""
    count = 0
    for blob in store.list_prefix(prefix):
        source, separator, relative = blob.key.partition("/DCIM/")
        if (
            not separator
            or not source
            or source.split("/", 1)[0] == "__dji-transfer-probe__"
            or any(part.startswith("._") for part in blob.key.split("/"))
            or blob.size_bytes <= 0
        ):
            continue
        filename = relative.rsplit("/", 1)[-1]
        file_format = media_format(filename)
        if not file_format:
            continue
        media_type, content_type = file_format
        if db is not None:
            AssetRegistration(
                storage_key=blob.key,
                filename=filename,
                media_type=media_type,
                content_type=content_type,
                size_bytes=blob.size_bytes,
                etag=blob.etag,
                status="adopted",
                captured_at=_capture_time(filename, camera_timezone),
            ).register(db, owner_id)
        count += 1
    return count


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Adopt existing R2 footage without moving or uploading any object."
    )
    parser.add_argument(
        "--owner-id", type=UUID, required=True, help="Jason's Supabase Auth user ID"
    )
    parser.add_argument(
        "--prefix", default="", help="Limit the R2 listing to this exact prefix"
    )
    parser.add_argument(
        "--camera-timezone", help="IANA timezone for dates encoded in DJI filenames"
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Write catalog rows and jobs (default: count only)",
    )
    args = parser.parse_args()
    try:
        camera_timezone = (
            ZoneInfo(args.camera_timezone) if args.camera_timezone else None
        )
    except (ValueError, ZoneInfoNotFoundError):
        parser.error("Unknown camera timezone")

    load_dotenv(".env.local")
    conn: Connection | None = None
    try:
        store = configured_blob_store()
        if args.apply:
            if args.owner_id != configured_owner_id():
                parser.error("--owner-id must be the allowlisted owner")
            try:
                conn = connect()
            except RuntimeError as exc:
                parser.error(str(exc))
        count = adopt_archive(
            store,
            conn,
            args.owner_id,
            prefix=args.prefix,
            camera_timezone=camera_timezone,
        )
    except (psycopg.Error, StorageError):
        parser.exit(
            1,
            "Media backfill failed; it is safe to rerun after resolving the service error.\n",
        )
    finally:
        if conn is not None:
            conn.close()
    print(f"{'Processed' if args.apply else 'Eligible'} objects: {count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
