# Aside Browser MCP Bridge Plan (Cozy Commons)

## Goal

Give Cozy Commons agents (Boat sandboxes, Claude Code, Codex, etc.) delegated, residential-IP browser automation via **Aside Browser** running on a single always-on Windows VM (`aside-windows-vm` on `Jason Home PC`), serving a small trusted community at **$0/month** (using Aside's free local CLI instead of the $20/mo Remote Control plan).

### Why this approach

- **Residential IP + real browser:** Traffic exits from `Jason Home PC`'s home residential IP rather than a datacenter VM.
- **Portable, persistent sessions & Guard:** Agents delegate multi-step browsing to Aside (clean main-thread context, persistent cookies/logins, Guard confirmation prompts) without every sandbox needing its own browser setup or Tailscale access.
- **Zero per-sandbox plumbing:** Any agent already connected to `https://api.cozycommons.dev/mcp` gets `browser_*` tools automatically.

---

## Current State (Already Deployed)

- **Host:** `Jason Home PC` (Ubuntu 22.04, Tailscale IP `100.116.62.108`, managed via Cozy Commons Coolify `https://admin.cozycommons.dev`, server UUID `ozv9gljctfolwbmoq0dnv8kq`).
- **Windows VM:** Coolify service `aside-windows-vm` (`7c1qldgpyjlxui6ydrngohem`) in project `Dummi` → `production`.
  - Image: `dockurr/windows:latest` (`VERSION=11`, `4` vCPU, `8G` RAM, `64G` persistent `windows-storage` volume, `/dev/kvm` enabled).
  - Tailscale-only ports: `100.116.62.108:8006` (noVNC), `100.116.62.108:3389` (RDP).
  - OEM post-install hook disables Windows sleep/hibernate/monitor timeout and downloads Aside Browser.
  - Aside Browser is installed and signed in on the Windows VM.

---

## Target Architecture

```text
Any Cozy Commons User's Agent (Boat, Codex, Claude, etc.)
   │  OAuth MCP call (user_id verified by Cozy Commons)
   ▼
Cozy Commons Backend & MCP (Production VPS — api.cozycommons.dev/mcp)
   │  checks grant, maps user_id → {account, profile, permission}
   │  HTTP over Tailscale (http://100.116.62.108:8787) + Bearer secret
   ▼
aside-bridge (tiny local HTTP server on aside-windows-vm)
   │  queues jobs (max_concurrent=1..2), runs allowlisted `aside` CLI
   ▼
Aside Browser (Windows 11 VM, residential IP, persistent profiles + Guard)
```

`Production VPS` already reaches `Jason Home PC` over Tailscale (`100.116.62.108`), so no public exposure of the bridge is needed.

---

## Multi-User Design (Trusted Community on One Shared VM)

### 1. Server-Enforced Profile / Account Mapping

Cozy Commons stores a `user_id → target` mapping and **always injects** the target flags server-side (callers cannot override `--account` or `--profile`):

| Tier | Aside Flag | Isolation | Best For |
| --- | --- | --- | --- |
| Separate Aside accounts | `--account u0`, `u1`, … | Separate cookies, logins, Aside Memory, and BYOS credits | Members who sign into their own Aside account on the VM |
| Separate browser profiles | `--profile <id>` | Separate cookies/logins; shared Aside Memory | Lightweight onboarding under one Aside account |
| Unmapped fallback | `--incognito` | Ephemeral window, no saved logins or profile access | Public residential-IP browsing for any approved member |

- Keep `aside memory` restricted to the account owner/admin when sharing one Aside account.
- Gate access using Cozy Commons' existing opt-in / admin-granted pattern (similar to `/vpn`).

### 2. Concurrency & Long-Running Jobs

Browser tasks often run 30s–5m, which can exceed MCP HTTP timeouts, and concurrent browser sessions on one 8 GB VM can contend for RAM/focus:

- `aside-bridge` runs a FIFO job queue with `max_concurrent = 1` (configurable to `2`).
- `browser_exec(prompt, wait_seconds=45)` waits up to `wait_seconds` for completion:
  - If finished: returns `{status: "completed", session_id, answer}`.
  - If still queued/running: returns `{status: "queued" | "running", job_id, session_id, queue_position}` so the agent can poll `browser_status(job_id)`.
- Every job is recorded in Postgres with `user_id`; `browser_status`, `browser_resume`, and `browser_stop` enforce `WHERE user_id = auth.user_id`.

### 3. Security Guardrails

- **No arbitrary shell execution:** `aside-bridge` only invokes allowlisted `aside` subcommands (`exec --json`, `session resume`, `session stop`, `session list`) with argument arrays (no shell interpolation).
- **Permission defaults:** Non-admin users are locked to `--permission guard` (never `full-access`), and `aside repl` is not exposed to non-admin users so prompt injections cannot access the Windows filesystem.
- **Network binding:** Expose bridge port strictly on Tailscale (`100.116.62.108:8787:8787` in Coolify) and require a long random `ASIDE_BRIDGE_TOKEN` Bearer header (constant-time comparison).

---

## Components to Build

### Component A — `aside-bridge` (Windows VM)

1. Install the `aside` CLI inside the Windows VM (via Aside → Settings → Developer).
2. Add a small local HTTP server (Python FastAPI or Node) listening on `0.0.0.0:8787` inside the VM, exposed on `100.116.62.108:8787:8787` in the Coolify `aside-windows-vm` compose file.
3. Endpoints (all authenticated with `Authorization: Bearer $ASIDE_BRIDGE_TOKEN`):
   - `GET /health` — verifies local `aside` CLI + Aside Browser reachability and reports queue depth.
   - `POST /jobs` — enqueues `aside exec --json` with server-supplied `account`/`profile`/`incognito`/`permission`/`effort`/`timeout`; optionally long-polls up to `wait_seconds`.
   - `GET /jobs/{job_id}` — returns job status, `session_id`, answer, or error.
   - `POST /sessions/{session_id}/resume` — runs `aside session resume <id> <prompt>`.
   - `POST /sessions/{session_id}/stop` — runs `aside session stop <id>`.
4. Configure Windows Task Scheduler / Startup so both Aside Browser and `aside-bridge` auto-start on VM reboot.

### Component B — Cozy Commons Backend & MCP (`cozycommons/cc`)

1. **Migration (`backend/cc_mcp` or `backend/browser/`):**
   - `browser_user_profiles(user_id PK, enabled, mode, aside_account, aside_profile, allow_full_access, updated_at)`
   - `browser_jobs(id PK, user_id, bridge_job_id, session_id, status, prompt_preview, result_text, error, created_at, completed_at)`
2. **Environment variables on `Production VPS`:**
   - `ASIDE_BRIDGE_URL=http://100.116.62.108:8787`
   - `ASIDE_BRIDGE_TOKEN=<random secret>`
3. **MCP tools (`backend/cc_mcp`):**
   - `browser_exec(prompt, effort?, wait_seconds=45)`
   - `browser_status(job_id)`
   - `browser_resume(session_id, prompt, wait_seconds=45)`
   - `browser_stop(session_id)`
   - *(Admin-only optional)* `browser_memory(query)`
4. **Admin UI / endpoints:** Manage which Cozy Commons members are enabled and their assigned `aside_account` / `aside_profile` / `incognito` mode.

### Component C — VM Operational Notes & Future Upgrades

- **Resources:** Currently `4` vCPU / `8G` RAM; easy to bump to `8` vCPU / `16G` RAM in Coolify if concurrency increases.
- **Hardware WebGL (optional future upgrade):** `dockurr/windows` currently uses software WebGL (Microsoft Basic Render Driver), which is fine for 95% of sites. If strict anti-bot targets ever flag software WebGL, options are (1) VFIO passthrough of `Jason Home PC`'s NVIDIA GPU into KVM, or (2) moving Aside onto a bare-metal Windows/Mac mini host and pointing `ASIDE_BRIDGE_URL` there with zero MCP changes.

---

## Implementation Phases

1. **Phase 1 — Admin-Only MVP:**
   - Install `aside` CLI + `aside-bridge` on `aside-windows-vm`, expose `100.116.62.108:8787` in Coolify.
   - Add `browser_exec` / `browser_status` / `browser_resume` / `browser_stop` to `cozycommons/cc` MCP gated to admin user UUID.
   - Smoke-test end-to-end from a Boat sandbox (confirm residential IP + persistent session).
2. **Phase 2 — Multi-User Trusted Community:**
   - Add `browser_user_profiles` + `browser_jobs` migration, per-user profile/account injection, `--incognito` fallback (or require admin-assigned profile), and FIFO queueing.
   - Add admin controls to enable/map members.
3. **Phase 3 — Reliability:**
   - Auto-start on VM reboot, health monitoring in Cozy Commons, job timeouts and audit logs.

## Open Decisions

- [ ] For approved non-admin members without a dedicated profile: default to `--incognito` or require an admin-assigned profile?
- [ ] Start with separate browser profiles (`--profile`) under one Aside account, or separate Aside accounts (`--account u0/u1/...`) per member?
