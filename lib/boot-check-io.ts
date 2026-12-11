import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function readIssueTrackerMdContent(
  toplevel: string,
): Promise<string | null> {
  try {
    return await readFile(
      join(toplevel, "docs", "agents", "issue-tracker.md"),
      "utf8",
    );
  } catch {
    return null;
  }
}

// `readAgentsMdContent` and `isSelfHostingViaRetiredAgent` were retired with
// the `missing-scaffold` and `self-hosting` refusal codes (ADR-0009, ticket
// 09). The vendored `setup-matt-pocock-skills` skill now writes the docs
// surface on the adopter's coding CLI; the engine no longer treats the
// absence of `AGENTS.md` as a boot-blocking condition. The `self-hosting`
// block is no longer load-bearing because `--repo=<L3SF_HOME>` pins identity,
// so dogfooding the harness on its own source repo is legal. These helpers
// are kept as no-op stubs (or removed from call sites) so the boot-check-io
// module keeps its narrow surface. Re-exporting them under a renamed
// signature would be misleading; they have no current callers and are not
// exported from this module anymore.
