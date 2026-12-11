// GitHub-path runtime wiring for `l3sf answer-gate` (ticket 22).
//
// `lib/intake-runtime-github.ts`'s `runProductionAnswerGate` accepts a
// `shellOut` callback so the runtime stays pure-typed. This module
// provides:
//
//   - `defaultGhShellOut` — the production `child_process.spawn`-based
//     implementation that the verb wires in when it branches to the GH
//     path. Mirrors `lib/ci-runner.ts`'s `runShellCommand` shape but
//     returns only `{ stdout: string }` (the runtime ignores stderr /
//     exit code; `gh issue comment` returns "" on success and emits
//     diagnostic text to stderr on failure — the runtime swallows
//     non-zero exits as soft failures on the comment-post step).
//
//   - `loadTrackerKind` — reads `docs/agents/issue-tracker.md` via the
//     shared `readIssueTrackerMdContent` helper and runs
//     `parseTrackerKind` on it. Returns `"local"` when the file is
//     missing or unparseable (matches the existing local-path
//     behaviour — the verb falls through to `answerGateUnderLock`).
//
//   - `ghAnswerGateRuntime` / `__setAnswerGateGhRuntime` /
//     `__resetAnswerGateGhRuntime` — module-level seam so the verb
//     can dispatch to `runProductionAnswerGate` without an LLM. Tests
//     override the binding to inject a cassette runtime; production
//     reads the real `runProductionAnswerGate` from
//     `lib/intake-runtime-github.ts`.
//
// Pure types + Node child_process only. No LangGraph or Vercel AI SDK
// dependencies — matches the seam pattern the dispatch arms use.
import { spawn } from "node:child_process";

import { readIssueTrackerMdContent } from "../../boot-check-io.ts";
import type { TrackerKind } from "../../tracker-config.ts";
import { parseTrackerKind } from "../../tracker-config.ts";
import type { GhCommentShellOut } from "../seams/github-tracker-comment.ts";
import { runProductionAnswerGate } from "../../intake-runtime-github.ts";
import type {
  ProductionAnswerGateOptions,
  ProductionAnswerGateResult,
} from "../../intake-runtime-github.ts";

/** Production `shellOut` for the GH runtime. Wraps
 *  `child_process.spawn` with `/bin/sh -c` so the command string is
 *  parsed by the shell (matches `lib/ci-runner.ts`'s
 *  `runShellCommand`). Resolves with `{ stdout }` only — the runtime
 *  ignores stderr / exit code on the comment-post step. */
export function defaultGhShellOut(cmd: string): Promise<{ stdout: string }> {
  return new Promise((resolveShellOut, rejectShellOut) => {
    let stdout = "";
    let child;
    try {
      child = spawn(cmd, {
        shell: "/bin/sh",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch (err) {
      rejectShellOut(err);
      return;
    }
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });
    child.on("error", (err) => rejectShellOut(err));
    child.on("close", () => resolveShellOut({ stdout }));
  });
}

/** A typed alias for the runtime the verb dispatches to. Mirrors
 *  `runProductionAnswerGate`'s signature verbatim so a swap is type-
 *  safe. */
export type GhAnswerGateRuntime = (
  opts: ProductionAnswerGateOptions,
) => Promise<ProductionAnswerGateResult>;

// Default binding → the real runtime. Tests mutate via the setter
// below; production code never touches the binding directly.
let ghAnswerGateRuntimeBinding: GhAnswerGateRuntime = runProductionAnswerGate;

/** Test seam: swap the runtime binding. Pass `null` to restore the
 *  real `runProductionAnswerGate`. */
export function __setAnswerGateGhRuntime(
  fn: GhAnswerGateRuntime | null,
): void {
  ghAnswerGateRuntimeBinding = fn ?? runProductionAnswerGate;
}

/** Test seam: restore the binding to the real runtime. Idempotent. */
export function __resetAnswerGateGhRuntime(): void {
  ghAnswerGateRuntimeBinding = runProductionAnswerGate;
}

/** Verb-facing accessor. Returns the currently-bound runtime. */
export function getGhAnswerGateRuntime(): GhAnswerGateRuntime {
  return ghAnswerGateRuntimeBinding;
}

/** Reads the tracker doc at the given cwd and returns the parsed
 *  tracker kind. Returns `"local"` when the file is missing or empty
 *  so a missing `docs/agents/issue-tracker.md` falls through to the
 *  local path (matches the boot-check's permissive default). */
export async function loadTrackerKind(cwd: string): Promise<TrackerKind> {
  const content = await readIssueTrackerMdContent(cwd);
  if (content === null) return "local";
  const firstLine = (content.split("\n", 1)[0] ?? "").trim();
  if (firstLine.length === 0) return "local";
  return parseTrackerKind(content);
}

/** Re-exports the GH-runtime `shellOut` shape so consumers can refer
 *  to it without importing from the seam directly. */
export type { GhCommentShellOut };
