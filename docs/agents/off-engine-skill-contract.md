# Off-Engine Skill Contract

When a L3SF skill is invoked outside the `l3sf run` / `l3sf tui` runtime — by a generic agent harness, an alternative IDE plugin, a copy-paste distribution per ADR-0001, or any path that does not expose the engine's tool catalog — its contract is deliberately reduced. The full chain (`l3sf-to-spec` → `l3sf-refine` → `l3sf-research`) requires engine tools the harness may not provide; the skills refuse the auto-chain rather than fabricate provenance.

## Why

Without this contract, an improvising agent hand-executes refine's procedure and substitutes ad-hoc research (npm-registry version lookups, web fetches via the host harness) for `context7_query`. The resulting `spec.md` satisfies the on-disk parser but bypasses every Engine guarantee:

- no T06 transition / `spec-awaiting-human` state, no `l3sf-refine` envelope;
- no Research artifact envelope, no `regenerateAcceptanceChecklist` (ADR-0014 / 0018);
- hand-written `**Research:**` provenance line (`context7=N queries, web_search=N queries, anchors=N`) that the engine never stamped;
- unenforced `web_search` opt-in posture (`lib/engine/seams/policy-gate.ts`) — an improvising agent can reach the web through harness-native tooling without the gate ever running;
- unverified `**Source:**` chain (ADR-0018 / 0020) end-to-end.

QA / review that trusts `spec.md` presence is misled. The fix is refusal at the precondition boundary, plus an explicit contract for the off-engine branch that names what still works.

## The three skills

- **`skills/l3sf-to-spec/SKILL.md`** — refuses the auto-chain (step 4) when `skill_run` is absent. Off-engine, writes `intent.md` only; does not produce `spec.md`. The Q1-B contract (grounded content where known, `TBD — to be filled by refine: <one-line question>` elsewhere) holds.
- **`lib/engine/langgraph/prompts/l3sf-refine.md`** — refuses the research phase (step 4) when `skill_run` is absent. Off-engine, does not produce `spec.md`. The research phase is skipped; if a `spec.md` is forced into existence, its `**Research:**` provenance line is either omitted or carries an explicit `context7=0, web_search=0, anchors=N` marker that names the absence.
- **`lib/engine/langgraph/prompts/l3sf-research.md`** — refuses library research (step 4) when `context7_query` is absent. Off-engine, returns `context7_id: null`, `version: null`, `surface: null` for every dependency. Never invokes `web_search` via harness-native tooling — the engine's `policy-gate.ts` opt-in posture only runs under the engine, so a web fetch made through the host harness carries no provenance stamp.

Each skill's instruction surface documents the precondition check, the refusal message, and the standalone contract in its `## Preconditions` and `## Standalone contract (off-engine invocation)` sections. The Hard rules section gains a `Precondition refusal` rule. For runtime skills (triage/research/refine/implement/review/verify/merge) this is the prompt file; for chain skills (l3sf-to-spec, l3sf-refine, l3sf-research) this is their `SKILL.md` (or prompt file once consolidated).

## The correct invocation path

Off-engine invocation that needs the full chain must route through:

- `l3sf run --prompt <text>` — one-shot prompt that drives a single ticket from `needs-triage` to `done` (or `wontfix`) with engine provenance.
- `l3sf tui` — interactive session in the target repo; the runtime spawns `opencode` with `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode` so the human-facing session sees the L3SF-runtime skills.

A copy-pasted skill invocation from a generic harness cannot reproduce either path; the skills refuse rather than degrade.

## The partial read-only MCP bridge

For off-engine callers that want grounded research without routing through the Engine, L3SF ships a small MCP server (`bin/l3sf-mcp.ts`) that exposes a **read-only subset** of the engine's tool surface to any MCP-capable harness. Wiring:

- The harness's `opencode.json` gains an `mcp.l3sf` entry under `mcp` that points at the bridge:
  ```json
  {
    "mcp": {
      "l3sf": {
        "type": "local",
        "command": ["tsx", "<L3SF_HOME>/bin/l3sf-mcp.ts"]
      }
    }
  }
  ```
  `l3sf tui` and `l3sf setup` write this via `ensureL3sfSkillRegistration` / `ensureTargetSkillRegistration` (`lib/engine/verbs/opencode-skill-config.ts`); the merge preserves pre-existing `mcp.<other>`, `model`, `provider`, and `theme` keys.
- The bridge advertises exactly these MCP tools (and **no others**):

  | Tool | What it does |
  |---|---|
  | `read_file` | Read a workspace-relative file (`LocalWorkspace.readFile`). Refuses to escape the workspace root. |
  | `search_files` | Glob for files in the workspace. |
  | `search_content` | Regex search across the workspace. |
  | `context7_query` | Pass-through to `Context7Client` — same seam the engine's research subgraph uses (`lib/engine/seams/context7.ts`). |
  | `web_search` | Pass-through to `BraveSearchClient` — same seam as the engine. Gated by the policy gate's `webSearch` opt-in (mirrors `lib/engine/seams/policy-gate.ts`). Returns `BraveSearchUnavailableError` when disabled, the same refusal as the engine. |
  | `list_artifacts` | List records in the local artifact store. |
  | `read_artifact` | Read one artifact's bytes. |
  | `git_status` | Read the working-tree status of the workspace. |

- The state-mutating tools — `skill_run`, `apply_patch`, `edit_file`, `write_file`, `append_audit`, `create_commit`, `run_tests`, `run_typecheck`, `run_command`, `inspect_git_diff`, `write_todo` — are **deliberately absent**. A client that names one by hand gets a typed `ToolNotAvailable` result; no engine subgraph runs. The list of mutating tools is exported as `STATE_MUTATING_TOOL_NAMES` from `lib/mcp/server.ts`; the contract test in `tests/mcp/server.test.ts` asserts the union of `READ_ONLY_TOOL_NAMES`, `SPEC_WORKFLOW_TOOL_NAMES` and `STATE_MUTATING_TOOL_NAMES` covers every `TOOL_NAMES` entry.

### Why partial, not full

A full bridge would re-host the engine's `skill_run` and re-implement the envelope / audit / state-machine path. That is harness work, duplicates the provenance writer, and is what `l3sf tui` / `l3sf run --prompt` deliberately leave to the Engine. The partial form is cheap, safe, and addresses the highest-value off-engine pain (ungrounded research) without weakening the precondition guard.

### Relationship to the precondition guard

The MCP bridge is **compatible with** the precondition guard landed in `f7e72b8`, not a replacement. Even when a harness sees the bridge's tools, the off-engine skills still refuse the auto-chain at `skills/l3sf-to-spec/SKILL.md:Preconditions` (and `lib/engine/langgraph/prompts/l3sf-refine.md:Preconditions` / `lib/engine/langgraph/prompts/l3sf-research.md:Preconditions` analogously) — `skill_run` is the chained dispatch primitive and is not in the bridge's advertised subset. The bridge gives off-engine callers grounded research (`context7_query` + gated `web_search`); the precondition guard keeps the auto-chain on the Engine.

## Spec workflow tool set

The bridge grew a third tool set on top of `READ_ONLY_TOOL_NAMES` and `STATE_MUTATING_TOOL_NAMES`: `SPEC_WORKFLOW_TOOL_NAMES` (ADR-0028). The new tools write `spec.md` and per-ticket files off-engine without re-hosting `skill_run` or relaxing the precondition guard. The chain skills still refuse the auto-chain; the bridge is a parallel surface for the highest-value off-engine workflow (land a refined spec and tickets in one opencode session), not a back-door into the engine.

The set ships with two tools:

| Tool | What it does |
|---|---|
| `l3sf_refine` | Reads `.scratch/<feature>/intent.md`, lifts the 18 canonical sections from `SPEC_SECTION_HEADINGS` (`lib/refine-analysis.ts`), runs the research phase (context7 per `external_dependencies` bullet, brave_search when `policyGate.allow({ tool: "web_search" })` resolves to allow), and writes `.scratch/<feature>/spec.md` with the 18 sections, the `**Research:**` provenance stamp, the `**Source:**` chain pointer, and a `## Changelog` entry. The written spec parses under `lib/refine-spec.ts:parseRefineSpec` — the same parser the engine's T06 fast-forward uses. |
| `l3sf_to_tickets` | Reads `.scratch/<feature>/spec.md`, parses `## Functional Requirements` and `## User Stories`, and writes one L3SF Canonical ticket per item at `.scratch/<feature>/issues/NN-<slug>.md`, numbered from `01` in document order. Each ticket carries `**What to build:**`, `**Source:** <spec.md>`, the research provenance lines, `**Blocked by:** None (can start immediately)`, a `Status: needs-triage` line, the `- [ ]` acceptance-criteria checklist, and an empty `## Audit` anchor. When the spec groups its criteria by requirement (ADR-0031) the ticket also carries an `**Acceptance criteria:** <groupId>` pointer and its checklist is that group's criteria, rendered by the engine's own parser. Re-runs are deterministic. The tickets parse under `l3sf intake` unchanged on the next `l3sf run --prompt`. |

### Three-set partition invariant

The three sets are disjoint and partition the union of the engine's `TOOL_NAMES` and the spec-workflow set. The contract pin in `tests/mcp/server.test.ts` asserts:

- every entry in `READ_ONLY_TOOL_NAMES ∪ SPEC_WORKFLOW_TOOL_NAMES ∪ STATE_MUTATING_TOOL_NAMES` is reachable;
- every entry in `TOOL_NAMES` is in `READ_ONLY` or `STATE_MUTATING`;
- every entry in `SPEC_WORKFLOW_TOOL_NAMES` is in the advertised set;
- the advertised set does not contain any `STATE_MUTATING_TOOL_NAMES` entry.

A future change that drops a spec-workflow tool from the advertised set without removing the body, or that silently relaxes the chain-skill refusal, breaks the pin and fails the build.

### Typed errors

The spec-workflow tools raise typed errors that the bridge maps to JSON-RPC envelopes with stable `error` discriminators:

- `MissingIntent` — `.scratch/<feature>/intent.md` is absent or empty.
- `MissingSections` — `intent.md` is missing one or more of the 18 canonical section headings. The error includes the full missing-element list.
- `SpecNotFound` — `.scratch/<feature>/spec.md` is absent (only `l3sf_to_tickets`).
- `BraveSearchUnavailable` — surfaced when the policy gate allows `web_search` but the seam cannot authenticate.
- `NotYetImplemented` — surfaces a spec-workflow tool that is advertised but whose body has not yet landed (used during incremental rollout: ticket 01 advertises both tools but only wires `l3sf_refine`).

### Why this is *not* a re-host of `skill_run`

The full-bridge option (re-hosting `skill_run` and re-implementing the envelope / audit / state-machine path) was rejected in ADR-0028. The bridge here writes files and returns typed results; it does not transition engine state, does not append to `## Audit`, and does not relax the precondition guard. Tickets written by `l3sf_to_tickets` arrive at `needs-triage` and enter the canonical pipeline via `l3sf intake` — the engine's T06 / T11 / T13 transitions remain the engine's job.

### Off-engine workflow with the bridge

A user on a target repo, with the bridge wired into their opencode session, can:

1. Run `/l3sf-grill-with-docs` to sharpen the design.
2. Run `/l3sf-to-spec` (the chain skill still writes `intent.md` and refuses the auto-chain).
3. Call `l3sf_refine` (MCP) to lift `intent.md`, run the research phase, and write `spec.md`.
4. Call `l3sf_to_tickets` (MCP) to slice `spec.md` into per-ticket files.
5. Switch to `l3sf tui` (or `l3sf run --prompt`) to drive the tickets through the canonical pipeline via `l3sf intake`.

Steps 3 and 4 land in the same opencode session as steps 1 and 2. The engine's audit log and human approvals are untouched until step 5.

## Relationship to Engine guarantees

The Engine records the provenance the skills cannot fabricate on their own:

- T06 transition (spec landed; human gate armed) — `lib/state-machine.ts`
- `l3sf-refine` envelope with `refine_analysis.elements` covering all 18 sections
- `l3sf-research` envelope with `external_dependencies` / `codebase_anchors` / `recommendations` / `adr_compliance`
- `**Research:** context7=N queries, web_search=N queries, anchors=N` provenance string
- `regenerateAcceptanceChecklist` (ADR-0014 / 0018) per-ticket AC checklist
- `web_search` opt-in posture via `lib/engine/seams/policy-gate.ts`

The skills cannot reproduce these guarantees off-engine. They refuse the work rather than produce an artifact that looks compliant but lacks provenance.

## See also

- `lib/mcp/server.ts` — the partial MCP server: read-only, spec-workflow, and (absent) state-mutating tool sets.
- `lib/engine/verbs/opencode-skill-config.ts` — `ensureL3sfSkillRegistration` / `ensureTargetSkillRegistration` write the `mcp.l3sf` entry alongside the `skills` array.
- `tests/mcp/server.test.ts` — tool enumeration, context7 / web_search pass-through, `ToolNotAvailable` for non-exposed tools.
- `tests/mcp/opencode-config.test.ts` — registration preserves `mcp.github`, `model`, `provider`, `theme`; idempotent on hot paths; fails open on malformed JSON.
- `docs/adr/0017` — research phase as a sub-skill (defines the engine tools)
- `docs/adr/0020` — auto-chain `l3sf-to-spec` → `l3sf-refine` (defines the dependency this contract breaks off-engine)
- `docs/adr/0001` — copy-paste distribution rule (the off-engine use case this contract guards against)
- `GLOSSARY.md` — `Research artifact`, `Research phase`, `Spec probe`