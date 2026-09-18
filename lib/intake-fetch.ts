import type { TrackerKind } from "./orchestrator-intake.ts";

export type FetchDependencies = {
  readFile: (path: string) => Promise<string>;
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
  questionTool: () => Promise<string>;
};

export type FetchOptions = {
  kind: TrackerKind;
  identity: string;
  root?: string;
};

export async function fetchBody(
  opts: FetchOptions,
  deps: FetchDependencies,
): Promise<{ body: string; sourceIdentity: string }> {
  if (opts.kind === "local") {
    const body = await deps.readFile(opts.identity);
    return { body, sourceIdentity: opts.identity };
  }
  if (opts.kind === "github") {
    if (!opts.root) {
      throw new Error(`fetchBody: kind 'github' requires root (owner/repo)`);
    }
    const issueNumber = opts.identity.replace(/^.*#/, "");
    const cmd = `gh issue view --repo ${opts.root} --json title,body ${issueNumber}`;
    const { stdout } = await deps.shellOut(cmd);
    const parsed = JSON.parse(stdout) as { body?: string };
    return { body: parsed.body ?? "", sourceIdentity: opts.identity };
  }
  throw new Error(`fetchBody: kind '${opts.kind}' not yet supported`);
}
