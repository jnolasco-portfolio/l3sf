# The verify prompt names commands its own tool cannot run

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/22` — the verify prompt now names only commands its own tool surface can execute.


**Source:** run C's verify dispatch (`.scratch/qa-corridor-2026-10-22/run6/07-verify-traced.log`, defect 19 in `REPORT.md`)

**Blocked by:** None

**What to build:** Make the verify prompt's environment guidance agree with the `run_command` contract: the tool allowlist line includes `run_command`, every command is one allowlisted binary with its flags in `args`, and each environment field has a command that actually produces it.

**The observation.** Verify made three calls in one step and each was refused:

```
{"command":"uname -s"}        → 'uname -s' is not an allowed binary
{"command":"node --version"}  → 'node --version' is not an allowed binary
{"command":"npm --version"}   → 'npm --version' is not an allowed binary
```

The prompt caused it. Step 4 says "Record `operating_system` (`uname -s`), `runtime_versions` (`node --version`, `npm --version`), and `dependency_lock_hash` (the `sha256sum` of the project lockfile …)", and none of those three binaries is in the allowlist (`node, npm, npx, pnpm, yarn, vitest, tsc, python3`). The role did what the prompt said, passed the whole command line as the binary, and repeated the shape when refused. The same step also claims "no hashing tool is wired in this role's tool surface", which is false: `python3` and `node` are both wired, so the lock hash is computable.

The prompt's own tool allowlist line is stale in the same way: it lists `read_file, search_files, search_content, run_tests, run_typecheck, read_artifact, write_todo` and omits `run_command`, while step 4 requires it. `skills/l3sf-verify/schemas.ts` wires it.

**Acceptance criteria:**

1. `lib/engine/langgraph/prompts/l3sf-verify.md` lists `run_command` in its tool allowlist line.
2. Step 4 gives one concrete call per field, in the tool's own shape: `operating_system` from `run_command {command:"node", args:["-e","console.log(process.platform)"]}`, `runtime_versions` from the same shape for `process.version` and from `{command:"npm", args:["--version"]}`, `dependency_lock_hash` from a `python3 -c` sha256 of the lockfile.
3. Step 4 states the field contract: `command` is one allowlisted binary name, every flag and argument goes in `args`, and a command line passed as `command` is refused.
4. The prompt no longer claims a hashing tool is unavailable, and keeps `null` as the answer when no lockfile exists or the environment cannot compute it.
5. `lib/engine/seams/tools.ts` `run_command`'s description says `command` is one binary name and flags go in `args`, and `ToolBinaryRefusedError`'s message says the same.
6. Prompt pins updated or added: the verify prompt names `run_command` for the environment, names only allowlisted binaries, and shows the `command` + `args` shape. The existing pins for the null lock hash and for "`run_tests` is restricted to test runners" keep passing.
7. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.
