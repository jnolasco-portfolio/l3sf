#!/usr/bin/env node
import { resolveGitToplevel } from "./git-toplevel.ts";
import { readIssueTrackerMdContent } from "./boot-check-io.ts";
import { evaluateBoot } from "./boot-check.ts";
import type { BootCheckResult } from "./boot-check.ts";

const NOT_IN_GIT_REPO_MESSAGE =
  "Refusing to boot: this directory is not inside a git repository. " +
  "L3SF requires a git-managed target so the workflow can be reviewed " +
  "through normal git tooling. Initialize a git repo (e.g. 'git init'), " +
  "commit the target, and retry.";

async function main(): Promise<void> {
  const cwdArg = process.argv[2];
  const cwd = cwdArg !== undefined && cwdArg !== "" ? cwdArg : process.cwd();

  const toplevel = resolveGitToplevel(cwd);

  let result: BootCheckResult;
  if (toplevel === null) {
    result = {
      kind: "refused",
      refusalCode: "tracker_unconfigured",
      message: NOT_IN_GIT_REPO_MESSAGE,
    };
  } else {
    const issueTrackerMdContent = await readIssueTrackerMdContent(toplevel);
    result = evaluateBoot({ issueTrackerMdContent });
  }

  process.stdout.write(JSON.stringify(result) + "\n");

  if (result.kind === "refused") {
    process.stderr.write(`L3SF boot refused (${result.refusalCode}): ${result.message}\n`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`L3SF boot-check crashed: ${message}\n`);
  process.exit(2);
});