# Tiny World Notes

- Read `projects/tiny-world/STYLE_GUIDE.md` before any visual, camera, caption, or script changes.
- Always do a quick **Script + Audio checkpoint** (`--mode vo`) after Stage 1 before heavy 3D renders.
- Iterate with `--mode stills` (contact sheet) or `--mode draft` (half-res preview) first; only run full `1080×1920 @ 30fps` `--mode final` once visuals and pacing are approved.
- Prefix headless Remotion CLI renders with `TMPDIR=/tmp` on Linux to avoid Chromium socket path length limits, and clean up `/tmp/remotion-webpack-bundle-*` after renders.
