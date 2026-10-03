---
name: dsf-research
description: Run a research phase for a refine pass: produce a typed ResearchArtifact envelope covering external dependencies, codebase anchors, implementation recommendations, and ADR-compliance notes. Called from dsf-refine via skill_run; no new state, no dispatch entry. ADR-0017.
---

# dsf-research

Run a research phase that produces a typed `ResearchArtifact` envelope for refine to embed into the spec.md. The research phase pre-computes context7 IDs, repo scan, and (when opted in) web search results that smaller models need to build correctly.

This skill is invoked by `dsf-refine` via the engine's `skill_run` tool as the first phase of refine's procedure (ADR-0017, option B1). It runs in-process; no new state, no new dispatch entry, no new transition.

## Reference docs

- `lib/refine-analysis.ts` — refine's typed `RefineAnalysis` schema; the 18 sections the research output maps onto.
- `lib/engine/seams/tools.ts` — engine tool catalog; `context7_query` and `web_search` (gated).
- `lib/engine/seams/policy-gate.ts` — `web_search` opt-in handling.
- `docs/adr/0017-research-phase-sub-skill.md` — research phase rationale.

## Tool surface

| Tool | Source | Purpose |
|---|---|---|
| `read_file` | engine (already wired) | Read repo files |
| `search_files` | engine (already wired) | Glob for files |
| `search_content` | engine (already wired) | Grep content |
| `context7_query` | engine (new in this ADR) | Library / framework docs |
| `web_search` | engine (new, gated) | Recent API changes, error lookups |

`web_search` is opt-in per call. Default behavior is context7 + repo scan.

## Procedure

### 1. Resolve inputs

Inputs from `skill_run`:

- `ticket_id` — the ticket refine is processing.
- `feature` — the feature name (matches `.scratch/<feature>/`).
- `sections` — the list of 18 spec section names refine wants grounded.

Optional inputs:

- `web_search_enabled` — boolean. Default false. Refine passes `true` when the ticket's AC references web-verifiable behavior OR when context7 returns nothing for a library.
- `research_max_results` — number. Default 5 per library. Caps the artifact size.

### 2. Read the ticket

Read the ticket body and `## Audit` trail. Identify:

- **Libraries mentioned** (from `## External Dependencies` if present, otherwise from the conversation / parent spec).
- **Functional requirements** (from `## Functional Requirements`).
- **Testing strategy** (from `## Testing Strategy`).
- **Applicable ADRs** (from `## Applicable ADRs`).

### 4. Repo scan

Use `read_file`, `search_files`, `search_content` to map the repo surface the ticket touches:

- Glob `src/**` and `lib/**` for modules named after the ticket's domain.
- Grep for the libraries' import sites.
- Read ADR files referenced in `## Applicable ADRs`.

Emit `codebase_anchors` entries:

```json
{
  "path": "src/orders/dashboard.tsx",
  "role": "Hosts the new 'Export CSV' button",
  "lines": "120-145"
}
```

If the repo scan finds nothing relevant (greenfield work), emit an empty array. Refine writes an `open_questions` entry to confirm.

### 5. Library research (context7)

For each library mentioned in the ticket, call `context7_query` to resolve:

- `context7_id` — the canonical library identifier.
- `version` — the version the ticket should target.
- `surface` — the API surface the implementer will touch (functions, classes, modules).
- `why` — 1-sentence role of this library in the ticket.

If `context7_query` returns nothing for a library, emit:

```json
{
  "name": "library-name",
  "context7_id": null,
  "version": null,
  "why": "...",
  "surface": null
}
```

Refine proceeds; the implementer does the API discovery at implementation time.

### 6. Web search (opt-in)

If `web_search_enabled` is true:

- Search for "library-name latest version 2026" per library whose context7 query returned `null` or stale.
- Search for "<error message>" lookups when the ticket's AC references error handling for a specific failure mode.
- Search for "<library> breaking change 2026" when the ticket modifies an existing usage.

Emit results as `recommendations` entries with `source_url` for traceability:

```json
{
  "topic": "Library X breaking change",
  "advice": "Method Y is deprecated since v3.2; use Z instead.",
  "rationale": "Confirmed via web search of the official changelog.",
  "source_url": "https://..."
}
```

### 7. ADR-compliance check

For each ADR listed in `## Applicable ADRs`:

- Read the ADR file.
- Check whether the ticket's `## Functional Requirements` and `## Proposed Solution` violate any decision.
- Emit:

```json
{
  "adr_id": "ADR-0016",
  "status": "compliant" | "violation" | "ambiguous",
  "detail": "..."
}
```

- `compliant` — ticket aligns with the ADR.
- `violation` — ticket explicitly contradicts the ADR; refine flags in `open_questions`.
- `ambiguous` — ticket doesn't clearly violate but reads against the ADR's intent; refine flags in `open_questions`.

### 8. Emit the envelope

Build the `ResearchArtifact` envelope:

```typescript
{
  ticket_id: string,
  feature: string,
  external_dependencies: Array<{
    name: string,
    context7_id: string | null,
    version: string | null,
    why: string,
    surface: string | null,
  }>,
  codebase_anchors: Array<{
    path: string,
    role: string,
    lines: string | null,
  }>,
  recommendations: Array<{
    topic: string,
    advice: string,
    rationale: string,
    source_url: string | null,
  }>,
  adr_compliance: Array<{
    adr_id: string,
    status: "compliant" | "violation" | "ambiguous",
    detail: string,
  }>,
}
```

## Failure modes

| Failure | Behavior |
|---|---|
| `context7_query` returns nothing for a library | `context7_id: null`, `surface: null`. Refine proceeds; the implementer does the API discovery. |
| `web_search` timeout | Research returns partial artifact; refine emits a `note` audit event. |
| Repo scan finds no anchors | `codebase_anchors: []`. Refine emits an `open_questions` entry asking whether this is greenfield work. |
| Skill registration missing | Refine emits T07 (`needs-info`) with `reason: "dsf-research skill not registered"`. |

## Hard rules

- **Never author acceptance criteria.** Refine is the AC author; research produces library IDs, codebase anchors, and recommendations — surface information only.
- **Never call `write_file`.** Research is read-only; refine owns the spec.md write.
- **Never exceed `research_max_results` per library.** Cap at 5 by default; refuse to enumerate more.
- **Never skip ADR-compliance check.** Every ticket has at least one applicable ADR (even if just ADR-0001 — "use ADR-X" is the implicit default).
- **Never store web content verbatim in the artifact.** Summarize; cite source URL for traceability.