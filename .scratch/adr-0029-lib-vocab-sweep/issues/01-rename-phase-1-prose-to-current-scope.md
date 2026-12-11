# 01: Rename feature-scope "Phase 1" prose to "current scope" per ADR-0029

**What to build:** Rename remaining feature-scope "Phase 1" references in `lib/` prose to "current scope" (and "Phase 2" references that mean deferred scope to "deferred scope") per ADR-0029 section 1, without touching:

- the pinned headings (`## Phase-1 user prompt`, `## Corrective prompt (phase-2 parse failure)`)
- identifiers (`phase1LatencyMs`, `max-phase1-latency-ms`, `TRANSITIONS_BY_FROM_SCOPE` fields, etc.)
- code behavior (no semantic changes)
- historical records (e.g. `.scratch/` bug reports, changelog sections left as historical)

**Why:** ADR-0029 disambiguates feature-scope vocabulary from the tool/parse-phase vocabulary. `d3fc61c` corrected many sites; remaining occurrences in lib/ comments/docs prose are inconsistent.

**Source:** ADR-0029, G1.2 from the ADR-0029 rename pass.

**Blocked by:** None

**Status:** done

## Changes

The following are candidates (from a prior sweep):

- `lib/engine/verbs/resume.ts`: comments saying "no Phase 1 Sub-agent", "every Phase 1 Sub-agent", "the merge gate is not a human gate in Phase 1", etc.
- `lib/engine/verbs/drive.ts`: "merge gate is not a human gate in Phase 1"
- `lib/engine/verbs/tick.ts`: "no Phase 1 human-gate transitions", "exit-criteria not enforced in Phase 1", "Phase 1 has no transition to done", "T29 only exits the done from ready-to-merge in Phase 1", "ready-to-merge → done is a Phase 1 transition"
- `lib/engine/verbs/answer-gate.ts`: "no transitions defined in Phase 1", "Phase 1 human-gate transitions", "routing table is empty for it (Phase 1 has no human-driven transitions)"
- `lib/engine/seams/repository.ts`: "Only Phase 1 operations are mocked", "Phase 1 does not call push", "push/fetch/clone are deferred (Phase 2)"
- `lib/engine/seams/dispatch-t13.ts`: "T13/T14/T16 are Phase 1 substitutes (T15 is the blocked transition; infrastructure failures route via T16)", "T16 (Phase 1 fallback) already exists"
- `lib/ci-runner.ts`, `lib/ci-classification.ts`: "Phase 1 stubs CI inline", "Phase 1 routes..."
- `lib/verify-analysis.ts`: "Phase 1 substitute for the T22"
- `lib/orchestrator-decide.ts`: multiple comments ("Phase 1 human-gate transitions", "Phase 1 admits...", etc.) — `phase1: true` field already renamed; only prose.
- `lib/refine-analysis.ts`: "Phase 1 human-gate transitions"
- `lib/state-machine.ts`: guard strings at 267/339 mention "Phase 1 also routes..."
- `bin/l3sf-coverage.ts`: already touched (header changed)

This is prose-only. Preserve historical text and do not touch pinned headings or `.scratch/` historical files.

## Acceptance

- `grep -rn "\bPhase 1\b" lib bin | grep -v __tests__ | grep -v ".scratch"` shows no feature-scope "Phase 1" references (exceptions: only if unambiguous execution-phase in context where ADR-0029 §4 permits; otherwise rename)
- `grep -rn "\bPhase 2\b" lib bin | grep -v __tests__ | grep -v ".scratch"` — only allowed where they genuinely mean deferred scope roadmap (ADR-0006 future-work language already addressed; apply consistently)
- All tests pass, typecheck passes.
- No code behavior changes.

## Comments
> *Follow-up from ADR-0029 rename pass (commits fd04c12, 8087c30, 96ea9d3).*

## Audit

### Reconcile (2026-10-29)

Implemented. Zero feature-scope `Phase 1` / `Phase 2` prose remains in `lib/`; the pinned `## Phase-1 user prompt` and `## Corrective prompt (phase-2 parse failure)` headings and the `phase1*` identifiers are untouched, as the ticket requires.
