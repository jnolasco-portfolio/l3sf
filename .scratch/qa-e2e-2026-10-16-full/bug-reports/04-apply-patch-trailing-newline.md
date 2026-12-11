# Bug: `apply_patch` forwards an unterminated diff to `git apply`, so the write is lost

**Found during:** qa-e2e-l3sf (Phase C2, live refine re-run), 2026-10-16
**Component:** `lib/engine/seams/workspace/local.ts` (`LocalWorkspace.applyPatch`)
**Severity:** medium-high
**Environment:** engine dispatch (`l3sf dispatch 13 --feature=todo-app`) on `/tmp/qa-todo-app`, `L3SF_MODEL=Ornith-1.5-35B-A3B-GGUF-Q4_K_M`

## Symptom

Ticket 13 (`ready-to-spec`, durable `spec.md` present at `.scratch/todo-app/spec.md`)
was dispatched for refine. After ~23 minutes of model calls the run landed at
`needs-info` (T07) with this reason:

```
Could not write the durable spec: apply_patch (git apply) rejects edits to the
existing untracked spec.md and accepts only new-file creation via /dev/null, so
the required single write to .scratch/todo-app/spec.md could not land. No spec
was produced; not proposing T06.
```

The final checkpoint (`todo-app-13`, `.runs/runs.db`) carries the same
diagnosis in the envelope's `agent` field:

```
spec.md edit failed only because the patch lacked a trailing newline; the probe
new-file patch succeeded precisely because it ended with one. Retrying the
frontmatter edit with an explicit trailing newline.
```

## Root cause

`applyPatch` writes the model-supplied `patch` string to a tempfile and hands it
to `git apply` verbatim:

```ts
const tmp = join(tmpdir(), `.l3sf-patch-${randomUUID()}.diff`);
await writeFile(tmp, patch.diff, "utf8");
const result = await this.run("git", ["apply", "--whitespace=nowarn", tmp]);
```

`git apply` requires the payload to end in a newline. A diff whose last line is
unterminated is rejected outright. Reproduced deterministically
(`git 2.56.0`) in a scratch repo:

| Case | Payload | Result |
|---|---|---|
| Modify an **untracked** file, diff terminated | `...\n c\n` | exit 0 — `git apply` patches untracked files fine |
| Modify an untracked file, diff **unterminated** | `...\n c` | `error: corrupt patch at p2.diff:7` (exit 128) |
| New-file diff (`--- /dev/null`) against an existing path | | `error: <path>: already exists in working directory` (exit 1) |

So the agent's stated root cause ("git apply rejects edits to untracked files")
is wrong — the untracked case works. The failure is the missing trailing
newline, which is a normal LLM emission. The seam does no normalisation, so the
diff is rejected, the write never lands, and refine proposes the terminal
`needs-info` outcome for a ticket that was fully specifiable.

## Impact

- Any agent emitting a diff without a trailing newline loses the write. The
  failure surfaces as a *terminal* T07 refusal rather than a retryable tool
  error, so the ticket leaves the pipeline instead of re-running.
- Together with bug 01 this makes a live fresh refine land on T07 with high
  probability, and the refusal reason misleads the operator about the cause.
- The 23-minute run shows the failure is expensive to discover: it costs a full
  model round-trip per attempt.

## Fix

Terminate the payload before writing the tempfile:

```ts
const diff = patch.diff.endsWith("\n") ? patch.diff : `${patch.diff}\n`;
await writeFile(tmp, diff, "utf8");
```

## Acceptance criteria

- `applyPatch` succeeds for a diff missing its trailing newline against an
  untracked target (regression test in `tests/engine/seams/workspace.test.ts`).
- Full suite and `tsc --noEmit` stay green.

## Links

- `lib/engine/seams/workspace/local.ts:156-176` (`applyPatch`)
- `lib/engine/seams/tools.ts:319-325` (`apply_patch` payload is `{ path, patch }`, forwarded verbatim)
- `lib/engine/seams/workspace.ts:39-41` (`Patch` shape; comment already notes `applyPatch` cannot create new files)
- Evidence: `.runs/runs.db` thread `todo-app-13`; `/tmp/qa-todo-app/.scratch/todo-app/issues/13-basic-greeting.md`

## Resolution

Fixed in `498a6fe` (`fix(engine): normalise apply_patch diffs to end with a
newline`). `applyPatch` terminates the payload before writing the tempfile.
Pinned by `tests/engine/seams/workspace.test.ts` → "LocalWorkspace.applyPatch:
tolerates a diff with no trailing newline (untracked target)".

**Not verified live.** A live re-dispatch of ticket 13 after this fix was not
run: the pre-fix run cost ~23 minutes of model time, and the rule for this sweep
is to re-run only where the fix's effect is not already pinned deterministically.
The failure mode itself is reproduced deterministically (see the table above), so
the fix is verified at the seam level.

## Live verification (2026-10-16)

The same `l3sf resume 01` run that reached T06 wrote the refined spec through
`apply_patch` — the operation the pre-fix run reported as impossible. The trace
shows the write succeeding after the model corrected its own hunk arithmetic:

```
[typed-tool-loop] step 3 finish=tool-calls tools=apply_patch
                  text="... Now I'll write the refined spec ..."
[typed-tool-loop] step 4 finish=length    tools=apply_patch
                  text="The patch had a structural issue in the changelog hunk. ..."
[typed-tool-loop] step 6 finish=tool-calls tools=apply_patch
[typed-tool-loop] step 7 finish=tool-calls tools=apply_patch
[typed-tool-loop] step 8 finish=tool-calls tools=apply_patch
                  text="Frontmatter applied. Now the intro line."
```

The resulting on-disk spec carries `spec_version: "3.0.0"`, `iter: "3"` — the
write landed. The model still spends several turns fighting hunk headers and hits
the `write_todo`-loop ceiling (15 steps), which is a model-quality cost, not a
correctness failure: the transition still applied.

### Residual observation (not a defect)

The model bumped the frontmatter to `spec_version: "3.0.0"` but did not add a
matching `## Changelog` entry (the newest entry is `[1.0.1]` from the Phase-B
bridge write). `mergePriorChangelog` (`lib/refine-spec.ts:483`) merges prior
entries with whatever the new body carries; it does not synthesise an entry for
the current round. So a model that omits its own entry leaves the frontmatter
version ahead of the changelog. The spec still parses and the transition is
valid. Recorded as observation O2 in the sweep report; whether the engine should
synthesise the entry or reject the mismatch is an open design question.
