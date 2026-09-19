#!/usr/bin/env node
import { resolveGitToplevel } from "./git-toplevel.ts";
import {
  isSelfHostingViaRetiredAgent,
  readAgentsMdContent,
  readIssueTrackerMdContent,
} from "./boot-check-io.ts";
import { evaluateBoot } from "./boot-check.ts";
import type { BootCheckResult } from "./boot-check.ts";

const NO_GIT_REPO_MESSAGE =
  "Refusing to boot: this directory is not inside a git repository. " +
  "DSF requires a git-managed project so the Workflow can be reviewed through normal git tooling. " +
  "Initialize a git repo (e.g. 'git init'), add an AGENTS.md with an '## Agent skills' block, and retry.";

async function main(): Promise<void> {
  const cwdArg = process.argv[2];
  const cwd = cwdArg !== undefined && cwdArg !== "" ? cwdArg : process.cwd();

  const toplevel = resolveGitToplevel(cwd);

  let result: BootCheckResult;
  if (toplevel === null) {
    result = {
      kind: "refused",
      refusalCode: "missing-scaffold",
      message: NO_GIT_REPO_MESSAGE,
    };
  } else {
    const agentsMdContent = await readAgentsMdContent(toplevel);
    const issueTrackerMdContent = await readIssueTrackerMdContent(toplevel);
    const isSelfHosting = await isSelfHostingViaRetiredAgent(toplevel);
    result = evaluateBoot({
      agentsMdContent,
      isSelfHosting,
      issueTrackerMdContent,
    });
  }

  process.stdout.write(JSON.stringify(result) + "\n");

  if (result.kind === "refused") {
    process.stderr.write(`DSF boot refused (${result.refusalCode}): ${result.message}\n`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`DSF boot-check crashed: ${message}\n`);
  process.exit(2);
});