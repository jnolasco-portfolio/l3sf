// Legacy function wrappers for spec-probe.ts backward compatibility.
// New code should use DiskSpecChecker / GitHubSpecChecker directly.

import { resolve } from "node:path";
import { readFile } from "node:fs/promises";

import {
  validateSpec,
  GitHubSpecChecker,
  type SpecProbeResult,
  type GhShellOut,
} from "./spec-durability.ts";

export interface ProbeLocalSpecInput {
  feature: string;
  cwd: string;
  currentIter: string;
}

export async function probeLocalSpec(
  input: ProbeLocalSpecInput,
): Promise<SpecProbeResult> {
  const specPath = resolve(input.cwd, ".scratch", input.feature, "spec.md");

  let content: string;
  try {
    content = await readFile(specPath, "utf8");
  } catch {
    return { kind: "absent" };
  }

  const result = validateSpec(content, input.currentIter);
  if (result.kind === "durable") {
    return { ...result, spec_path: specPath };
  }
  return result;
}

export interface ProbeGhPrAInput {
  readonly issueNumber: number;
  readonly repo: string;
  readonly feature: string;
  readonly currentIter: string;
  readonly shellOut: GhShellOut;
}

export async function probeGhPrA(
  input: ProbeGhPrAInput,
): Promise<SpecProbeResult> {
  const checker = new GitHubSpecChecker(
    input.repo,
    input.issueNumber,
    input.shellOut,
  );
  return await checker.check(input.feature, input.currentIter);
}
