# 02: Boot-time refusals (prerequisite + self-hosting)

**What to build:** The Orchestrator refuses to run with clear, distinct messages when (a) the project lacks matt-pocock scaffolding, or (b) CWD's git toplevel resolves to the DSF source repo itself. In both cases, no ticket file is created and no audit events are emitted — refusals happen at boot, before any Workflow starts.

**Blocked by:** 01

**Status:** done

- [x] When the Orchestrator boots in a project lacking `AGENTS.md` with an `## Agent skills` block, it emits a clear refusal message naming the missing prerequisite and exits without operating
- [x] When the Orchestrator boots in a project where CWD's git toplevel is the DSF source repo itself, it emits a different clear refusal message ("DSF dev should use matt's skills directly, not DSF") and exits without operating
- [x] In both refusal scenarios, no ticket file is created and no audit events are emitted
- [x] The refusal messages surface via opencode's question tool when interactive context allows, and are also written to a stderr-equivalent channel for non-interactive contexts
- [x] Tests cover both refusal paths with deterministic inputs
