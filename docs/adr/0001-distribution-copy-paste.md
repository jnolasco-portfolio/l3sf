---
status: superseded by ADR-0009
---

# Distribution: per-project copy-paste

DSF is distributed as a self-contained bundle (an `agents/` folder and a `skills/` folder) that upstream users manually copy into their project's `.opencode/agents/` and `.opencode/skills/` directories. No install script, no submodule, no symlink required.

**Considered options:**
- *Global opencode config* — every project sees DSF automatically. Rejected: leaks DSF into projects that don't want it and complicates the cross-contamination boundary.
- *Per-project symlink* — each project's `.opencode/agents/dsf-orchestrator.md` is a `ln -s` to DSF source. Rejected: requires a stable DSF source path on every developer machine.
- *Git submodule* — rejected: adds git machinery that conflicts with the "DSF is local to one project" mental model.
- *npm package* — rejected: opencode reads agents from disk, not registries; introduces a dependency layer.

**Consequences:**
- Upstream projects accumulate DSF-version drift unless they re-copy on each DSF release. Acceptable for v0; an upgrade story is a future concern.
- The DSF repo is not "imported" into other repos; it is a one-way copy.
- For DSF development inside this repo, a `ln -s` symlink at `.opencode/agents/dsf-orchestrator.md` is used as a dev convenience; this is internal to this repo and does not affect the distribution model for upstream users.
