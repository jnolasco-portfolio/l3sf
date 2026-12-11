---
status: superseded by ADR-0009
---

# Distribution: per-project copy-paste

L3SF is distributed as a self-contained bundle (an `agents/` folder and a `skills/` folder) that upstream users manually copy into their project's `.opencode/agents/` and `.opencode/skills/` directories. No install script, no submodule, no symlink required.

**Considered options:**
- *Global opencode config* — every project sees L3SF automatically. Rejected: leaks L3SF into projects that don't want it and complicates the cross-contamination boundary.
- *Per-project symlink* — each project's `.opencode/agents/l3sf-orchestrator.md` is a `ln -s` to L3SF source. Rejected: requires a stable L3SF source path on every developer machine.
- *Git submodule* — rejected: adds git machinery that conflicts with the "L3SF is local to one project" mental model.
- *npm package* — rejected: opencode reads agents from disk, not registries; introduces a dependency layer.

**Consequences:**
- Upstream projects accumulate L3SF-version drift unless they re-copy on each L3SF release. Acceptable for v0; an upgrade story is a future concern.
- The L3SF repo is not "imported" into other repos; it is a one-way copy.
- For L3SF development inside this repo, a `ln -s` symlink at `.opencode/agents/l3sf-orchestrator.md` is used as a dev convenience; this is internal to this repo and does not affect the distribution model for upstream users.
