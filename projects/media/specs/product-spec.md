# Product Spec: Media

## Problem Statement

Camera offload and playback span multiple engineering-heavy tools. Backing up footage requires command-line workflows, monitoring technical phases, and manually coordinating cleanup. Archived footage is also difficult to browse beyond filenames, and there is no unified place for personal context or agent workflows.

## Product Vision & Principles

Media is a personal, cloud-backed media library with a calm Mac companion app and an agent-ready API.

- **Calm, non-technical primary UX:** Connect a camera, see clear human progress, know when it is safe to unplug, browse memories, and free camera space with confidence. Verification machinery stays invisible unless an error needs attention.
- **Zero-regret camera safety:** Camera originals are eligible for deletion only after verification against the cloud copy and catalog state.
- **Headless intelligence via API:** Durable storage, playback, catalog, annotations, and deterministic media jobs provide a foundation for external agent workflows.
- **Device- and storage-agnostic seams:** Start with DJI Pocket cameras and Cloudflare R2, while keeping ingest and blob storage replaceable.

## Target User (v1)

A single-user personal library, with clean schema boundaries to allow a second allowlisted family member later.

## Primary Surfaces

### 1. Mac Companion App

The macOS companion provides a menu bar popover, a library window, and a local sync daemon. It shows connected-camera and background-upload status, offers **Prepare to unplug**, and supports safe manual clearing and opt-in automatic freeing of camera space. The library window uses the shared web experience.

### 2. Web Library

The live library is at [https://drive.jasonkeung.com/](https://drive.jasonkeung.com/).

- **Timeline and trips:** Browse clips chronologically with thumbnails and browser playback; download full-quality originals.
- **Detail and context:** View capture date, location, camera, and media; add notes, tags, people, and timestamped callouts as those capabilities roll out.
- **Search (future):** Search transcripts, visual content, locations, people, and notes, returning playable timecoded moments.
- **Edits (future):** Browse and review agent-generated edits and export full-quality renders.

### 3. Agent and API Surface

The live API base for Media is [https://api.jasonkeung.com/api/media](https://api.jasonkeung.com/api/media). Scoped API access is the foundation for future agent workflows such as searching moments, managing annotations, and assembling edits.

## Core User Flows

### Flow A: Plug In & Offload

1. Connect a DJI Pocket camera or SD card.
2. The Mac app detects a recognized device and begins copying new items to local staging, then uploading them to cloud storage.
3. Progress is shown in plain language, including item count, transferred data, and estimated time remaining.
4. Already-backed-up items are skipped automatically.

### Flow B: Safe Unplug

1. The user can select **Prepare to unplug** while copying.
2. The app finishes the current file cleanly, stops camera reads, safely unmounts the volume, and shows **Ready to unplug**.
3. Once camera files are staged locally, the camera is safe to unplug while cloud uploads continue in the background.

### Flow C: Free Up Camera Space

1. When connected, the app shows space used and the amount safely backed up.
2. Manual clearing confirms the verified files to be removed; unverified files and new clips added mid-session are retained.
3. Opt-in auto-free is off by default, runs only for verified originals, and pauses when the user requests unplugging.

### Flow D: Browse, Annotate & Search

Open the Mac app or web library to browse the catalog, including existing archived footage adopted during Phase 1. Collections, annotations, people labels, and semantic search are planned additions.

### Flow E: Agent-Driven Edits

Future agent workflows will be able to inspect authorized media, create a declarative edit, and publish the rendered result back to the library.

## Phased Delivery

### Phase 1: Core Offload, Catalog & Calm Library — Shipped and Live

Phase 1 is shipped/live. It includes the Media web library and API, camera ingest and catalog, background media processing, and the macOS companion's safe-clearing workflow. The shipped safety behavior includes SHA-256 pre-delete verification, a two-layer camera/cloud state model, idempotent clearing, exclusive auto-free operation, and cleanup of matching DJI `.lrf`, `.thm`, and `.scr` sidecars when clearing a verified video.

### Phase 2: Semantic Search, Annotations & Full API

- Collection, annotation, and people-tagging UI and API.
- Transcription, keyframe extraction, and semantic indexing jobs.
- Natural-language search returning playable timecoded moments.
- Expanded agent-facing media tools.

### Phase 3: Edit Studio & External Agent Rendering

- A declarative edit timeline and deterministic render worker.
- Short-lived signed media access for external renderers and upload flow for completed edits.
- An Edits tab for reviewing and downloading exports.

## Non-Goals (v1)

- Multi-tenant signups, billing, or public sharing links.
- A full browser-based non-linear video editor; editing remains agent-driven with lightweight timeline review.
- Using LLM agents for deterministic transcoding or thumbnail generation.
