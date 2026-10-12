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

## The partial read-only MCP bridge

For off-engine callers that want grounded research without routing through the Engine, DSF ships a small MCP server (`bin/dsf-mcp.ts`, ticket 03) that exposes the **read-only subset** of the engine's tool surface to any MCP-capable harness. Wiring:

- The harness's `opencode.json` gains an `mcp.dsf` entry under `mcp` that points at the bridge:
  ```json
  {
    "mcp": {
      "dsf": {
        "type": "local",
        "command": ["tsx", "<DSF_HOME>/bin/dsf-mcp.ts"]
      }
    }
  }
  ```
  `dsf tui` and `dsf setup` write this via `ensureDsfSkillRegistration` / `ensureTargetSkillRegistration` (`lib/engine/verbs/opencode-skill-config.ts`); the merge preserves pre-existing `mcp.<other>`, `model`, `provider`, and `theme` keys.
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

- The state-mutating tools — `skill_run`, `apply_patch`, `create_commit`, `run_tests`, `run_typecheck`, `inspect_git_diff`, `write_todo` — are **deliberately absent**. A client that names one by hand gets a typed `ToolNotAvailable` result; no engine subgraph runs. The list of mutating tools is exported as `STATE_MUTATING_TOOL_NAMES` from `lib/mcp/server.ts`; the contract test in `tests/mcp/server.test.ts` asserts the union of `READ_ONLY_TOOL_NAMES` and `STATE_MUTATING_TOOL_NAMES` covers every `TOOL_NAMES` entry.

### Why partial, not full

A full bridge would re-host the engine's `skill_run` and re-implement the envelope / audit / state-machine path. That is harness work, duplicates the provenance writer, and is what `dsf tui` / `dsf run --prompt` deliberately leave to the Engine. The partial form is cheap, safe, and addresses the highest-value off-engine pain (ungrounded research) without weakening the precondition guard.

### Relationship to the precondition guard

The MCP bridge is **compatible with** the precondition guard landed in `f7e72b8`, not a replacement. Even when a harness sees the bridge's tools, the off-engine skills still refuse the auto-chain at `skills/dsf-to-spec/SKILL.md:Preconditions` (and `dsf-refine` / `dsf-research` analogously) — `skill_run` is the chained dispatch primitive and is not in the bridge's advertised subset. The bridge gives off-engine callers grounded research (`context7_query` + gated `web_search`); the precondition guard keeps the auto-chain on the Engine.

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

- `lib/mcp/server.ts` — the partial read-only MCP server (ticket 03).
- `lib/engine/verbs/opencode-skill-config.ts` — `ensureDsfSkillRegistration` / `ensureTargetSkillRegistration` write the `mcp.dsf` entry alongside the `skills` array.
- `tests/mcp/server.test.ts` — tool enumeration, context7 / web_search pass-through, `ToolNotAvailable` for non-exposed tools.
- `tests/mcp/opencode-config.test.ts` — registration preserves `mcp.github`, `model`, `provider`, `theme`; idempotent on hot paths; fails open on malformed JSON.
- `docs/adr/0017` — research phase as a sub-skill (defines the engine tools)
- `docs/adr/0020` — auto-chain `dsf-to-spec` → `dsf-refine` (defines the dependency this contract breaks off-engine)
- `docs/adr/0001` — copy-paste distribution rule (the off-engine use case this contract guards against)
- `GLOSSARY.md` — `Research artifact`, `Research phase`, `Spec probe`