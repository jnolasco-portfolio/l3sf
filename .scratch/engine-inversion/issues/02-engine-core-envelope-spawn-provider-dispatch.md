# 02: Engine core — envelope, spawn, provider, dispatch primitive

**What to build:** The four modules that make the dispatch primitive callable. After this ticket, calling `runAgent({ role, prompt, promptArgs })` from a test returns a typed envelope extracted from stdout, validated by Zod, or throws a `DispatchError` with a structured reason. No verb uses it yet — this slice proves the primitive works against a stub provider and canned envelopes. The write verbs that consume it ship in ticket 03.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `lib/engine/envelope.ts` exports `DispatchEnvelopeSchema = z.discriminatedUnion('kind', [...])` with seven variants: `triage`, `refine`, `implement`, `review`, `verify`, `merge`, `human_gate`. Each variant mirrors the analysis block currently in `lib/agent-result.ts`.
- [ ] `lib/engine/envelope.ts` exports `extractEnvelope(stdout: string) → { envelope: Envelope, raw: string } | { error: ExtractError }` that locates the LAST `<agent_result>...</agent_result>` block, parses the JSON, validates against the schema, and discards everything else
- [ ] `lib/engine/spawn.ts` exports `run({ command, args, env, idleTimeoutMs }) → Promise<SpawnResult>` using `child_process.spawn`. Captures stdout + stderr. Kills the subprocess if no stdout for `idleTimeoutMs`. Returns `{ stdout, stderr, exitCode, durationMs, killedByTimeout }`.
- [ ] `lib/engine/spawn.ts` defaults: `idleTimeoutMs = 600_000` (10 min, matching sandcastle's pattern)
- [ ] `lib/engine/providers/types.ts` exports `AgentProvider` interface (`name: string`, `spawn({ role, prompt }) → { command, args }`) and `resolveProvider(role: string) → AgentProvider`
- [ ] `lib/engine/providers/opencode.ts` implements `AgentProvider` for opencode. Binary resolution: `OPENCODE_BIN` env var → `package.json` `dsf.opencodeBin` field → `which opencode` → throws `OPENCODE_BIN_NOT_FOUND`. Spawn args: `["run", "--agent", "dsf-<role>", "--prompt", <expanded>]`
- [ ] `lib/engine/dispatch.ts` exports `runAgent({ role, prompt, promptArgs }) → Promise<Envelope>` that: (1) renders the prompt by concatenating `agents/dsf-<role>.md` + a one-line envelope instruction + the rendered context block; (2) calls `resolveProvider(role).spawn(...)`; (3) calls `spawn.run(...)`; (4) calls `extractEnvelope(stdout)`; (5) returns the typed envelope or throws `DispatchError`
- [ ] The auto-injected envelope instruction is exactly: `"When done, emit your final agent_result envelope as JSON inside <agent_result>...</agent_result> tags and exit."`
- [ ] `DispatchError` is a typed error class with `code: 'OPENCODE_BIN_NOT_FOUND' | 'SPAWN_FAILED' | 'TIMEOUT' | 'ENVELOPE_EXTRACTION_FAILED' | 'ENVELOPE_VALIDATION_FAILED'` and `reason: string`
- [ ] `lib/agent-result.ts` (existing hand-written validator) is left in place but marked deprecated; not removed yet (removal happens in ticket 06)
- [ ] `tests/engine/envelope.test.ts` covers each Zod variant with valid + invalid inputs; `tests/engine/spawn.test.ts` covers exit codes, hangs, and malformed stdout against a `node -e` mock; `tests/engine/dispatch.test.ts` covers provider resolution + prompt rendering with a stub provider
- [ ] `npm run typecheck` passes; new unit tests pass deterministically (no flake from timing — use generous idle timeouts in fixtures)
