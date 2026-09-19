import { resolveGitToplevel } from "../../git-toplevel.ts";
import {
  isSelfHostingViaRetiredAgent,
  readAgentsMdContent,
  readIssueTrackerMdContent,
} from "../../boot-check-io.ts";
import { evaluateBoot, type BootCheckResult } from "../../boot-check.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const cwd = args.cwd;

  let toplevel: string | null;
  try {
    toplevel = resolveGitToplevel(cwd);
  } catch (err) {
    args.stdout.write(
      JSON.stringify({
        kind: "refused",
        refusalCode: "missing-scaffold",
        message: err instanceof Error ? err.message : String(err),
      }) + "\n",
    );
    return 1;
  }

  let result: BootCheckResult;
  if (toplevel === null) {
    result = {
      kind: "refused",
      refusalCode: "missing-scaffold",
      message:
        "Refusing to boot: this directory is not inside a git repository. " +
        "DSF requires a git-managed project so the Workflow can be reviewed through normal git tooling. " +
        "Initialize a git repo (e.g. 'git init'), add an AGENTS.md with an '## Agent skills' block, and retry.",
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

  args.stdout.write(JSON.stringify(result) + "\n");
  if (result.kind === "refused") {
    args.stderr.write(
      `DSF boot refused (${result.refusalCode}): ${result.message}\n`,
    );
    return 1;
  }
  return 0;
};
