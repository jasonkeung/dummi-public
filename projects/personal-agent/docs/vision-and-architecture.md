# Personal Agent Platform — Vision & Architecture

> **Status:** v0 Design & Foundation  
> **Home:** `projects/personal-agent` in `jasonkeung/jasonkeung` (designed for clean future portability to Cozy Commons)

## 1. Product Vision

Today, the personal-agent experience is fragmented across proprietary hosted assistants like **Meta Muse** and **OpenAI Dots**: each traps your personal context, tools, browser, and notifications inside a vendor's cloud, locks you to one provider/harness, and limits how you can collaborate with agents or other people.

**Personal Agent** is an owned, self-hosted, moldable orchestration platform for personal agents running on **Boat (`boat.dev`) compute**—conceptually similar to **Warp Factories**, but built for personal life, research, operations, and multi-agent collaboration rather than strictly CI/SDLC pipelines.

### What we are building toward

1. **A single personal UX surface we own (Desktop + Mobile PWA → future native iOS)**
   - A responsive, channel-based collaborative workspace (think Slack / Vercel Board) where you can talk to your personal agent(s), inspect live runs, approve sensitive actions, and receive **push notifications** on phone and laptop even while every Boat VM is asleep.
   - Built first inside the `jasonkeung` monorepo (sharing `@jasonkeung/design-system`), with clean boundaries so it can later be ported or extracted into **Cozy Commons**.

2. **Channel-based multi-agent & multiplayer collaboration**
   - **Channels & threads:** Organize personal domains, projects, and recurring routines into channels (`#inbox`, `#daily`, `#research`, `#trips`, etc.).
   - **Agent-to-agent coordination:** Multiple agents—potentially running on *different harnesses*—can participate in the same channel, hand off work, spawn bounded child runs, and post progress back to the channel.
   - **Multiplayer with friends:** Invite friends into specific channels so humans and agents collaborate together in one thread (e.g., trip planning, group logistics, shared research) with explicit per-channel permissions.
   - **Dynamic UI responses:** Agents aren't limited to plain markdown text; runs can emit typed UI blocks/cards (approvals, checklists, forms, comparisons, status cards) rendered natively in the web surface.
   - **Live side-by-side collaborative surfaces:** Threads can attach an interactive workspace pane right next to the chat—such as a live collaborative document, structured tracker, or whiteboard—that both humans and agents read and update in real time.

3. **Multi-harness execution on Boat compute using existing subscriptions**
   - **Subscription-first:** Run whole agent turns on **Boat sandboxes** using configured personal subscriptions (starting with **Codex + ChatGPT subscription** via Boat's credential profiles/proxy), avoiding heavy pay-per-token API bills for everyday personal work.
   - **Any harness when needed:** Boat natively executes `codex`, `claude`, `pi`, `opencode`, `antigravity`, and others via `boat prompt` / `steer` / `interrupt` / `events` / `conversations`.
     - *Credential policy note:* **Codex (ChatGPT subscription)** is the default unattended personal harness. **Antigravity (Google)** is supported for interactive work or opt-in metered/API-key unattended workers, respecting Google/Boat guidance against consumer sign-in for unattended background loops.
   - **Clean coexistence with T3 Code:** We love **T3 Code** for interactive software engineering on phone and laptop and intentionally do **not** rebuild T3 Code's diff/git/worktree coding UI here. Instead:
     - `personal-agent` owns personal capabilities T3 Code doesn't (push notifications, channels, memory, schedules, multiplayer, dynamic/collaborative surfaces, and cross-box fleet orchestration).
     - `personal-agent` exposes a single authorized **Run API** (and later a thin **MCP wrapper**) so **T3 Code** can submit, inspect, steer, and cancel multi-harness Boat runs—and personal agents can dispatch coding tasks to `main-dev` or isolated child Boat boxes.

4. **Custom triggers, tools, and moldability**
   - **Custom triggers & integrations:** Beyond chatting in the web UI, runs can be triggered by schedules/reminders, webhooks, email/calendar/messaging bridges, or external MCP/API callers.
   - **Tools you control:** Personal tools, memory notes, and permissions are owned by the control plane—not locked in a vendor black box.
   - **Moldable at two levels:**
     - *Runtime-moldable (instant, no deploy):* Instructions, memory notes, channel prompts, allowed targets, and schedules live in Postgres and can be edited by both you (in the PWA) and authorized agents (via API).
     - *Code-moldable (durable evolution):* Because the entire platform is a compact TypeScript project in `jasonkeung`, you and your coding agents can add new dynamic UI widgets, side-panel surfaces, triggers, and integrations via normal PRs + Coolify deploy.

---

## 2. Core Architectural Decision: Why Boat-Native Control Plane (without Eve in v0)

We evaluated **OpenClaw**, **Hermes Agent**, and **Vercel Eve (`eve@1.9.0`)** before committing to this design:

- **OpenClaw** has broad chat connectors and ACP plumbing, but carries heavy first-gen monolithic gateway bloat, a wide security attack surface, and polling-era patterns.
- **Hermes Agent** has a sharp single-agent self-improving loop, but isn't designed as a multiplayer, multi-harness channel control plane.
- **Vercel Eve (`eve@1.9.0`)** has strong ideas (durable workflows, approvals, MCP/A2A), **but** two concrete realities made it the wrong v0 core:
  1. `eve@1.9.0`'s ChatGPT subscription transport (`chatgpt()`) is local-dev only (`eve deploy` blocks it), so a self-hosted Eve outer loop on Coolify would still require paid API inference.
  2. Self-hosted Eve still leaves you building Postgres-backed personal memory, a dynamic reminder clock, and non-Vercel self-modification—while `@asciidev/eve-box@0.1.6` targets an incompatible `eve@^0.11.2` sandbox API.
- **Meanwhile, Boat itself already *is* the multi-harness agent runtime** (`prompt`, `steer`, `interrupt`, `events`, `conversations`, `fork`, `resume`, `host`, `webhook`, `ai` credential proxying).

**Decision:** Build a thin, ownable **Node 24 + React 19 TypeScript control plane** deployed on **always-on Coolify + Postgres**, and dispatch whole agent turns to **Boat sandboxes**. If a future workflow ever genuinely benefits from Eve's durable approvals or A2A protocol, Eve can plug in cleanly as *one target adapter* behind the same `Run` abstraction.

### Why TypeScript (Node 24 + React 19) over Python

- **One language across real-time control plane + dynamic UI + collaborative surfaces:** SSE/WebSocket streaming, typed dynamic UI cards, and future live CRDT whiteboards/docs (Yjs / Tldraw / BlockNote) are all TypeScript-native. Sharing exact types and schemas between server events and React eliminates drift.
- **I/O-bound orchestration workload:** Concurrent HTTP streams, Postgres transactions, Web Push, and Boat API calls fit Node 24's event loop cleanly with low memory overhead.
- **Ecosystem & Cozy Commons alignment:** Boat's HTTP/TS SDK, official MCP TS SDK, Web Push, and `@jasonkeung/design-system` are first-class in TypeScript, making an eventual port into Cozy Commons straightforward.
- **Python still runs where it shines:** Any ML, media, or data-heavy worker runs inside isolated **Boat sandboxes** invoked by the TS control plane.

---

## 3. System Topology

```text
  Desktop / Mobile PWA (+ Web Push) ──┐
  T3 Code (scoped API / MCP tool) ────┼──▶ Always-On Control Plane (Coolify + Postgres)
  Schedules / Webhooks / Integrations ┘      • Channels, messages, dynamic UI blocks, surfaces
  Running Agents (child run requests) ┘      • Durable Runs, lineage, idempotent dispatch & recovery
                                             • Memory notes, editable instructions, due-time clock
                                             • Target & harness policy (box resolution, depth limits)
                                             • Web Push outbox (fires even while all VMs sleep)
                                                             │
                                             Boat HTTP API / SDK (wake, prompt, steer, events)
                                        ┌────────────────────┼────────────────────┐
                                        ▼                    ▼                    ▼
                             main-personal-agent         main-dev        Ephemeral Child Box
                            (default Codex / sub)    (explicit coding)  (parallel / isolated)
```

### Responsibilities by component

| Component | Always on? | Responsibility |
| --- | --- | --- |
| **Coolify + Postgres Control Plane** | Yes | Serves the authenticated PWA + HTTP API from one origin; persists channels, messages, runs, parent→child lineage, memory notes, editable instructions, and schedules; sends Web Push notifications; wakes Boat boxes on demand; reconciles Boat prompt state across crashes/restarts. |
| **`main-personal-agent` (Boat VM)** | On-demand (sleeps when idle) | Default personal execution box. Explicitly pinned sandbox ID; woken on demand for personal runs, resumed into the right conversation, allowed to auto-stop when idle. Durable personal state lives in Postgres so the VM is always replaceable. |
| **`main-dev` (Boat VM)** | Interactive / on-demand | Primary coding box (where T3 Code runs). Targeted only when explicitly requested for repo/coding tasks. |
| **Ephemeral Child Boat Boxes** | Per-run TTL | Allocated for parallel or isolated child runs from a clean environment/template (not forked blindly from personal state unless requested), bounded by TTL and concurrency/depth caps, then stopped/cleaned up. |

### Key reliability invariant: crash-safe Boat dispatch

The most important failure mode to design for from day one is **Coolify crashing after Boat accepts a prompt but before Postgres records the returned `promptId`/`conversationId`**:

1. Persist the run + dispatch attempt (with an opaque correlation marker and client idempotency key) to Postgres **before** calling Boat.
2. Persist all three remote identifiers returned by Boat (`sandboxId`, `conversationId`, `promptId`).
3. Always pass `conversationId` on `steer`, `interrupt`, and `events` calls (bare `interrupt` can stop every conversation on a box).
4. On worker restart, reconcile any `dispatching` run against observable Boat conversation history; if uncertain, mark it `indeterminate` for explicit resolution rather than blindly replaying a personal action twice.

---

## 4. Core Domain Abstractions (Designed to Grow)

1. **Channel & Thread (`channels`, `messages`)**
   - Slack/Board-style spaces where humans and agents converse.
   - Messages carry both markdown content and optional structured **UI blocks** (v0 renders status/cards; later supports interactive forms, approvals, and custom dynamic UI renderers).
   - Channels can attach **collaborative surfaces** (e.g., side-by-side live doc or whiteboard panel) linked to the channel/thread state.
2. **Run (`runs`, `run_events`)**
   - The single execution primitive shared by the PWA, T3 Code, schedules, webhooks, and child agent delegation.
   - Fields: `id`, `channelId`, `parentRunId`, `ownerId`, `idempotencyKey`, `targetId`, `harness`, `status` (`queued` | `dispatching` | `running` | `completed` | `failed` | `cancelled` | `indeterminate`), `input`, `output`, `remoteRun` (`sandboxId`, `conversationId`, `promptId`), `depth`, timestamps.
3. **Target (`targets`)**
   - Server-resolved logical execution targets (e.g., `main-personal-agent`, `main-dev`, `ephemeral-worker`, `fake-local`) mapping logical names to allowed Boat sandbox IDs/templates, harnesses, credential profiles, and concurrency/depth policies. Callers never bypass server policy.
4. **Harness Adapter (`HarnessAdapter`)**
   - Narrow interface: `ensureReady(target)`, `submit(target, input)`, `status(remoteRun)`, `events(remoteRun, cursor)`, `steer(remoteRun, message)`, `interrupt(remoteRun)`.
   - v0 ships a deterministic `FakeHarnessAdapter` (for instant local dev & CI) alongside the typed `BoatHarnessAdapter` skeleton ready for Milestone 2 wiring.
5. **Memory, Instructions & Schedules (Milestone 3)**
   - Versioned owner/channel-scoped memory notes, editable runtime instructions, a Postgres due-time schedule table with unique occurrence IDs, and a Web Push outbox.

---

## 5. Roadmap & Milestones

| Milestone | Scope | Acceptance Bar |
| --- | --- | --- |
| **M1 — Runnable Bones (this branch)** | Workspace `@jasonkeung/personal-agent`, docs, Postgres migration `001_initial.sql`, local zero-config dev store, durable Run + Channel API, `FakeHarnessAdapter` + narrow `BoatHarnessAdapter` contract, responsive desktop/mobile PWA shell (`@jasonkeung/design-system`, manifest, service worker, channel sidebar, thread view, live side-surface panel placeholder), `Dockerfile`, tests. | `npm run dev -w @jasonkeung/personal-agent` opens the responsive channel PWA, submits a run to the deterministic harness, streams/displays structured run results, survives server restart, and passes tests + production build (`/healthz` + static PWA). |
| **M2 — First Real Boat Subscription Run** | Wire `BoatHarnessAdapter` to Boat's HTTP API against `main-personal-agent` (Codex + ChatGPT subscription profile), persist `sandboxId`/`conversationId`/`promptId`, targeted `steer`/`interrupt`, and restart reconciliation. | Submit a real task from phone/laptop to `main-personal-agent`, steer/cancel cleanly by `conversationId`, and recover run state after restarting the server. |
| **M3 — Personal Utility & Notifications** | Editable instructions & memory notes, due-time schedules + plain reminders, Web Push delivery (including iOS Home Screen PWA), deep-linking notifications directly to the channel/run. | With the PWA closed and Boat boxes stopped, a plain reminder fires via Web Push; separately, a scheduled agent task wakes `main-personal-agent` and posts its result to the channel. |
| **M4 — Multi-Harness Fleet & T3 Bridge** | Scoped API tokens + thin MCP server for T3 Code, agent-to-agent channel routing, bounded child run spawning across Boat boxes with lineage/depth/TTL cleanup. | T3 Code submits a run via MCP; a personal run spawns a bounded child run on a separate Boat box, posts back to the channel, and reaps child compute cleanly. |
| **M5 — Dynamic UI, Collaborative Surfaces & Multiplayer** | Typed dynamic UI card registry, live side-by-side doc/whiteboard pane (CRDT-backed), channel invites/permissions for friends, and packaging/porting path into **Cozy Commons**. | Two people + two agents collaborate in one channel with a shared live document/whiteboard beside the thread. |

---

## 6. Cozy Commons Portability Guidelines

To keep a future port from `jasonkeung` into **Cozy Commons** painless:
- Keep all `personal-agent` domain logic, SQL migrations, HTTP routes, and React views self-contained inside `projects/personal-agent/`.
- Keep auth behind a clean `AuthProvider` boundary (simple bearer/session token in `jasonkeung` now; drop-in Cozy Commons user/invite auth later).
- Keep UI controls strictly on `@jasonkeung/design-system` (UI SDK primitives) so theming/tokens transfer cleanly.
- Scope channels, runs, memory, and targets by `ownerId` / `workspaceId` in the schema from `001_initial.sql` onward so multi-user channels and friend invites don't require a schema rewrite.
