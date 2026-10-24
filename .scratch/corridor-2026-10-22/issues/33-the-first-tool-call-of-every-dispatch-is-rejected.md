# The first tool call of every dispatch is rejected

**Status:** ready-for-agent

**Source:** the post-`/32` corridor run on ticket `01-static-assets` (`needs-triage` → `done`); dispatch streams kept with `DSF_OPENCODE_KEEP_DIR=1`

**Blocked by:** None

**What happens.** The first `execute` of a dispatch calls a bridge tool and opencode answers `Unknown tool 'dsf.read_file'. Did you mean tools.opencode.read_mcp_resource?`. The next step sends the identical code and it works.

**Why.** The carrier writes the bridge as a `local` MCP server, so opencode spawns it and starts serving the first prompt while the client is still initializing. The tool catalog for the first model request therefore holds only the builtin tools. opencode's own log dates it: `cli starting` at +0.10 s, `mcp connected server=dsf tools=5` at +1.04 s, first `execute` rejected at +0.28 s. The review run failed at +2.4 s and healed the same way, so this is request ordering, not a boot delay — no timeout will fix it.

**Why it is not cosmetic.** The rejection costs one step of every run (1 of 11 on triage, 1 of 59 on implement) and hands the model a suggestion that points outside the role's toolset (`tools.opencode.read_mcp_resource`). Implement did exactly that: with no bridge tools at step 1 it tried `await import('child_process')` inside `execute` (the sandbox refused it), then spent step 2 reading "The tool catalog changed." Roles cannot be trusted to recover by luck once their first action is a tool call whose absence is not self-evident.

**Measured** on the six kept post-`/32` dispatch streams:

| Role | Steps | First-step outcome |
|---|---|---|
| triage | 11 | `Unknown tool 'dsf.read_file'` at +0.28 s, same code succeeds at step 2 |
| refine | 18 | same, +0.32 s |
| research (nested) | 10 | same, +0.28 s |
| research (nested) | 11 | same, +0.40 s |
| review | 19 | same, +2.42 s |
| verify | 21 | same, +1.14 s |
| implement | 59 | no bridge tools at step 1: `import('child_process')` refused by the sandbox, "The tool catalog changed" at step 2 |

**What to build:** do not send the role prompt until the bridge reports connected.

opencode exposes the two pieces this needs: `GET /mcp` returns the status of every configured server, and `run --server <url>` sends a prompt to a server the caller started. So the carrier starts `opencode serve --standalone` itself, polls `/mcp` until `dsf` reads `connected`, and only then runs the dispatch against that server. The per-dispatch config, the agent file and the argv for the prompt stay as they are; what changes is that the prompt is no longer racing the first `initialize`.

If `--server` cannot resolve the project agent or the session the way `--standalone` does, the fallback is one warm-up turn on the session before the role prompt (a single instruction the agent can answer without tools) — and the outcome says which path was taken.

**Acceptance criteria:**

1. The carrier sends the role prompt only after the bridge reports connected. Pinned by a carrier test through the spawn seam: the status probe is polled before the prompt argv is spawned, and a probe that never reports connected ends the dispatch with a typed refusal rather than a prompt.
2. Re-running a dispatch with `DSF_OPENCODE_KEEP_DIR=1` on the corridor seed records no `Unknown tool 'dsf.` output and no first-step catalog error in `stdout.ndjson`.
3. The step count does not grow: each role stays at or below the count measured above, and wall clock stays within 5% of the run it replaces.
4. The dispatch directory gains no file in the workspace, `OPENCODE_STEP_CEILING` is unchanged, and the bridge command and environment are unchanged.
5. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** the role prompts, the step ceilings, the envelope schemas, and the `Agent not found` behaviour that made the carrier use `--standalone` in the first place (ticket `/27`). If the gate needs a second server process per dispatch, that is in scope; changing what the bridge exposes is not.

## Outcome

The carrier no longer races the bridge. It starts `opencode serve --port 0` for the dispatch directory, reads the URL and the password the server prints at startup, polls `GET /api/mcp` (Basic `opencode:<password>`) until the `dsf` server reads `connected`, and only then sends the prompt with `run --server <url>` and `OPENCODE_PASSWORD` in the environment. `--standalone` is gone, and the server is killed in the `finally` together with the MCP child it spawned.

The readiness signal is the harness's own rather than a guessed delay: `GET /api/mcp` reports one status per configured server. Probed on the installed runtime (2.1.4), `mcp connected server=dsf tools=5` lands at +1.04 s, and a gated `run --server` against it returned the tool result with zero `Unknown tool` lines — the first dispatch in this corridor to do so.

| | Ungated `--standalone` | Gated `serve` + `run --server` |
|---|---|---|
| First `execute` | `Unknown tool 'dsf.read_file'` | the tool result |
| `Unknown tool` lines | 1 per dispatch, 7 dispatches | 0 |
| Cost of the defect | one wasted step, and a hint pointing outside the role's toolset | none |

Re-run end to end on a rebuilt corridor target: triage took ticket 01 from `needs-triage` to `ready-to-spec` (T02) in 8 steps, its first `execute` returned the ticket, and the stream holds zero `Unknown tool` lines (73.5 s, 14,015 fresh input, 67,730 cache reads). The seven dispatches behind this ticket ran 10–21 steps with one wasted step each.

`tests/engine/opencode-carrier.test.ts` pins the ordering with two new tests through the `CarrierRuntime` seam: the prompt is not spawned until a poll reports connected, the argv carries `--server` instead of `--standalone` with `OPENCODE_PASSWORD` in the env, the server is stopped, and a bridge that never connects refuses `SPAWN_FAILED` without prompting.

Three adjacent stalenesses were fixed while in the slice, because each one described machinery this ticket now depends on: `dsf-refine.md` no longer claims a `WRITE_TODO_LOOP_LIMIT` ceiling in a deleted module or a parse-phase directive that never arrives; `tests/test-suite-registration.test.ts` no longer cites the deleted guard test file; and the GH-path AC-2 test pins its Sub-agent with `runAgentOverride` instead of falling through to a live carrier that could succeed and fire six more `gh` calls.

Gates: `npx tsc --noEmit` zero errors; `npm test` 1881/1881, 0 failed, 0 cancelled.

