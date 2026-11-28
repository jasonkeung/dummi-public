import argparse
import plistlib
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlsplit


def https_origin(value):
    parts = urlsplit(value)
    if (
        parts.scheme != "https"
        or not parts.hostname
        or parts.username
        or parts.password
        or parts.path not in {"", "/"}
        or parts.query
        or parts.fragment
    ):
        raise argparse.ArgumentTypeError("Expected an HTTPS origin without a path")
    return value.rstrip("/")


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--output", default=Path(".build/Dummi Media.app"), type=Path)
    cli.add_argument("--python", default=shutil.which("python3"))
    cli.add_argument("--ffprobe", default=shutil.which("ffprobe"))
    cli.add_argument("--ffmpeg", default=shutil.which("ffmpeg"))
    cli.add_argument("--supabase-url", type=https_origin, required=True)
    cli.add_argument("--supabase-publishable-key", required=True)
    cli.add_argument(
        "--trusted-library-origin",
        type=https_origin,
        required=True,
    )
    cli.add_argument("--enable-camera-volumes", action="store_true")
    args = cli.parse_args()
    tools = {"Python": args.python, "FFprobe": args.ffprobe, "FFmpeg": args.ffmpeg}
    if not all(path and Path(path).is_file() for path in tools.values()):
        cli.error("Specify executable paths for Python 3.11+, ffprobe and ffmpeg")
    root = Path(__file__).resolve().parent
    subprocess.run(["swift", "build", "-c", "release"], cwd=root, check=True)
    binary_dir = subprocess.check_output(
        ["swift", "build", "-c", "release", "--show-bin-path"], cwd=root, text=True
    ).strip()
    bundle = args.output.resolve() / "Contents"
    if bundle.exists():
        cli.error("Choose a new output path")
    (bundle / "MacOS").mkdir(parents=True)
    shutil.copy2(Path(binary_dir) / "DummiMedia", bundle / "MacOS/DummiMedia")
    shutil.copytree(
        root / "SyncDaemon",
        bundle / "Resources/SyncDaemon",
        ignore=shutil.ignore_patterns("__pycache__"),
    )
    config = {
        "CFBundleIdentifier": "com.jasonkeung.dummimedia",
        "CFBundleName": "Dummi Media",
        "CFBundleExecutable": "DummiMedia",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": "0.1.0",
        "CFBundleVersion": "1",
        "CFBundleURLTypes": [{"CFBundleURLSchemes": ["com.jasonkeung.dummimedia"]}],
        "LSMinimumSystemVersion": "14.0",
        "LSUIElement": True,
        "NSRemovableVolumesUsageDescription": "Dummi Media backs up footage from cameras you pair.",
        "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        "DummiSupabaseURL": args.supabase_url,
        "DummiSupabaseKey": args.supabase_publishable_key,
        "DummiLibraryOrigin": args.trusted_library_origin,
        "DummiAllowCameraVolumes": args.enable_camera_volumes,
        **{
            f"Dummi{key}Path": str(Path(value).absolute())
            for key, value in tools.items()
        },
    }
    with (bundle / "Info.plist").open("wb") as file:
        plistlib.dump(config, file)
    subprocess.run(
        ["codesign", "--force", "--sign", "-", str(bundle.parent)], check=True
    )


if __name__ == "__main__":
    main()
