# Bug: the qa-e2e skill's contract drifted from the engine in four places

**Found during:** qa-e2e-l3sf sweep (Phases D, G, H), 2026-12-11
**Component:** `~/.agents/skills/l3sf-qa-e2e/SKILL.md` (the sweep's own instructions)
**Severity:** low (documentation; the engine refuses safely and the sweep still completes)
**Environment:** `<L3SF_HOME>` (the L3SF repository), sweep `qa-e2e-2026-12-11`

## Symptom

Four statements in the skill no longer match the engine or the repository. Each
one cost the sweep a wrong assumption, and each is a place where the next sweep
will make the same wrong assumption.

### 1. The named benchmark directory does not exist

The skill points at `<L3SF_HOME>/.scratch/l3sf-e2e-audit-2026-09-19/` and calls
it "27 bugs from the previous run". No such directory exists in this repo. The
surviving sweeps are named `qa-e2e-<date>`; the largest full-mode one is
`.scratch/qa-e2e-2026-10-16-full-rerun` (10 bug reports), and the most recent
is `.scratch/qa-e2e-2026-10-27` (1 bug report).

Phase H's comparison command fails on the first `ls`, so the bucket counts
cannot be produced as written.

### 2. The T07 reason string is not implemented

Phase D says the source-absent trigger fires "with the reason 'ticket has no
source content to lift' in the envelope". That string does not exist in the
engine: `git grep "no source content to lift" -- lib tests docs` returns
nothing. It survives only inside this repo's own 2026-10-08 bug report, where it
is quoted as observed behavior of an older refine implementation.

The live trigger did not fire at all this sweep (see bug 01). Even if it had,
no envelope would carry that string.

### 3. G6 expects intake to leave the ticket at `needs-triage`

Phase G says to confirm G6 "by checking `l3sf status --feature=g-bridge` lists
the ticket at `needs-triage`". `l3sf intake` does not stop at `needs-triage`:
it mirrors the identity into the feature directory and runs triage inline, so
the ticket lands at `ready-to-spec`, `needs-info`, or `wontfix` before the verb
returns. When the identity file already lives under `.scratch/<feature>/issues/`,
the mirror is a second copy and triage closes it as a duplicate.

### 4. Phase B prescribes a two-step skill chain that does not exist as verbs

Phase B says to run the L3SF fork `/l3sf-to-spec` and then `/l3sf-to-tickets`.
Neither is a CLI verb — `l3sf --help` lists 17 verbs and neither name is among
them. The chain skills are host-side skills, not engine verbs, and outside
`l3sf run` / `l3sf tui` they refuse to fabricate provenance (ADR-0028). The
off-engine path that does work is the MCP bridge: `l3sf_refine` then
`l3sf_to_tickets` (Phase G).

## Expected

The skill describes the engine as it is, or points at the bridge where the
skills are not reachable.

## Impact on this sweep

None of the four changed the engine's behavior. The sweep completed all phases,
and Phase H's benchmark comparison was produced against
`qa-e2e-2026-10-16-full-rerun` with the substitution recorded in the report.

## Proposed edits

Recorded as a ticket rather than applied here: the skill lives outside the
repository, so a change to it is not covered by this repository's test suite or
review surface.
