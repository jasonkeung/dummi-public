# Dummi Media for macOS

Dummi Media is a SwiftUI menu bar companion for the private Media library.
The app owns a bundled Python daemon while it is open. The daemon only
listens on `127.0.0.1` and gives a new local control token to the parent
process on each launch. The web view does not contact the daemon directly.

**Release hold:** A Mac operator must build and exercise the app with synthetic
footage before merging or enabling access to real cameras. The default bundle
cannot access mounted cameras. Do not use production R2, personal footage, or
legacy credentials for automated or synthetic validation.

## Build

Requirements: macOS 14+, Xcode 15+ command-line tools, Python 3.11+, and
FFmpeg and ffprobe on `PATH`. From `projects/media/macos/`:

```sh
swift build
python3 bundle.py --supabase-url https://example.invalid \
  --supabase-publishable-key fixture \
  --trusted-library-origin https://media.example.invalid
```

This produces an ad-hoc signed `.build/Dummi Media.app` for local
validation. The app bundles the Python daemon source and uses the local
Python and FFmpeg executables selected at build time. Do not redistribute the
ad-hoc bundle as a standalone installer. Use `--output` for subsequent builds.

For an approved release build, use the same Supabase URL and **public
publishable key** as the Media web build. Allow exactly
`com.jasonkeung.dummimedia://auth/callback` in that project's auth redirects;
the Google flow opens an OS browser with PKCE and returns the Supabase session
only to the trusted Media frame. Release and auth configuration are
separate from this code change. Add `--enable-camera-volumes` only after
validation, with `--api-origin` set to the deployed Media API's HTTPS origin
(for example, `https://api.example.invalid`, without `/api/media`). This
becomes the initial API URL; a saved HTTPS URL in Settings still takes
precedence. Set `--trusted-library-origin https://drive.jasonkeung.com` for
the canonical public library at `/`; local and test origins default to
`/media`. Sign/notarize with the approved distribution identity. For
sign-in testing without any camera access, leave that option off and use
`--trusted-library-origin` with the HTTPS test Media origin and its own
Supabase project.

## Run with a sample camera

In one terminal, run `python3 Tests/fixtures.py`. It prints a loopback API
URL and a fixture-only token. In another terminal:

```sh
sample=$(mktemp -d "${TMPDIR%/}/dummi-camera.XXXXXX")
mkdir "$sample/DCIM"
touch "$sample/.dummi-synthetic-volume"
ffmpeg -v error -f lavfi -i testsrc2=size=32x32:rate=5 \
  -t 3 -c:v mpeg4 "$sample/DCIM/sample.mp4"
printf 'Synthetic sidecar\n' > "$sample/DCIM/sample.srt"
printf 'Synthetic preview\n' > "$sample/DCIM/sample.lrf"
DUMMI_MEDIA_VALIDATION_VOLUME="$sample" \
  ".build/Dummi Media.app/Contents/MacOS/DummiMedia"
```

Settings in this mode are not saved to the real preferences or Keychain.
Set the connection URL and token to the fixture values and pair **Sample
camera** with its corresponding Drive device. The sample unmount is
simulated. The fixture store is a temporary directory, not `/Volumes` or
the normal state directory. No fixture upload can target a non-loopback host.
The loopback API URL is accepted only in this mode.

On a Mac, verify the popover shows progress and one item left on camera
for the `.srt` sidecar. The `.lrf` preview must not count.
Check cancel and confirm on the native **Free up space** dialog; only the
backed-up clip may disappear. Restart with fresh sample footage; enable
auto-free and exercise **Prepare to unplug**, then verify **Ready to unplug**.
Open the configured local Drive library and exercise status and camera actions
through the real WebKit bridge. Verify ordinary unmount and denial when busy
with an isolated disposable SD card containing only generated footage, against
a separately provisioned test HTTPS backend. Verify Google, session refresh
and original download only against an authorized test Drive configuration with
synthetic data. Record those results before approving camera use or release.

## Pairing and day-to-day use

- In Drive, create the device and a token with **only** `ingest:write`.
  Save it in Dummi Media Settings and choose the matching Drive device for
  the connected camera. The token is stored in Keychain.
- The app can import volume UUIDs from `~/.config/dummi/media-archive.json`.
  Select a Drive device once for each imported camera. Existing
  `dummi-r2-access-key-id` and `dummi-r2-secret-access-key` Keychain items
  are detected without importing or using them. The old tools are not removed.
- **Prepare to unplug** pauses copy starts and clearing immediately. It waits
  for the current camera I/O or clear check and requests an ordinary
  `diskutil unmount`. When unmount is blocked, close the app using the disk
  and retry. Staged backups
  keep uploading while Dummi Media stays open.
- Clearing starts off. Each supported original must match the verified copy
  by SHA-256 and pass a fresh cloud storage check. Don't edit the camera's
  files from another app while clearing. The daemon commits
  `pending_delete` to SQLite before unlinking. A pending entry never grants
  authority to unlink after restart.
- The native menu shows clearing progress separately from uploads, including
  how many files were removed or skipped. A confirmation targets only files
  already verified when the request is accepted. Repeated requests while
  clearing is active don't add files to it. If clearing stops, the app
  doesn't resume the manual request after restart.
- DJI `.lrf` previews do not appear in backup status. Clearing a verified
  video also removes its matching DJI `.lrf`, `.thm`, and `.scr` previews
  when they can be matched safely; subtitles and camera indexes are kept.
  Other unsupported sidecars, oversized files, and files that fail the
  media integrity check are reported as left on the camera. The single-PUT
  limit is 5 GiB minus 5 MiB. Uploads resume from durable staging with
  conditional retry, not multipart byte-range resume. The staged copy
  retires only after verified completion.
- State and staging live in `~/Library/Application Support/DummiMedia/`.
  Staging leaves 5 GB free in addition to respecting the configured cap.
  Diagnostics in Settings do not display credentials or signed URLs.

## Automated tests

From `projects/media/macos/`, on macOS or Linux:

```sh
python3 -m unittest discover -s Tests -v
```

The suite uses temporary directories and separate loopback HTTP mocks for
the Control Plane and object storage. Install `ffmpeg` and `ffprobe` to run
the corrupt-media test. No real volume, Keychain, or live service is used.
