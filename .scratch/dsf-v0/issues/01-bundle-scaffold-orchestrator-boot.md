# 01: Bundle scaffold + Orchestrator boot

**What to build:** Copying the DSF bundle into a project's opencode configuration and opening the project boots the Orchestrator as the primary agent; it announces itself and waits for input. The user can immediately start a Workflow by submitting a request.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] DSF bundle exists in this repo with `agents/` and `skills/` folders
- [ ] `agents/dsf-orchestrator.md` exists and is configured as an opencode primary agent (per `docs/adr/0002-orchestrator-as-primary-agent.md`)
- [ ] `.opencode/agents/dsf-orchestrator.md` is a `ln -s` symlink to `agents/dsf-orchestrator.md` for DSF-dev convenience (per `docs/adr/0001-distribution-copy-paste.md`)
- [ ] When opencode boots against this repo, the Orchestrator is the active primary agent
- [ ] The Orchestrator announces itself (e.g., "DSF Orchestrator booted") and waits for input
- [ ] No ticket file is created at boot; the Orchestrator only operates on user-submitted requests
