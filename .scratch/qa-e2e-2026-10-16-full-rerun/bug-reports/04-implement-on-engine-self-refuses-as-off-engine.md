# Bug: on-engine Implement can self-identify as off-engine and refuse (T11 → T12)

**Found during:** qa-e2e-l3sf rerun (Phase C3, first live implement dispatch), 2026-10-16
**Component:** `lib/engine/langgraph/prompts/l3sf-implement.md` (Preconditions / precondition-refusal bullet)
**Severity:** high (blocks the whole implement → CI → review → verify → merge chain live)
**Environment:** `/tmp/qa-todo-app`, `l3sf dispatch 01 --feature=todo-app`, model `Ornith-1.5-35B-A3B-GGUF-Q4_K_M`

## Symptom

Dispatch of a `ready-to-implement` ticket through the engine produced T12
(`ready-to-implement → awaiting-human-decision`) instead of T11, with this
`## Audit` reason:

```
Refused: this invocation is missing the `skill_run` tool and is not running under
the L3SF engine, so an audit-attested, CI-gated commit cannot be produced. An
un-attested commit is a security failure. Re-dispatch through the engine
invocation path (`l3sf run --prompt <text>` or `l3sf tui`).
[scope_change: Cannot execute: the `skill_run` engine-attestation tool is missing
from this invocation, so no audit-attested, CI-gated commit can be produced. …]
```

The refusal fired from *inside* the engine (`l3sf dispatch`), which always has the
engine surface. The same prompt, dispatched minutes later on ticket 12, ran a
full 40-step TDD loop without refusing — the check is a false-positive that
depends on the model's read of an ambiguous precondition.

## Root cause

`l3sf-implement.md` contains two statements that cannot both be satisfied:

- The tool allowlist (line 11): `read_file`, `search_files`, `search_content`,
  `apply_patch`, `write_file`, `run_tests`, `run_typecheck`, `inspect_git_diff`,
  `create_commit`, `write_todo` — and "Everything else is denied". `skill_run` is
  **not** in the implement surface (`skills/l3sf-implement/schemas.ts`
  `RoleTooling.tools` confirms it).
- The precondition (lines 94-96): "If `skill_run` is absent — i.e. an off-engine
  harness is invoking this prompt directly — refuse …".

An on-engine implement therefore always observes "`skill_run` absent" and, read
literally, must refuse. Whether it refuses depends on the model's interpretation.

## Impact

- T11 is unreachable for the affected run; T13, T17–T21, T26, T28 cannot be
  driven live at all.
- The refusal is converted into a *scope-change* envelope (T12), so the ticket
  parks at a human gate with a misleading claim about the harness instead of
  failing loudly.
- The same class was fixed for refine (bug 06, prompt `6e2b54e` + a deterministic
  guard). The implement prompt has no equivalent engine-path carve-out.

## Repro

1. `l3sf dispatch 01 --feature=todo-app` on a `ready-to-implement` ticket (ticket
   01 in the rerun).
2. Observe T12 plus the audit reason above.
3. Re-dispatch the same prompt on another ticket: no refusal (nondeterministic).

## Acceptance criteria

- The implement precondition is evaluated against the harness, not against the
  presence of a tool that the implement allowlist deliberately excludes.
- Under `l3sf run` / `l3sf tui` / `l3sf dispatch` / `l3sf resume`, the precondition
  can never fire — an engine-path carve-out sentence mirrors the refine one.
- Tool absence in the dispatcher's tool-less finalize turn is explicitly stated
  not to be a precondition failure.
- `tests/skills/off-engine-guard.test.ts` still passes (the off-engine refusal
  wording stays present for genuine off-engine callers).
- A deterministic guard exists so a `scope_change` envelope whose reason is an
  off-engine refusal does not silently become T12.

## Resolution

