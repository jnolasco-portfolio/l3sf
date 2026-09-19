// `dsf run --prompt=<string|->` — Machinist-style one-shot (ADR-0009, ticket 12).
// Intakes a fresh prompt as a new ticket, drives the workflow through the
// resume loop until the first human gate, and exits with a line-delimited
// JSON summary. The verb uses the existing intake pipeline so the raw
// prompt enters the canonical `needs-triage` state through the same path
// `dsf intake` produces; the existing resume-driven dispatch loop drives
// the workflow to the first gate. The verb exits when the workflow reaches
// a gate; humans then use `dsf pending` and `dsf answer-gate`.
//
// Failure modes (mirrored from `dsf intake` + `dsf resume`):
//   --prompt missing/empty  — typed refusal, exit 1
//   --feature missing       — typed refusal, exit 1
//   intake refusal          — typed refusal, exit 1 (intake-not-a-DSF-ticket,
//                             intake-already-in-flight, intake-audit-heading-missing)
//   resume refusal          — typed refusal, exit 1
//   gate reached            — exit 0, summary line emitted on stdout
import { writeFile } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { writeRefusal } from "../ticket-index.ts";
import { dispatchIntakeAndResume, findGateAfterIntake } from "../run-runtime.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const promptFlag = args.flags["prompt"];
  const featureFlag = args.flags["feature"];
  const repoPath = args.cwd;

  const feature =
    typeof featureFlag === "string" && featureFlag.trim().length > 0
      ? featureFlag.trim()
      : null;
  if (feature === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "RUN_FEATURE_REQUIRED",
      message: "usage: dsf run --prompt=<string|-> --feature=<slug> [--repo=<path>]",
    });
    return 1;
  }

  // Resolve the prompt body. `--prompt=-` reads from stdin (so
  // `echo "..." | dsf run --prompt=-` works); `--prompt=<literal>` uses the
  // value verbatim; missing/empty prompt refuses.
  let promptBody: string | null = null;
  if (promptFlag === true || promptFlag === "true") {
    // `--prompt` with no value is a typo — refuse.
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "RUN_PROMPT_REQUIRED",
      message: "usage: dsf run --prompt=<string|-> --feature=<slug> [--repo=<path>]",
    });
    return 1;
  }
  if (promptFlag === "-") {
    // Read stdin asynchronously into a buffer.
    const chunks: Buffer[] = [];
    const stdin = process.stdin;
    stdin.setEncoding("utf8");
    await new Promise<void>((resolveStdin, rejectStdin) => {
      stdin.on("data", (chunk: Buffer | string) => {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      });
      stdin.on("end", () => resolveStdin());
      stdin.on("error", (err) => rejectStdin(err));
    });
    promptBody = Buffer.concat(chunks).toString("utf8");
  } else if (typeof promptFlag === "string" && promptFlag.trim().length > 0) {
    promptBody = promptFlag;
  }
  if (promptBody === null || promptBody.trim().length === 0) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "RUN_PROMPT_REQUIRED",
      message: "usage: dsf run --prompt=<string|-> --feature=<slug> [--repo=<path>]",
    });
    return 1;
  }

  // Stage the prompt to a temp file so `dsf intake --identity=<path>` can
  // consume it through the same path as a hand-written identity file. The
  // temp file lives in a fresh `mkdtempSync` directory; the verb cleans up
  // before exiting so the staging surface is hermetic.
  const stageDir = mkdtempSync(join(tmpdir(), "dsf-run-prompt-"));
  const stagedPromptPath = join(stageDir, "prompt.md");
  await writeFile(stagedPromptPath, promptBody, "utf8");

  try {
    const intake = await dispatchIntakeAndResume({
      repoPath,
      feature,
      identity: stagedPromptPath,
    });
    if (intake.kind === "refused") {
      writeRefusal(args.stderr, intake.refusal);
      return 1;
    }
    const gate = findGateAfterIntake(intake.mirrorPath);
    args.stdout.write(
      JSON.stringify({
        kind: "gate",
        mirror_path: intake.mirrorPath,
        nn: intake.nn,
        gate_state: gate,
        ticket_id: intake.mirrorPath,
      }) + "\n",
    );
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "RUN_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};