# Technical Spec: Media Architecture & Phased Implementation

## Problem Statement

Media is a monorepo platform for a calm macOS companion and web library, safe camera offload and clearing, pluggable blob storage and device ingest, deterministic cloud media processing, and a REST API for future external agent workflows.

## Current State

- **Web library:** `projects/site/web/src/pages/media/`, served live at `https://drive.jasonkeung.com/`.
- **Control plane:** `projects/media/backend/`, a FastAPI service. The live Media API is `https://api.jasonkeung.com/api/media`. Media migrations are in `projects/media/backend/migrations/`; the catalog migration is `0080_media_catalog.sql`.
- **Worker:** `projects/media/worker/`, which processes catalog jobs and publishes metadata and media derivatives.
- **macOS companion:** `projects/media/macos/`, which contains the SwiftUI application and local sync daemon.

Phase 1 is shipped/live. The repository includes the Media web library, API, worker, and macOS companion. The current backend supports device and token management, direct ingest, catalog reads, and signed media URLs. Future annotation, semantic-search, MCP, and edit capabilities remain phased work.

## System Architecture

The platform is divided into four components:

1. **Control plane (`projects/media/backend/`):** FastAPI routes under `/api/media`, storage integration, Supabase catalog, and scoped token authorization.
2. **Deterministic media worker (`projects/media/worker/`):** Claims catalog jobs, reads and writes objects through the storage interface, and updates job and derivative records.
3. **Web library (`projects/site/web/src/pages/media/`):** Served at `https://drive.jasonkeung.com/` and shared with the Mac app through its web view.
4. **Mac companion (`projects/media/macos/`):** Native SwiftUI shell and local sync daemon, exposing a loopback-only status/control interface to the application.

## Camera Offload and Clearing Safety

The local sync daemon and cloud catalog maintain a two-layer camera/cloud state model: local camera and staging state is tracked separately from cloud ingest and verification state. The system must preserve these safety invariants:

1. **Device identity:** Only paired camera volumes are handled automatically. Unknown volumes are not modified.
2. **Local staging:** Files are copied to private local staging before cloud upload so uploads can continue independently of the camera.
3. **Verify before commit:** Supported media is checked before upload. Cloud object metadata and catalog completion are checked before an item is considered backed up.
4. **Safe disconnect:** **Prepare to unplug** pauses new camera work, finishes in-flight camera I/O, and requests an ordinary unmount; cloud uploads can continue from staging.
5. **Safe clearing:** Before deleting a camera original, the daemon verifies its SHA-256 against the staged/cloud record, checks current cloud state, and confirms the camera file has not changed since staging. Unknown or unsupported files are retained.
6. **Durable, idempotent deletes:** Each clear is journaled before unlink. Retrying a clear does not broaden the set of files selected for deletion, and recovery does not blindly repeat an unlink.
7. **Exclusive auto-free:** Auto-free is opt-in and off by default. It uses the same verification gate as manual clear and cannot overlap or supersede an active manual clear; unplug requests pause it.
8. **DJI sidecars:** When a verified video is cleared, matching `.lrf`, `.thm`, and `.scr` sidecars are cleaned up when they can be safely associated. Other unsupported sidecars are retained.

## Key Abstractions

### Pluggable Blob Storage

The storage boundary supports:

- Conditional upload with content metadata and a non-overwrite guarantee.
- Object metadata checks, ranged reads, signed read/write URLs, and paginated listing.
- A Phase 1 Cloudflare R2 adapter using the S3-compatible API.

Existing adopted objects retain their existing `<source-prefix>/DCIM/<relative-path>` keys. New ingested originals use content-addressed keys (`originals/<sha256-prefix>/<sha256><extension>`); derivatives are stored separately, such as `derivatives/<asset-id>/thumb.jpg` and `proxy_720p.mp4`.

### Pluggable Ingest Source

The Mac sync daemon separates device transfer from staging, upload, and catalog operations. The Phase 1 source is mounted macOS volumes for DJI Pocket cameras and SD cards. Future sources can include Image Capture devices and watched import folders.

## Data Model

The catalog is provisioned by `projects/media/backend/migrations/0080_media_catalog.sql`. It includes:

- `media_devices`: owner, name, source type, external device identity, and per-device auto-free settings.
- `media_assets`: owner/device, storage provider/bucket/key, SHA-256, size, media type, source path, capture metadata, and verification status.
- `media_derivatives`: asset, derivative kind, storage key, dimensions, size, and processing status.
- `media_jobs`: owner, asset/edit, job type and payload, retry/claim state, worker, and error details.
- `media_api_tokens`: owner, token hash, scopes, usage/expiry, and revocation state.

Planned schema extensions include collections and collection items, annotations on collections/assets/time ranges, searchable timecoded moments with vector and full-text indexes, and media edits with a declarative timeline and render status. All user-owned records remain owner-scoped; agents never receive camera-clear or original-deletion authority.

## Ingest and Archive Adoption

Direct ingest uses a scoped `ingest:write` token and a conditional single-part object upload. The client computes SHA-256; the API checks submitted metadata and object state during completion and atomically records the verified asset and processing jobs. Catalog hash lookup alone is not authority to delete a camera file.

Archive adoption registers eligible existing objects without downloading, moving, or re-uploading them. It preserves their existing storage keys and is idempotent. Backfill may enqueue metadata and derivative jobs.

## API Contract

The live API is rooted at `https://api.jasonkeung.com/api/media`. Current routes provide:

- Device and token administration for the allowlisted owner.
- Direct ingest through `POST /ingest/presign` and `POST /ingest/complete`, plus asset lookup by SHA-256.
- Catalog listing and asset metadata reads.
- Signed original, proxy, and thumbnail URLs.

Authentication uses the owner's Supabase JWT for administration or a scoped `dm_` bearer token for clients. Current scopes include `ingest:write`, `catalog:read`, and `media:presign`; annotation and edit scopes are reserved for future routes. Agents never receive camera-clear or original-deletion authority.

Planned API extensions include collections and annotations, semantic search and media inspection, and edit creation/rendering. Keep these extensions scoped and owner-authorized.

## Mac Companion Runtime

The app is a native SwiftUI menu bar companion with an embedded web library and bundled local sync daemon. The daemon's status/control API listens only on `127.0.0.1`; the web view does not contact it directly. Camera volumes must be explicitly paired. Camera use remains gated by the macOS release validation procedure documented in `projects/media/macos/README.md`.

## Deterministic Worker

The worker runs separately from the API. Phase 1 processing extracts metadata and produces thumbnails and video proxies. Planned Phase 2 work includes transcription, keyframes, and semantic indexing; Phase 3 adds deterministic edit rendering. Workers claim jobs in a restart-safe manner, enforce resource limits, and update job status on completion or failure.

## Phased Rollout & Verification

- **Phase 1 — shipped/live:** Catalog migration `0080_media_catalog.sql`, Media API, R2 ingest and archive adoption, metadata/thumbnail/proxy worker, live web library, and macOS companion with manual and opt-in auto-free. The shipped camera safety includes SHA-256 pre-delete verification, two-layer state, idempotent clearing, auto-free exclusivity, and DJI sidecar cleanup.
- **Phase 2 — planned:** Collections and annotations, transcription/keyframe/embedding jobs, semantic search, and expanded agent tools.
- **Phase 3 — planned:** Edit timeline API, deterministic render worker, signed sandbox upload, and Edits UI.

Use synthetic media and isolated test infrastructure for automated validation. Live camera, cloud, and deployment operations require an explicitly approved release procedure.
