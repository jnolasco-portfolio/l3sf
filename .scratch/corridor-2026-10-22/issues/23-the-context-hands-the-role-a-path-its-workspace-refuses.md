# The dispatch context hands the role a path its own workspace refuses

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/23` — contract paths are now rendered relative to the role's workspace root.


**Source:** run C's verify dispatch (`.scratch/qa-corridor-2026-10-22/run6/07-verify-traced.log`, defect 20 in `REPORT.md`)

**Blocked by:** None

**What to build:** The dispatch context block renders `ticket_path` and `spec_path` relative to the workspace root the role runs in, and says so, instead of emitting absolute paths under the target repository.

**The observation.** Verify ran in the exact-commit checkout `/tmp/l3sf-pinned-1e5bb518abac-10b1b18b`. Its prompt carried `- ticket_path: /tmp/qa-todo-app/.scratch/todo-app/issues/01-static-assets.md`, and both `read_file` calls on absolute target paths were refused:

```
workspace escape denied: '/tmp/qa-todo-app/.scratch/todo-app/issues/01-static-assets.md'
resolves outside workspace root '/tmp/l3sf-pinned-1e5bb518abac-10b1b18b'
```

The role recovered by searching the checkout for the files it had just been told to read, which cost steps and taught it to distrust the prompt.

Every role prompt documents the path as `.scratch/<feature>/issues/<NN>-<slug>.md` — relative. The renderer was the half that disagreed. The pinned checkout already overlays `.scratch/`, so a relative path resolves to the live ticket and spec; no copy step is needed.

**Acceptance criteria:**

1. `renderPromptArgs({ ticket, feature, root })` renders `ticket_path` relative to `root` when the ticket lives inside it, and leaves it absolute when it does not.
2. The block carries `spec_path` as `.scratch/<feature>/spec.md` — a line the prompts' "Inputs you will receive" sections promise and the renderer never emitted.
3. The block states that the paths are relative to the workspace root and are to be passed to `read_file` as given.
4. The dispatch verb passes the repository root, so every role gets the same relative rendering.
5. Unit tests cover: relative rendering, the outside-root fallback, the spec path, the no-root pass-through, and the guidance line.
6. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** changing the pinned checkout's overlay, and changing what `append_audit` receives. The audit writer takes the ticket path from the dispatch input, not from the prompt text.
