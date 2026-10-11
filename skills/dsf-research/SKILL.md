---
name: dsf-research
description: Produce a typed ResearchArtifact for a DSF refine pass's research phase: external dependencies, codebase anchors, implementation recommendations, ADR-compliance notes. Called from dsf-refine via skill_run. ADR-0017.
---

# dsf-research

## Preconditions

Before step 4 (library research via context7), verify the current harness exposes the research tool surface this skill depends on:

- **`context7_query`** — always required to resolve `context7_id` and API surface.
- **`web_search`** — required when `web_search_enabled` is true.

If a required tool is absent, refuse with a single sentence naming the missing tool(s) and pointing at the engine invocation path (`dsf run --prompt <text>` or `dsf tui`). Do not substitute hand-research (e.g. web fetches via the host harness) for `context7_query`; the `**Research:**` provenance in the ticket must be engine-stamped to be trustworthy. See `docs/agents/off-engine-skill-contract.md`.

## Standalone contract (off-engine invocation)

When invoked outside `dsf run` / `dsf tui` — i.e. by a generic agent harness that lacks the engine tool surface — this skill's contract is deliberately reduced:

- Returns `context7_id: null`, `version: null`, `surface: null` for every dependency when `context7_query` is absent. Refine proceeds (per ADR-0017's null-result fallback); the implementer does API discovery at implementation time.
- Never invokes `web_search` via harness-native tooling. The `web_search` opt-in gate (`lib/engine/seams/policy-gate.ts`) only runs under the engine; bypassing it produces web content with no provenance stamp.
- An off-engine consumer that wants grounded research must use `dsf run --prompt` or `dsf tui`.

## Procedure

### 1. Resolve inputs

Inputs from `skill_run`:

- `ticket_id` — the ticket refine is processing.
- `feature` — the feature name (matches `.scratch/<feature>/`).
- `sections` — the list of 18 spec section names refine wants grounded.

Optional inputs:

- `web_search_enabled` — boolean. Default false. Refine passes `true` when the ticket's AC references web-verifiable behavior OR when context7 returns nothing for a library.
- `research_max_results` — number. Default 5 per library. Caps the artifact size.

Done when: all inputs resolved; defaults applied for missing optional values.

### 2. Read the ticket

Read the ticket body and `## Audit` trail. Identify:

- **Libraries mentioned** (from `## External Dependencies` if present, otherwise from the conversation / parent spec).
- **Functional requirements** (from `## Functional Requirements`).
- **Testing strategy** (from `## Testing Strategy`).
- **Applicable ADRs** (from `## Applicable ADRs`).

Done when: libraries, FRs, testing strategy, and applicable ADRs identified and captured.

### 3. Repo scan

See `lib/refine-analysis.ts` for the RefineAnalysis schema and the 18-section layout the research output feeds.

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

Done when: every touched module has a `codebase_anchors` entry; missing surface is explicit `[]` with an `open_questions` flag.

### 4. Library research (context7)

Engine tools (see `lib/engine/seams/tools.ts`): `read_file`, `search_files`, `search_content`, `context7_query` (always); `web_search` (gated by `lib/engine/seams/policy-gate.ts`). `web_search` is opt-in per call; default behavior is context7 + repo scan.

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

Done when: every named library has an `external_dependencies` entry; null results are captured explicitly, not omitted.

### 5. Web search (opt-in)

If `web_search_enabled` is false, skip to step 6.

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

Done when: every web-originated recommendation carries a `source_url`; if `web_search_enabled` is false, this step produces nothing and proceeds.

### 6. ADR-compliance check

See `docs/adr/0017-research-phase-sub-skill.md` for the research phase rationale.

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

Done when: every applicable ADR has exactly one `adr_compliance` entry with `status ∈ {compliant, violation, ambiguous}`.

### 7. Emit the envelope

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

Done when: all four sections are populated; empty arrays are explicit, never omitted; envelope returned to refine.

## Failure modes

| Failure | Behavior |
|---|---|
| `context7_query` returns nothing for a library | `context7_id: null`, `surface: null`. Refine proceeds; the implementer does the API discovery. |
| `web_search` timeout | Research returns partial artifact; refine emits a `note` audit event. |
| Repo scan finds no anchors | `codebase_anchors: []`. Refine emits an `open_questions` entry asking whether this is greenfield work. |
| Skill registration missing | Refine emits T07 (`needs-info`) with `reason: "dsf-research skill not registered"`. |
| Precondition tool absent (`context7_query` missing, or `web_search` missing while `web_search_enabled` is true) | Skill refuses with a single sentence naming the missing tool(s) and pointing at `dsf run --prompt <text>` / `dsf tui`. |

## Hard rules

- Refine is the AC author; research emits surface information only.
- Skill is read-only; refine owns the `spec.md` write.
- Cap at `research_max_results` per library; refuse to enumerate more.
- Run the ADR-compliance check for every applicable ADR, even when only ADR-0001 applies.
- Summarize; cite source URL for traceability.
- Precondition refusal: When `context7_query` is absent (or `web_search` is absent while `web_search_enabled` is true), refuse before step 4 with a single sentence naming the missing tool(s) and pointing at `dsf run --prompt <text>` / `dsf tui`. Do not hand-research; do not emit a stub envelope to keep the chain moving.