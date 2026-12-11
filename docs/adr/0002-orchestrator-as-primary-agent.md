---
status: superseded by ADR-0007
---

# Orchestrator as opencode primary agent

`agents/l3sf-orchestrator.md` is the opencode primary agent in every project that adopts L3SF. Opening the project boots the Orchestrator directly; no slash command or invocation step is required to start a Workflow.

**Considered options:**
- *Subagent invoked via Task tool* — rejected: adds a UX step and risks the user forgetting to invoke L3SF on incoming requests.
- *Slash command only* (e.g., `/l3sf-run`) — rejected: same forgettability problem; also makes L3SF invisible until invoked.
- *Thin-router primary agent* that boots the Orchestrator only if `.scratch/` is present — rejected: adds a layer without benefit, since per-project copy-paste already signals commitment.

**Consequences:**
- The Orchestrator's prompt (state-machine summary + decision procedure + dispatch rules) is loaded at every opencode session in L3SF projects, even when the user just wants to ask a quick question. Mitigated by keeping the prompt lean: full spec details are looked up at runtime rather than inlined.
- L3SF must coexist gracefully with opencode's default `build` / `plan` agents in projects that don't want full L3SF — but ADR-0001 already excludes this by making L3SF opt-in per project via copy-paste.
