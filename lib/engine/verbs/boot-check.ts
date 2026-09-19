import { resolveGitToplevel } from "../../git-toplevel.ts";
import { readIssueTrackerMdContent } from "../../boot-check-io.ts";
import { evaluateBoot, type BootCheckResult } from "../../boot-check.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

const NOT_IN_GIT_REPO_MESSAGE =
  "Refusing to boot: this directory is not inside a git repository. " +
  "DSF requires a git-managed target so the workflow can be reviewed " +
  "through normal git tooling. Initialize a git repo (e.g. 'git init'), " +
  "commit the target, and retry.";

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const cwd = args.cwd;

  let toplevel: string | null;
  try {
    toplevel = resolveGitToplevel(cwd);
  } catch (err) {
    args.stdout.write(
      JSON.stringify({
        kind: "refused",
        refusalCode: "tracker_unconfigured",
        message: err instanceof Error ? err.message : String(err),
      }) + "\n",
    );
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

  args.stdout.write(JSON.stringify(result) + "\n");
  if (result.kind === "refused") {
    args.stderr.write(
      `DSF boot refused (${result.refusalCode}): ${result.message}\n`,
    );
    return 1;
  }
  return 0;
};
