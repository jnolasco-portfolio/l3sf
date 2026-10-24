# The refine role names the spec file, and the engine hashes it

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/22` — the refine prompt names `{{SPEC_PATH}}` and the engine hashes the written spec for verification.


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, ticket 01)

**Blocked by:** None

**What to build:** A refine dispatch that writes the specification and names the file lands its T11/T06 transition, without the role having to compute a hash it has no tool to compute.

**Live evidence (2026-10-22, the corridor's first T06 refine dispatch):** the dispatch was refused.

```
{"kind":"rejection","transition_id":"","reason":"transition T06 requires an output artifact of type [specification] but none was produced"}
```

The role had written `.scratch/todo-app/spec.md` and said so. It had not produced an artifact row, and its envelope says why:

> "I cannot compute the SHA256 without a hash tool available in my tool set (the `hash_file` skill isn't registered, and I have no shell)."

**Root shape:** the refine role's tool surface is `read_file, search_files, search_content, apply_patch, write_file, skill_run, write_todo`. There is no shell and no hash tool, so it cannot compute a sha256. The prompt's artifact example asked for one anyway:

```json
"output_artifacts": [
  { "type": "specification", "artifact_id": "spec-<feature>-v1",
    "uri": ".scratch/<feature>/spec.md", "content_sha256": "<sha256 of the file just written>" }
]
```

And the canonical artifact schema requires `content_sha256`, so the role had no legal row to emit. The engine's `hydrateSpecArtifacts` already handles the OTHER legal shape — inline `content`, which it writes to disk and hashes itself — but the prompt never showed it, and shipping the whole spec inline makes the engine overwrite the file the role wrote with the role's transcription of it.

**The fix:** the role names the file it wrote, and the engine hashes that file.

**Acceptance criteria:**

1. A specification artifact may carry `artifact_id`, `type: "specification"` and `uri` with no `content_sha256` and no `created_at`.
2. The engine fills `content_sha256` from the file the `uri` names, when that file is under `.scratch/` and exists.
3. The engine does not touch a row that already carries a `content_sha256`, and does not touch a row whose `uri` is outside `.scratch/`.
4. The worker's file stays authoritative: the engine does not overwrite it, so nothing can be garbled by a transcription.
5. The other artifact types keep the canonical shape. A worker that CAN produce a hash is still required to.
6. The refine prompt's artifact example shows the row without the hash, and a hard rule says the role names the file and the engine hashes it.
7. A test drives the real CLI with a canned envelope that names a written file and carries no hash, and asserts the T06 transition is applied.
8. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **A row whose `uri` names a file that is not on disk is not filled in.** The T06 guard refuses the transition, and the refusal says the artifact was not produced. The refusal could name the missing file; it does not.
- **The hash is a provenance field.** Nothing downstream compares the spec artifact's hash against the file, so a wrong hash would not be detected. The engine computing it removes the possibility rather than adding a check.
