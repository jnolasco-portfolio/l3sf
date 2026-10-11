# Off-Engine Skill Contract

When a DSF skill is invoked outside the `dsf run` / `dsf tui` runtime — by a generic agent harness, an alternative IDE plugin, a copy-paste distribution per ADR-0001, or any path that does not expose the engine's tool catalog — its contract is deliberately reduced. The full chain (`dsf-to-spec` → `dsf-refine` → `dsf-research`) requires engine tools the harness may not provide; the skills refuse the auto-chain rather than fabricate provenance.

## Why

Without this contract, an improvising agent hand-executes refine's procedure and substitutes ad-hoc research (npm-registry version lookups, web fetches via the host harness) for `context7_query`. The resulting `spec.md` satisfies the on-disk parser but bypasses every Engine guarantee:

- no T06 transition / `spec-awaiting-human` state, no `dsf-refine` envelope;
- no Research artifact envelope, no `regenerateAcceptanceChecklist` (ADR-0014 / 0018);
- hand-written `**Research:**` provenance line (`context7=N queries, web_search=N queries, anchors=N`) that the engine never stamped;
- unenforced `web_search` opt-in posture (`lib/engine/seams/policy-gate.ts`) — an improvising agent can reach the web through harness-native tooling without the gate ever running;
- unverified `**Source:**` chain (ADR-0018 / 0020) end-to-end.

QA / review that trusts `spec.md` presence is misled. The fix is refusal at the precondition boundary, plus an explicit contract for the off-engine branch that names what still works.

## The three skills

- **`skills/dsf-to-spec/SKILL.md`** — refuses the auto-chain (step 4) when `skill_run` is absent. Off-engine, writes `intent.md` only; does not produce `spec.md`. The Q1-B contract (grounded content where known, `TBD — to be filled by refine: <one-line question>` elsewhere) holds.
- **`skills/dsf-refine/SKILL.md`** — refuses the research phase (step 4) when `skill_run` is absent. Off-engine, does not produce `spec.md`. The research phase is skipped; if a `spec.md` is forced into existence, its `**Research:**` provenance line is either omitted or carries an explicit `context7=0, web_search=0, anchors=N` marker that names the absence.
- **`skills/dsf-research/SKILL.md`** — refuses library research (step 4) when `context7_query` is absent. Off-engine, returns `context7_id: null`, `version: null`, `surface: null` for every dependency. Never invokes `web_search` via harness-native tooling — the engine's `policy-gate.ts` opt-in posture only runs under the engine, so a web fetch made through the host harness carries no provenance stamp.

Each skill's `SKILL.md` documents the precondition check, the refusal message, and the standalone contract in its `## Preconditions` and `## Standalone contract (off-engine invocation)` sections. The Hard rules section gains a `Precondition refusal` rule.

## The correct invocation path

Off-engine invocation that needs the full chain must route through:

- `dsf run --prompt <text>` — one-shot prompt that drives a single ticket from `needs-triage` to `done` (or `wontfix`) with engine provenance.
- `dsf tui` — interactive session in the target repo; the runtime spawns `opencode` with `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` so the human-facing session sees the DSF-runtime skills.

A copy-pasted skill invocation from a generic harness cannot reproduce either path; the skills refuse rather than degrade.

## Relationship to Engine guarantees

The Engine records the provenance the skills cannot fabricate on their own:

- T06 transition (spec landed; human gate armed) — `lib/state-machine.ts`
- `dsf-refine` envelope with `refine_analysis.elements` covering all 18 sections
- `dsf-research` envelope with `external_dependencies` / `codebase_anchors` / `recommendations` / `adr_compliance`
- `**Research:** context7=N queries, web_search=N queries, anchors=N` provenance string
- `regenerateAcceptanceChecklist` (ADR-0014 / 0018) per-ticket AC checklist
- `web_search` opt-in posture via `lib/engine/seams/policy-gate.ts`

The skills cannot reproduce these guarantees off-engine. They refuse the work rather than produce an artifact that looks compliant but lacks provenance.

## See also

- `docs/adr/0017` — research phase as a sub-skill (defines the engine tools)
- `docs/adr/0020` — auto-chain `dsf-to-spec` → `dsf-refine` (defines the dependency this contract breaks off-engine)
- `docs/adr/0001` — copy-paste distribution rule (the off-engine use case this contract guards against)
- `GLOSSARY.md` — `Research artifact`, `Research phase`, `Spec probe`