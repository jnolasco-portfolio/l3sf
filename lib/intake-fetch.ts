import type { TrackerKind } from "./orchestrator-intake.ts";

export type FetchDependencies = {
  readFile: (path: string) => Promise<string>;
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
  questionTool: () => Promise<string>;
};

export type FetchOptions = {
  kind: TrackerKind;
  identity: string;
};

export async function fetchBody(
  opts: FetchOptions,
  deps: FetchDependencies,
): Promise<{ body: string; sourceIdentity: string }> {
  if (opts.kind === "local") {
    const body = await deps.readFile(opts.identity);
    return { body, sourceIdentity: opts.identity };
  }
  throw new Error(`fetchBody: kind '${opts.kind}' not yet supported`);
}
