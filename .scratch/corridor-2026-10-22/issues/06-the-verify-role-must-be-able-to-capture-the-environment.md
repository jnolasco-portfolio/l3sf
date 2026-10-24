# The verify role must be able to capture the environment

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/22` — the verify prompt names commands the tool can actually run; the bridge gained command tools in the same slice.


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, ticket 03 / FR-1 CLI)

**Blocked by:** None

**What to build:** The verify role can fill in the environment block its own envelope requires.

**Live evidence (2026-10-22, the T20 verify dispatch of ticket 03):** the dispatch was stopped by the anti-thrash storm detector.

```
tool-loop stopped: the role called `run_tests` 8 times in a row without anything in
between. That is not a procedure. Re-run the dispatch; if it repeats, the role is
fighting a tool it cannot use.
```

The trace shows what the role was doing:

```
step 5  run_tests,run_typecheck  "All 10 tests pass. Let me capture the environment..."
step 6  run_tests,run_tests      "All 10 tests pass. Let me confirm the exact-commit pin..."
step 7  run_tests,search_files   "The `run_tests` tool is restricted to test runners."
step 8  run_tests,run_tests      "Let me verify the git commit hash matches the pin..."
step 9  write_todo               "Let me write a small helper script to capture the git hash and OS cleanly."
step 12 write_todo               "The tool wrapper is mangling the inline script. Let me write a helper script file instead."
step 15 run_tests                "The todo tool is behaving oddly. Let me just write a helper script directly."
```

**Root shape:** the verify role's tool surface is `read_file, search_files, search_content, run_tests, run_typecheck, read_artifact, write_todo`. There is no `run_command`, and `run_tests` is restricted to test runners.

But the prompt tells the role to capture `operating_system` (`uname -s`) and `runtime_versions` (`node --version`, `npm --version`), and the envelope's schema makes `operating_system` a REQUIRED non-empty string and `runtime_versions` a required record:

```ts
operating_system: string;
runtime_versions: Record<string, string>;
```

**The role is structurally unable to produce a field its own envelope requires.** There is no `uname -s` in the workspace, and `run_tests` refuses anything that is not a test runner. The role was trying to run a command through the only tool that runs commands, and the only way it could run one is as a test runner — so it kept calling it.

**This is the 2026-10-20 sweep's finding #1, still unfixed.** The sweep said: "`run_command` is exactly the tool that answers that, and the implement role declares it. The verify role does not."

**Acceptance criteria:**

1. The verify role's tool surface includes `run_command`, so the commands its own prompt names are runnable.
2. The verify prompt says to use `run_command` for the environment commands, and says why `run_tests` cannot answer them.
3. The prompt says that `operating_system` and `runtime_versions` are required and cannot be left blank or guessed, so the role does not invent a value it could have measured.
4. The dependency lock hash stays a `null` case: no hashing tool is wired, and a `null` is a valid answer.
5. A test asserts the verify role's tool surface includes `run_command`, and that the prompt names it for the environment.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The verify role runs in the pinned checkout, and `run_command` there can write to it.** The checkout is a detached worktree, so a write would not corrupt the target — but it would produce a tree the pin does not describe, and the CI gate is not re-run after verify. The role's own instructions do not ask it to write.
- **The role also wants the git HEAD (`git rev-parse HEAD`), which `run_command` can also answer.** The pin is already in the ticket's audit, so the role can read it instead of running git; the prompt does not say so.
