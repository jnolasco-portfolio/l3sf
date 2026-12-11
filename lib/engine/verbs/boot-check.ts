import { resolveGitToplevel } from "../../git-toplevel.ts";
import { readIssueTrackerMdContent } from "../../boot-check-io.ts";
import { evaluateBoot, type BootCheckResult } from "../../boot-check.ts";
import { writeRefusal } from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

const NOT_IN_GIT_REPO_MESSAGE =
  "Refusing to boot: this directory is not inside a git repository. " +
  "L3SF requires a git-managed target so the workflow can be reviewed " +
  "through normal git tooling. Initialize a git repo (e.g. 'git init'), " +
  "commit the target, and retry.";

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const cwd = args.cwd;

  let toplevel: string | null;
  try {
    toplevel = resolveGitToplevel(cwd);
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "tracker_unconfigured",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }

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

  if (result.kind === "refused") {
    writeRefusal(args.stderr, result);
    return 1;
  }

  // Success path: write ready JSON to stdout (the only consumer of stdout).
  args.stdout.write(JSON.stringify(result) + "\n");
  return 0;
};
