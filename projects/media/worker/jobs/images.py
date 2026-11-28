from contextlib import contextmanager
from pathlib import Path

import rawpy
from PIL import Image
from PIL.ExifTags import Base
from pillow_heif import open_heif

from .source import MediaError

MAX_IMAGE_PIXELS = 50_000_000
MAX_HEIC_BYTES = 64 * 1024**2


def validate_dimensions(width: int, height: int) -> None:
    if not (0 < width and 0 < height and width * height <= MAX_IMAGE_PIXELS):
        raise MediaError("unsupported image dimensions")


@contextmanager
def open_image(source: Path, filename: str, *, decode: bool):
    suffix = Path(filename).suffix.lower()
    if suffix == ".heic":
        # pillow-heif loads the entire container into memory before decoding.
        if source.stat().st_size > MAX_HEIC_BYTES:
            raise MediaError("HEIC exceeds decoder input limit")
        primary = open_heif(source)
        validate_dimensions(*primary.size)
        if decode:
            with primary.to_pillow() as photo:
                yield photo, primary.size
        else:
            exif = Image.Exif()
            if primary.info.get("exif"):
                exif.load(primary.info["exif"])
                # HEIF item transforms take precedence over legacy EXIF orientation.
                exif.pop(Base.Orientation, None)
            yield exif, primary.size
        return

    if suffix == ".dng":
        with rawpy.RawPy() as raw:
            raw.open_file(str(source))
            sizes = raw.sizes
            validate_dimensions(sizes.raw_width, sizes.raw_height)
            dimensions = (sizes.width, sizes.height)
            validate_dimensions(*dimensions)
            if decode:
                raw.unpack()
                pixels = raw.postprocess(half_size=True, use_camera_wb=True)
                if pixels.shape[-1] == 1:
                    pixels = pixels[..., 0]
                with Image.fromarray(pixels) as photo:
                    yield photo, dimensions
            else:
                exif = Image.Exif()
                with source.open("rb") as raw_file:
                    exif.load_from_fp(raw_file)
                    yield exif, dimensions
        return

    with Image.open(source, formats=["JPEG", "PNG"]) as photo:
        validate_dimensions(*photo.size)
        yield photo if decode else photo.getexif(), photo.size
