# The tool surface's refusals name the tool, and a write creates its directory

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 2)

**Blocked by:** None

**What to build:** A refused command says what the tool actually does, and a file write creates the directory the file goes in.

**Live evidence (2026-10-20, the measurement run against the todo-app's FR-3 ticket, implement dispatch, steps 14 to 17):**

```
[typed-tool-loop] step 14 text="The `public/` directory doesn't exist yet. Let me create it."
[typed-tool-loop] step 15 text="`run_command` only runs test runners. Let me use node's fs API to create
                                the `public/` directory and write the files."
[typed-tool-loop] step 16 text="I'll write a small setup script and run it with node."
[typed-tool-loop] step 17 text="The tool requires a bare test runner. Let me try just `node` with no arguments."
```

Two defects, and they compounded.

**The refusal message is the wrong tool's.** `run_command` refuses a binary with `ToolCommandRefusedError`, whose message was written for `run_tests`:

> `tool 'run_command' refused command: first token 'mkdir' is not a test runner. This tool runs the repository's test command only; allowed first tokens: node, npm, npx, …`

The message says the tool runs the repository's test command. The model believed it, and stopped using the tool for anything but a bare test runner. The model was not misreading the tool; the tool lied about itself.

**There is no way to create a directory.** `write_file` writes a file; it does not create the file's parent. `public/index.html` failed with ENOENT because `public/` did not exist, and the role's only route was to write a setup script and run it — two steps and a file on disk for a directory.

**Acceptance criteria:**

1. A refused command names the tool's own contract. The refusal says the tool runs an allowlisted binary, not that it runs the repository's test command.
2. The refusal names the binaries that are allowed, so the role can pick one.
3. A file write creates the file's parent directory when it does not exist. A role can create `public/index.html` in one call.
4. The write is still confined to the workspace. A path outside it is refused before anything is created.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The directory creation is a side effect of the write. A write that fails afterwards leaves the directory behind.
- The write still overwrites the whole file. The role clobbering a committed file is a separate problem, addressed by the prompt's guidance to use `edit_file` for a change inside a file.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `1dc5911` (fix(engine): the tool surface's refusals name the tool, and a write creates its directory (implement-tool-surface/06)). The acceptance criteria were verified against the current tree.
