from dataclasses import dataclass
from datetime import datetime
from pathlib import PurePosixPath
from typing import Literal
from uuid import UUID

from supabase import Client

MediaType = Literal["video", "image", "audio"]
AssetStatus = Literal["adopted", "verified"]

_MEDIA_TYPES: dict[str, tuple[MediaType, str]] = {
    ".mp4": ("video", "video/mp4"),
    ".mov": ("video", "video/quicktime"),
    ".m4v": ("video", "video/mp4"),
    ".jpg": ("image", "image/jpeg"),
    ".jpeg": ("image", "image/jpeg"),
    ".png": ("image", "image/png"),
    ".heic": ("image", "image/heic"),
    ".dng": ("image", "image/x-adobe-dng"),
    ".m4a": ("audio", "audio/mp4"),
    ".wav": ("audio", "audio/wav"),
    ".mp3": ("audio", "audio/mpeg"),
}


def media_format(filename: str) -> tuple[MediaType, str] | None:
    return _MEDIA_TYPES.get(PurePosixPath(filename).suffix.lower())


@dataclass(frozen=True, kw_only=True)
class AssetRegistration:
    storage_key: str
    filename: str
    media_type: MediaType
    content_type: str
    size_bytes: int
    etag: str
    status: AssetStatus
    captured_at: datetime | None = None
    sha256: str | None = None
    device_id: UUID | None = None

    def register(self, db: Client, owner_id: UUID) -> dict:
        rows = (
            db.rpc(
                "register_media_asset",
                {
                    "p_owner_id": str(owner_id),
                    "p_storage_key": self.storage_key,
                    "p_sha256": self.sha256,
                    "p_filename": self.filename,
                    "p_media_type": self.media_type,
                    "p_content_type": self.content_type,
                    "p_size_bytes": self.size_bytes,
                    "p_etag": self.etag,
                    "p_status": self.status,
                    "p_captured_at": self.captured_at.isoformat()
                    if self.captured_at
                    else None,
                    "p_device_id": str(self.device_id) if self.device_id else None,
                },
            )
            .execute()
            .data
        )
        return rows[0] if isinstance(rows, list) else rows
