---
status: accepted
---

# Role loops run on the opencode agent runtime; L3SF keeps the state machine

A role dispatch stops hosting its own tool loop. The engine spawns `opencode run --agent l3sf-<role>` in the role's workspace, with L3SF's tools served over the existing MCP bridge, and reads the role's envelope from a `submit_envelope` tool call instead of parsing the model's final text. `lib/engine/langgraph/typed-tool-loop.ts`, `tool-loop-guards.ts`, `context-compaction.ts`, `context-accounting.ts`, `tool-failures.ts`, `transient-retry.ts`, the six LLM subgraphs, the six agent wrappers, the corrective re-parse, and the trace flags `L3SF_TRACE_TOOL_LOOP` / `L3SF_CONTEXT_BUDGET_CHARS` were retired once every role cut over.

## Context

The role loop is hand-built: a `ToolLoopAgent` from the `ai` package, a `stopWhen` array of guards, a corrective re-parse, a message-compaction hook and a trace. It was built one defect at a time, and each defect was found by running a real corridor.

What that produced, measured:

- **Guard calibration is the recurring defect class.** The step ceiling bound on legitimate work (`corridor-2026-10-22/07`), the wall-clock budget was 1.5× the longest legitimate run (`/08`, `/14`), the error detector fired on a read (`/01`), the anti-thrash storm guard fired on a legitimate environment probe twice in run 5 and twice in run C.
- **The loop's own accounting had to be rebuilt twice.** The trace reported tokens but not their source (`/19`), then could not name a failed call (`/21`). Context compaction (`/20`) cut mean input tokens per step by 34% — a fix to a problem the loop creates by re-sending every tool result on every step.
- **Envelope production is text parsing.** The role writes JSON at the end of its turn, the engine parses it, and on failure re-prompts with a corrective section. Run B's implement ended without a commit, wrote a placeholder SHA, and the schema refused it — correct behaviour, reached through a parse failure rather than at the boundary where the value was produced.
- **Two harnesses now exist.** `l3sf tui` / `l3sf run` already spawn opencode for the operator-facing path, and the MCP bridge already serves the read-only tool set there. The engine's own loop is a second implementation of the same thing.

## Decision

### 1. The role loop is opencode's

Each role becomes an agent definition generated from its existing prompt file: the prompt's system section is the agent body, the dispatch context block is the user turn, and the role's model comes from the route in `.env`. The engine spawns:

```
opencode run --agent l3sf-<role> --model <provider/model> --format json "<user turn>"
```

`--format json` emits an ndjson event stream: `step_start`, `tool_use` (tool name, input, output, status), `step_finish` (`reason`, per-step `tokens {input, output, reasoning, cache}`, `cost`) and `text`. That stream is the trace, the cost accounting and the failure record, produced by the harness rather than maintained by L3SF.

### 1a. What the installed runtime actually requires (measured, not assumed)

Each of these was found by a run that failed, on `opencode v2.1.3`:

- **Agents are files, not config.** An `agents` map in `opencode.json` is accepted by the schema and ignored by the runtime; `--agent` then fails with `Agent not found`. The agent must be `.opencode/agents/<name>.md` inside a git project.
- **The dispatch runs in its own project directory.** The carrier creates `/tmp/l3sf-opencode-<role>-<thread>`, `git init`s it, writes the agent file and the config there, and spawns with that directory as `cwd`. The role's workspace reaches the tools through the bridge (`cwd` and `L3SF_WORKSPACE` on the MCP server), so neither the pinned checkout nor the target repo gains a file.
- **`PWD` must match `cwd`.** opencode resolves the project, and therefore the agent registry, from `PWD`. An inherited `PWD` points at the parent's project and `--agent` fails with `Agent not found` — with the agent file sitting on disk.
- **`--standalone` is required.** The shared background server caches a project's agent registry; a dispatch directory reused across runs can fail with `Agent not found` for an agent file that exists.
- **`execute` must stay allowed.** It is the code-mode entry point that exposes the MCP tools. With `execute` denied, `Ornith-1.5-35B-A3B` and `Qwen3.6-35B-A3B` both emit `<tool_call><function=l3sf_read_file>` as prose and nothing executes; with it allowed both call the tools natively. The bridge, not the permission list, is the tool boundary.
- **`--session` is dropped.** A reused L3SF thread id can resolve to a session that belongs to an earlier, deleted dispatch project; the run then fails with `Agent not found` before the model is called. A fresh session per dispatch is the correct behaviour until that is understood.
- **Tool names are prefixed.** MCP tools arrive as `<server>_<tool>` (`l3sf_read_file`). Role prompts name unprefixed tools, so the carrier appends a "Tools on this runtime" block naming the tools the harness exposes and forbidding text tool calls. Without it the model writes the call as XML.


### 2. Tools come from the MCP bridge, scoped per dispatch

The bridge (`bin/l3sf-mcp.ts`, `lib/mcp/server.ts`) gains the state-mutating tool set behind a per-dispatch scope: the dispatch passes the role, the workspace root and the ticket path in the server's environment, and the server advertises only that role's declared tools. The workspace and policy gate are the same seams the loop uses today, so the policy boundary does not move.

### 3. The envelope is a tool call, not a parsed message

`submit_envelope` takes the role's envelope schema as its input schema. The server validates it, writes it to `L3SF_ENVELOPE_OUT`, and the engine reads the file after the process exits. A malformed envelope is rejected at the call that produced it, with the schema error in the tool result, so the model corrects in its own loop. The corrective re-parse retires.

### 4. L3SF keeps what is L3SF's

Unchanged: the ticket state machine (`lib/state-machine.ts`), the audit trail and its writers, the envelope schemas, the pinned checkout, the policy gate, the corridor and its measurement. The migration changes how a role is executed, not what a transition means.

### 5. One role at a time, behind a switch

`L3SF_HARNESS=native|opencode` selects the carrier per dispatch. A role cuts over when the corridor passes it on both carriers with the same verdict, and the native path is deleted only when every role has cut over. Order: triage (10 steps, one envelope), review, verify, refine, implement, research, ci, merge (merge is deterministic and needs no model at all).

## Consequences

**Retires:** `typed-tool-loop.ts`, `tool-loop-guards.ts` and their calibration (`STEP_CEILING`, wall-clock budgets, anti-thrash limits, the write-todo loop limit), `context-compaction.ts`, `context-accounting.ts`, the corrective re-parse, and the trace flags `L3SF_TRACE_TOOL_LOOP` / `L3SF_CONTEXT_BUDGET_CHARS`.

**Stays:** `lib/engine/dispatch.ts`'s role routing and surface resolution, the subgraph state schemas used by the emit path until each role cuts over, the MCP bridge (extended), the pinned checkout, the state machine and audit.

**Risks:**

1. **A permission model replaces the guard stack.** opencode's `permissions` and `steps` are declarative, but L3SF's guards also encode *semantics* ("a tool failed three steps in a row"). The MCP server sees every call and can keep those checks; the decision to keep or drop each one belongs to the role's cutover ticket, with the corridor as evidence.
2. **Structured output is only as strict as the tool schema.** The envelope becomes a tool input, which is stricter than text parsing, but the model can still refuse to call it. A run that ends without `submit_envelope` must be a typed refusal, not a null.
4. **opencode's compaction is not L3SF's.** `/20` tuned a policy against this route. The cutover ticket measures the harness's own compaction on the same corridor before the L3SF policy is deleted.
5. **The carrier's cost was carrier-side waste, measured and then removed.** Triage on the same ticket: native 6 steps / 27,380 prompt tokens / 28.1 s. The first carrier run took 24 steps across two dispatches / 299,694 prompt tokens / 180.4 s. Three measured fixes followed: the `body_quote` check moved into `submit_envelope` (`/26`), and the guidance block given the exact code-mode call path, the top-level envelope shape, and the envelope's required fields and enums read from the validator's own schema (`/27`). The carrier then ran 5 / 5 / 7 steps and 39.8 / 39.8 / 51.5 s with zero schema rejections — at the native step count, at 1.75× the prompt volume and 1.42× the wall. A role cuts over on verdict parity *and* an accepted cost delta; triage's delta is accepted and the cutover continues in order.
6. **What the carrier cannot fix is per-step cost.** opencode's base prompt plus the guidance and schema blocks are sent on every step, and a carrier step is slower than a subgraph step. That cost is stable across runs, so it must be judged per role rather than re-litigated: a role whose native loop spends its steps on real work pays a smaller multiplier than one that spends them on envelope authoring.

**Cutover order and criterion.** A role cuts over when the corridor gives the same verdict and proposed transition on both carriers, and the measured wall-clock and prompt-volume delta is accepted and written down. Triage is first (carrier landed in `corridor-2026-10-22/25`, measured in run 8: 5 / 5 / 7 steps and 39.8 / 39.8 / 51.5 s against native 6 / 28.1 s), review second (`/28`, run 9: 22 steps / 391.0 s against native 25 / 354.6 s, same approval on the same commit), verify third (`/29`, run 10: 26 steps / 216.0 s against native 18 / 193.3 s, same `passed` verdict on the same commit, the same environment and the same seven criteria), refine fourth (`/30`, run 11: 28 steps / 405.4 s against native 16 / 285.2 s, same T06 and two specs that both carry the 18 elements). Refine brings the research phase with it, so research cuts over inside it: the bridge serves `skill_run` by running the research role as a nested carrier dispatch, and the research role's own sink is a `submit_research_artifact` tool rather than an envelope. A nested dispatch carries its own system prompt, agent file and dispatch directory, so refine's delta — 1.42× the wall clock and 2.5–3.6× the prompt volume — is larger than review's 1.10× and verify's 1.12×. That is the price of a role calling a role. Implement, the next role, inverts the pattern: 52 steps and 846.2 s against the native 66 steps and 974.9 s -- 13% less wall clock, 21% fewer steps, same verdict, equivalent implementation. The native loop re-sends the whole conversation on every step (1.56M fresh input tokens over 66 steps, about 23.6k per step); the carrier's prompt cache absorbs that (2.94M cache reads against 49k fresh input). The wall clock follows the model's work, not the bytes on the wire, so the carrier's steps get cheaper as the role's context grows. The carrier's cost rises with the role's context, and the native path's cost rises faster.


**The roles that run commands need the bridge to run them.** The bridge advertised verify's command tools before it could execute them, and the verify role answered every acceptance criterion `blocked` — a correct report of a wrong state (defect 23). The three bodies now live in `lib/engine/seams/tools.ts` and both the in-process catalog and the bridge call them, so the allowlist rules cannot drift between the two paths. A role's toolset is a promise about what the role can do, and the bridge has to be able to keep it.

## Evidence

Probed on the installed runtime (`opencode v2.1.3`, route `Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M`):

```
opencode run --model "Lemonade (hserver)/Ornith-…" --format json "Use a tool to read a.txt, then say done"

tool_use    {tool:"read", state:{status:"completed", input:{path:"…/a.txt"}, output:"Read file …\n1: hello"}}
step_finish {reason:"tool-calls", tokens:{input:23, output:52, reasoning:0, cache:{read:11447,write:0}}, cost:0}
```

`opencode run --help` confirms `--agent`, `--session`, `--model`, `--format json`, `--auto`, `--standalone`. Agent frontmatter accepts `model`, `permissions`, `steps`, `mode`, `hidden`. `opencode mcp list` shows the existing `l3sf` bridge connected.

The triage carrier ran end to end on the corridor (`corridor-2026-10-22/25`, run 7): the carrier took ticket 01 from `needs-triage` to `ready-to-spec` through `submit_envelope`, with the bridge rejecting nothing and the engine validating the envelope it wrote. The measured comparison against the native subgraph on the same ticket is in `.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 7".
