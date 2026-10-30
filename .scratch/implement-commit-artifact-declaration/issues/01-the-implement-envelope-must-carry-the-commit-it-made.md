# The implement envelope must carry the commit it made

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/harness-evaluation-opencode.md` (the 2x2 re-run, 2026-10-21)

**Blocked by:** None

**What to build:** A dispatch that lands a commit says so in the envelope. The engine refuses a T11 whose `output_artifacts[]` carries no `commit` row, and the implement prompt never tells the role that in a form it can act on — so the model sometimes lands the work and leaves the work unbound.

**Live evidence (2026-10-21, the arm A re-run against `lemonade:13305`):** one run in six landed a green commit and was then refused by the engine.

```
$ grep -E "refused|refusalCode" ab-dsf-lemonade-13305-521d055-1.log
{"kind":"refused","refusalCode":"DISPATCH_REJECTED","message":"transition T11 requires an output artifact of type [commit] but none was produced"}
```

The commit was there (`04ebd50`), the suite was green, and the transition was refused because the envelope's `output_artifacts[]` had no `commit` row. The paid work was unbound and the ticket had to be re-dispatched.

**Root shape:** the prompt mentions the artifact in three places and never as an instruction.

- Step 6 says, in a parenthetical between two references to other files: `` `output_artifacts.type: "commit"` ``.
- The envelope-rules section, which is where the frame fields and the three analysis states are spelled out, does not mention `output_artifacts` at all.
- The hard rules say "the commit you just made (`artifact_id: commit-<sha>`) is the valid row" and "the commit-record auto-derives as `commit-<sha>`" — both about the artifact's ID, and both assuming the row exists.

The engine's schema is forgiving: `RecordArtifactSchema` accepts `{type: "commit", sha: "<sha>"}` and derives `artifact_id` as `commit-<sha>`. So the model needs to emit ONE row with two fields, and the prompt never shows it that shape. A model that reads "output_artifacts.type: commit" and produces a row with the wrong field name — `url` for a commit, `content_sha256` for a record — produces a row the engine cannot join to the SHA.

**Acceptance criteria:**

1. The implement prompt states, as an instruction rather than a parenthetical, that `output_artifacts[]` carries the commit.
2. The instruction shows the literal row the engine accepts: `{"type": "commit", "sha": "<the sha create_commit returned>"}`, and says that the engine derives `artifact_id` as `commit-<sha>`.
3. The instruction says what happens without it: a T11 with no commit artifact is refused even when the commit landed, so the work is unbound.
4. The instruction is in the envelope-rules section as well as step 6, because that is where the role looks when it is filling in the envelope. A rule in one place and a reference in another is what produced the gap.
5. The prompt does not grow a second, conflicting statement of the artifact's shape. If the row's shape is stated in one place, it is stated there.
6. A test asserts the prompt carries the instruction and the literal row shape. A prompt change with no test is a prompt change that reverts.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The fix is a prompt change and the prompt is not the schema.** The envelope schema is the contract; the prompt only tells the model how to meet it. A model that ignores the instruction still produces an unbound commit, and the engine still refuses it. The engine's refusal is correct and should stay.
- **The refusal costs a re-dispatch.** The commit landed, so the work is on disk and a re-dispatch can find it in HEAD — but the re-dispatch costs a full dispatch.
- **The one-in-six rate is one observation on one server.** The re-run's other five runs declared the artifact. The rate is not established; the gap is established, because the prompt does not state the requirement.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
