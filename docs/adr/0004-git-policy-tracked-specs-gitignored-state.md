---
status: accepted
---

# Git policy: tracked specs, gitignored runtime state

Within `.scratch/<feature>/`, spec files (`spec.md`) are tracked in git. Runtime state files (ticket `Status:` lines, `## Audit` sections, transient working files) are gitignored.

**Considered options:**
- *Everything tracked* — every audit event is a commit. Rejected: produces hundreds of commits per ticket, drowning real signal in noise.
- *Everything gitignored* — `.scratch/` not in git at all. Rejected: makes the "append-only audit log" requirement a fiction; clone-and-resume is impossible.
- *Tracked tickets, gitignored audit logs* (split within a ticket file) — rejected: splits one logical artifact across git boundaries.

**Consequences:**
- A fresh `git clone` of an upstream project yields specs and a clean `.scratch/` directory but no in-flight ticket state. The Orchestrator discovers active tickets via a Triage pass on resume, not via filesystem state alone.
- The L3SF repo itself uses the same `.scratch/` convention for L3SF-dev work; the same git policy applies for symmetry (L3SF's own specs tracked; L3SF's own ticket state gitignored).
- A `.gitignore` entry covering ticket `## Audit` sections and transient working files will be added at implementation time; this ADR captures the intent, the implementation handles the exact pattern.
