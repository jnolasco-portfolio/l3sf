---
status: accepted
---

# Research phase as a sub-skill called from l3sf-refine

The `l3sf-refine` procedure gains a research phase that calls a new sub-skill, `l3sf-research`, via the engine's `skill_run` tool. `l3sf-research` produces a typed `ResearchArtifact` envelope covering external dependencies, codebase anchors, implementation recommendations, and ADR-compliance notes. The research phase runs inside `l3sf-refine` (option B1 in the planning discussion): no new state, no new dispatch entry, no new transition. Two new tools land in the engine's `TOOL_NAMES`: `context7_query` and `web_search` (the latter gated by an opt-in flag).

## Context

L3SF targets free / local LLM models with weaker training-data coverage of library APIs and weaker recency on tooling changes. Three information sources compensate:

1. **Context7** — canonical library / framework docs. Wired as `context7_query` in the engine's tool surface.
2. **Web search** — recent API changes, error lookups, "best practice in 2026" for tooling context7 does not index. Gated by an opt-in flag.
3. **Repo scan** — already available via `read_file` / `search_content`. No new wiring needed.

The research phase must:

- Not break the state machine (per ADR-0005's phase-1-main-path-only principle).
- Not duplicate refine's quality-gate role (per ADR-0014 Position D): refine never authors acceptance criteria; research never authors acceptance criteria.
- Compensate for free-model knowledge gaps with pre-computed context the implementer would otherwise spend cycles discovering.

The research phase runs **inside** refine rather than as its own dispatch because:

- Adding a new state (e.g., `needs-research`) doubles the orchestration surface for a separable decision the user does not need to control.
- Research output is consumed inline by refine; one audit trail is cleaner than two.
- Retry semantics match: if research fails, refine emits T07 with a clear reason.

## Decision

Add `l3sf-research` as a sub-skill called from `l3sf-refine` via `skill_run`. The research phase runs as a new first step in refine's procedure.

### ResearchArtifact envelope

```typescript
{
  ticket_id: string,
  feature: string,
  external_dependencies: Array<{
    name: string,
    context7_id: string | null,
    version: string | null,
    why: string,                  // 1-sentence role in this ticket
    surface: string | null,       // API surface the implementer will touch
  }>,
  codebase_anchors: Array<{
    path: string,
    role: string,                 // 1-sentence role in this ticket
    lines: string | null,         // line range, if applicable
  }>,
  recommendations: Array<{
    topic: string,
    advice: string,               // 1-3 sentences
    rationale: string,            // 1-sentence why
  }>,
  adr_compliance: Array<{
    adr_id: string,
    status: "compliant" | "violation" | "ambiguous",
    detail: string,
  }>,
}
```

### Refine's research phase (procedure step 0)

1. Read the ticket body and `## Audit` trail.
2. If the ticket carries `**Research: false**` in frontmatter (opt-out, mirrors ADR-0014's per-call opt-ins), skip research and proceed to step 1 (lift).
3. Call `skill_run('l3sf-research', { ticket_id, feature, sections: [...18 section names...] })`.
4. Validate the returned `ResearchArtifact` envelope.
5. Embed research output into the corresponding `spec.md` sections:
   - `external_dependencies` → `## External Dependencies`
   - `codebase_anchors` → `## Codebase Anchors`
   - `recommendations` → merged into `## Proposed Solution` with `_(researched)_` provenance marker
   - `adr_compliance` → merged into `## Applicable ADRs`
6. Proceed to step 1 (lift) and onward.

### New tool surface

| Tool | Description | Gated? |
|---|---|---|
| `context7_query` | Query context7 for library / framework docs | no |
| `web_search` | Web search for recent API changes, error lookups | yes (per-call opt-in) |

`web_search` is gated because web content is untrusted and may contain prompt-injection vectors. Research opts in only when context7 returns no usable docs OR the ticket's AC explicitly references web-verifiable behavior (e.g., "matches the latest published API").

### Failure modes

| Failure | Behavior |
|---|---|
| Context7 returns nothing for a library | `context7_id: null`, `surface: null`. Refine proceeds; the implementer does the API discovery. |
| Web search timeout | Research returns partial artifact; refine emits a `note` audit event. |
| Repo scan finds no anchors | `codebase_anchors: []`. Refine emits an `open_questions` entry asking whether this is greenfield work. |
| Skill registration missing | Refine emits T07 (`needs-info`) with `reason: "l3sf-research skill not registered"`. |

## Consequences

- **New tool entries** in `lib/engine/seams/tools.ts`: `context7_query`, `web_search` (with `TOOL_CATALOG` definitions and `wiredToolCatalog` closures).
- **`PolicyGate`** in `lib/engine/seams/policy-gate.ts` handles the `web_search` opt-in flag.
- **New subgraph** at `lib/engine/langgraph/subgraphs/research.ts`.
- **New prompt** at `lib/engine/langgraph/prompts/l3sf-research.md`.
- **New agent doc** at `agents/l3sf-research.md`.
- **New skill doc** at `skills/l3sf-research/SKILL.md` with `schemas.ts`.
- **`l3sf-refine`'s `RoleTooling`** in `skills/l3sf-refine/schemas.ts` adds `skill_run`.
- **No new state, no new dispatch table entries, no new transitions.** State machine is unchanged.
- **Per-section provenance markers** in spec.md gain `_(researched)_`.

## Considered alternatives

- **Research as a new dispatch (new state `needs-research`).** Rejected: doubles orchestration surface for a separable decision the user does not need to control. ADR-0005's hygiene argument.
- **Research inside `l3sf-to-spec`.** Rejected: free models skip optional procedural steps; research must run inside a guaranteed step. Conversation-only context misses library APIs the conversation never named.
- **Research with `web_search` default-on.** Rejected: web is untrusted content; opt-in per-call keeps the engine's default posture tight.
- **Research runs as a sub-agent, not a sub-skill.** Rejected: sub-skill keeps refine's envelope single; sub-agent would emit its own audit trail and reconciliation logic.

## Future

- **Web search provenance markers** may need expansion (e.g., `_(web-verified)_`, `_(web-unverified)_`).
- **Research cost cap**: research should not exceed N context7 calls + M web searches per ticket. Out of scope here.
- **Research caching**: per-ticket research artifacts could be cached for re-dispatch on T09. Out of scope here.

## Supersedes

None.