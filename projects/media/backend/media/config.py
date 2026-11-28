import os
import re
from functools import lru_cache
from uuid import UUID

import boto3
from botocore.config import Config

from .storage import R2BlobStore, StorageError

def configured_owner_id() -> UUID | None:
    try:
        return UUID(os.environ["MEDIA_OWNER_ID"])
    except (KeyError, ValueError):
        return None


@lru_cache(maxsize=1)
def configured_blob_store() -> R2BlobStore:
    account_id = os.getenv("MEDIA_R2_ACCOUNT_ID", "")
    access_key = os.getenv("MEDIA_R2_ACCESS_KEY_ID")
    secret_key = os.getenv("MEDIA_R2_SECRET_ACCESS_KEY")
    bucket = os.getenv("MEDIA_R2_BUCKET", "")
    if (
        not re.fullmatch(r"[a-f0-9]{32}", account_id)
        or not access_key
        or not secret_key
        or not bucket
    ):
        raise StorageError("Media storage is not configured")

    client = boto3.session.Session().client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        region_name="auto",
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        config=Config(
            signature_version="s3v4",
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
            s3={"addressing_style": "path"},
        ),
    )
    return R2BlobStore(client, bucket)
