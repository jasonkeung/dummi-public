# Personal Agent (`@jasonkeung/personal-agent`)

An owned, self-hosted personal agent orchestration platform and channel-based workspace running on **Boat (`boat.dev`) compute** and **Coolify + Postgres**.

Read [docs/vision-and-architecture.md](docs/vision-and-architecture.md) for the full product vision (replacing the split Meta Muse / OpenAI Dots experience, channel-based multi-agent & multiplayer chat, dynamic UI & live side-by-side surfaces, Boat subscription-first harnesses, T3 Code coexistence, and Cozy Commons portability).

## Architecture at a glance

- **Control plane (`server/`):** Node 24 TypeScript HTTP server serving both the API and the built PWA from one origin. Owns channels, messages, durable runs, lineage, target resolution, reconciliation, and future schedules/Web Push (everything that must stay online while Boat VMs sleep).
- **Harness runtime (`server/boat.ts`):** Narrow adapter dispatching whole turns to Boat sandboxes (`main-personal-agent`, `main-dev`, or ephemeral child boxes) via Boat's native multi-harness runner (`codex`, `claude`, `pi`, `opencode`, `antigravity`). Uses a deterministic fake harness by default in local dev/tests.
- **Web surface (`web/`):** Desktop- and mobile-friendly React 19 + Vite PWA using `@jasonkeung/design-system`, with channel navigation, thread/run stream, structured UI block rendering, and a side-panel workspace ready for collaborative docs and whiteboards.

## Quick start (local dev)

From the repository root:

```sh
npm ci
npm run dev -w @jasonkeung/personal-agent
```

Open http://localhost:5174. Vite proxies the API to the Node server on port 3030. Pick a channel and send a prompt to try the local harness. Channel documents, instructions, memory notes, runs, and messages persist under `projects/personal-agent/.data/` when using the workspace scripts.

Set `DATABASE_URL` to use PostgreSQL. The server applies pending migrations at startup. To run migrations separately, use `DATABASE_URL=… npm run migrate -w @jasonkeung/personal-agent`. With the JSON store, run one server per data directory.

To build and run the container from the repository root:

```sh
docker build -f projects/personal-agent/Dockerfile -t personal-agent .
docker run --rm -p 127.0.0.1:3030:3030 -v personal-agent-data:/app/.data personal-agent
```

Open http://localhost:3030 for the PWA. Add `-e PERSONAL_AGENT_AUTH_TOKEN` to pass an exported token to the container when exposing it beyond localhost. The PWA prompts for the token and keeps it in local storage until you sign out. Open `/#token=<URL-encoded-token>` for one-tap sign-in. The PWA clears the fragment as soon as it reads it. API clients use the `Authorization: Bearer …` header.

## Scripts

```sh
npm run dev -w @jasonkeung/personal-agent      # API server + Vite PWA dev server
npm run build -w @jasonkeung/personal-agent    # Build PWA + compile server
npm run start -w @jasonkeung/personal-agent    # Run production server (serves API + built PWA)
npm test -w @jasonkeung/personal-agent        # Run server + UI tests
npm run typecheck -w @jasonkeung/personal-agent
```

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3030` | HTTP server port |
| `HOST` | `0.0.0.0` | HTTP bind host |
| `PERSONAL_AGENT_AUTH_TOKEN` | _(unset in dev)_ | Optional bearer token gating `/api/*` (set in production) |
| `PERSONAL_AGENT_DATA_DIR` | `./.data` | Local JSON persistence path when `DATABASE_URL` is unset |
| `DATABASE_URL` | _(unset)_ | PostgreSQL connection string for runtime storage and migrations |
| `PERSONAL_AGENT_HARNESS` | `fake` | Active adapter for the two main targets (`fake` or `boat`) |
| `BOAT_API_KEY` | _(unset)_ | Boat API key required to enable Boat targets |
| `BOAT_API_URL` | `https://boat.dev/api/v1` | Boat API base URL |
| `BOAT_PERSONAL_SANDBOX_ID` | _(unset)_ | Explicit sandbox ID for `main-personal-agent` |
| `BOAT_DEV_SANDBOX_ID` | _(unset)_ | Explicit sandbox ID for `main-dev` |
| `BOAT_PERSONAL_HARNESS` | `codex` | Boat provider for the personal target |
| `BOAT_DEV_HARNESS` | `codex` | Boat provider for the development target |
| `BOAT_DEFAULT_MODEL` | _(unset)_ | Optional model override for Boat prompts |
| `BOAT_DEFAULT_REASONING_EFFORT` | _(unset)_ | Optional reasoning effort override for Boat prompts |

A Boat target also needs its sandbox ID to be enabled. Follow-up prompts continue the latest completed conversation for the channel and target when the sandbox matches. Use **New conversation** in the composer to start fresh.
