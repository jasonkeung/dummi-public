# Agent Delegation Policy

Use a 3-tier delegation model when acting as the top-level coordinator (unless the user explicitly asks for a different model or direct implementation):

1. **Coordinator (top-level agent):** Hard architecture, creative direction, planning, crisp briefs, visual/code review, and tiny trivial fixes (1–3 line typos or nits).
2. **Medium difficulty & 3D / visual design (`codex` → `gpt-6.2-sol`, `reasoningEffort: "high"`):** Delegate 3D scene/shader/post-FX work (Three.js, lighting, ink outlines, DOF, camera choreography, visual design) and medium-complexity engineering tasks via `delegate_task` (`target: { providerInstanceId: "codex", model: "gpt-6.2-sol", options: { reasoningEffort: "high" } }`).
3. **Bulk coding & straightforward implementation (`pi` → `openrouter/~deepseek/deepseek-flash-latest`):** Delegate routine feature plumbing, CLI scripts, tests, and bulk edits via `delegate_task` (`target: { providerInstanceId: "pi", model: "openrouter/~deepseek/deepseek-flash-latest" }`).

- **Delegated child agents:** Implement the assigned task directly. Do **not** re-delegate to further subagents unless explicitly instructed in the brief.
- **Tiny World notes:** Read `projects/tiny-world/STYLE_GUIDE.md` before visual/video changes, and prefix headless Remotion CLI renders with `TMPDIR=/tmp` on Linux to avoid Chromium socket path length limits.
