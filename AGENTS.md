# Agent Delegation Policy

- **Top-level coordinator:** Delegate all non-trivial coding and implementation work to DeepSeek Flash Latest via `delegate_task` (`target.providerInstanceId: "pi"`, `target.model: "openrouter/~deepseek/deepseek-flash-latest"`), unless the user explicitly asks for a different model or direct implementation. Keep the coordinator focused on architecture, crisp briefs, verification, and review. Small trivial fixes (e.g., 1–3 line typos or review nits) can be done directly.
- **Delegated child agents:** Implement the assigned task directly. Do **not** re-delegate to further subagents unless explicitly instructed in the brief.
- **Tiny World notes:** Read `projects/tiny-world/STYLE_GUIDE.md` before visual/video changes, and prefix headless Remotion CLI renders with `TMPDIR=/tmp` on Linux to avoid Chromium socket path length limits.
