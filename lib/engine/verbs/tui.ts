// `l3sf tui` — wrap opencode's interactive TUI in the target repo with the
// harness env exported (ADR-0009, ticket 11). `l3sf tui` never writes
// `.scratch/` or the audit log; the canonical state remains engine-only.
// When `process.cwd()` is not in a git worktree (and `--repo` is omitted),
// the verb refuses with `not_in_git_repo` before spawning. The verb's exit
// code matches opencode's.
//
// The retired `l3sf scaffold` verb (and the `l3sf tui --scaffold` flag chain)
// was removed in the ADR-0009 amendment; the per-target docs surface is now
// written by the vendored `setup-matt-pocock-skills` skill on the adopter's
// coding CLI before the first verb runs.
import { spawn } from "node:child_process";

import { resolveL3sfHome } from "../l3sf-home.ts";
import { resolveOpencodeBinary } from "../tui-runtime.ts";
import { writeRefusal } from "../ticket-index.ts";
import {
  ensureL3sfSkillRegistration,
  ensureTargetSkillRegistration,
} from "./opencode-skill-config.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const repoPath = args.cwd;

  // Resolve the opencode binary + L3SF_HOME; both are required for the TUI
  // spawn. The TUI env carries `OPENCODE_CONFIG_DIR` so the worker sees
  // the harness's agents (E1). To make the 15 L3SF skills discoverable in a
  // target repo (where the project-level `.opencode/skills` walk finds
  // nothing), we write `<L3SF_HOME>/.opencode/opencode.json` with a `skills`
  // array pointing at <L3SF_HOME>/skills. The file is loaded by opencode
  // whenever it reads the harness's config dir (which it does because of
  // OPENCODE_CONFIG_DIR). A vanilla opencode session without `l3sf tui`
  // does not see the file and stays clean.
  let opencodeBin: string;
  try {
    opencodeBin = resolveOpencodeBinary();
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "OPENCODE_BIN_NOT_FOUND",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
  const l3sfHome = resolveL3sfHome().resolved;
  ensureL3sfSkillRegistration(l3sfHome);
  // Per-target opencode.json so the long-running opencode service picks up
  // L3SF skills in the target repo via its cwd-relative config walk. The
  // helper is idempotent: a re-run with no path change is a no-op, but if
  // $L3SF_HOME has moved since the last call the new path replaces the old.
  // `l3sf tui` deliberately does NOT touch .gitignore — that's `l3sf setup`'s
  // job (the maintainer explicitly chose the per-target config file over
  // a global symlink, ADR-0009).
  ensureTargetSkillRegistration(l3sfHome, repoPath);

  // Spawn opencode with no subcommand: `opencode` opens the TUI in cwd by
  // default. Passing `tui` as argv[0] crashes some Bun-bundled opencode
  // builds (ENOENT: chdir '<cwd>' -> 'tui' inside the binary), so we omit it.
  const child = spawn(opencodeBin, [], {
    cwd: repoPath,
    // Inherit stdin/stdout so the TUI can talk to the user's terminal
    // directly; pipe stderr so we can capture it and surface it on the
    // parent's stderr when the child exits non-zero (otherwise a failed
    // spawn looks like a raw trace with no signal of where it came from).
    stdio: ["inherit", "inherit", "pipe"],
    env: {
      ...process.env,
      OPENCODE_CONFIG_DIR: `${l3sfHome}/.opencode`,
      OPENCODE_PERMISSION: JSON.stringify({ external_directory: "allow", doom_loop: "allow" }),
    },
  });
  return await new Promise<number>((resolve) => {
    let capturedStderr = "";
    if (child.stderr) {
      child.stderr.on("data", (chunk) => {
        capturedStderr += chunk.toString();
      });
    }
    child.on("close", (code) => {
      if ((code ?? 0) !== 0 && capturedStderr.length > 0) {
        args.stderr.write(
          `l3sf tui: opencode exited with code ${code}:\n${capturedStderr}\n`,
        );
      }
      resolve(code ?? 0);
    });
    child.on("error", (err) => {
      args.stderr.write(`l3sf tui: opencode spawn failed: ${err.message}\n`);
      resolve(1);
    });
  });
};