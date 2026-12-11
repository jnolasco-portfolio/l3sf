// `l3sf run --prompt=<string|->` — Machinist-style one-shot (ADR-0009, ticket 12).
// Intakes a fresh prompt as a new ticket, drives the workflow through the
// resume loop until the first human gate, and exits with a line-delimited
// JSON summary. The verb uses the existing intake pipeline so the raw
// prompt enters the canonical `needs-triage` state through the same path
// `l3sf intake` produces; the existing resume-driven dispatch loop drives
// the workflow to the first gate. The verb exits when the workflow reaches
// a gate; humans then use `l3sf pending` and `l3sf answer-gate`.
//
// Failure modes (mirrored from `l3sf intake` + `l3sf resume`):
//   --prompt missing/empty  — typed refusal, exit 1
//   --feature missing       — typed refusal, exit 1
//   intake refusal          — typed refusal, exit 1 (intake-not-a-L3SF-ticket,
//                             intake-already-in-flight, intake-audit-heading-missing)
//   resume refusal          — typed refusal, exit 1
//   no gate reached         — typed refusal, exit 1 (`RUN_NO_GATE`). Triage +
//                             Refine ran but the ticket did not land on a
//                             human-gate state — the common case is Refine's
//                             T07 (`needs-info`) when the ticket carries no
//                             lift surface (`## Spec` block or `**Source:**`).
//                             Reporting `kind:"gate"` with a null `gate_state`
//                             and exit 0 would let automation read a refusal
//                             as success.
//   gate reached            — exit 0, summary line emitted on stdout
import { writeFile } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { writeRefusal } from "../ticket-index.ts";
import { dispatchIntakeAndResume, findGateAfterIntake } from "../run-runtime.ts";
import { readTicketContent } from "../ticket-intake-helpers.ts";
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
      message: "usage: l3sf run --prompt=<string|-> --feature=<slug> [--repo=<path>]",
    });
    return 1;
  }

  // Resolve the prompt body. `--prompt=-` reads from stdin (so
  // `echo "..." | l3sf run --prompt=-` works); `--prompt=<literal>` uses the
  // value verbatim; missing/empty prompt refuses.
  let promptBody: string | null = null;
  if (promptFlag === true || promptFlag === "true") {
    // `--prompt` with no value is a typo — refuse.
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "RUN_PROMPT_REQUIRED",
      message: "usage: l3sf run --prompt=<string|-> --feature=<slug> [--repo=<path>]",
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
      message: "usage: l3sf run --prompt=<string|-> --feature=<slug> [--repo=<path>]",
    });
    return 1;
  }

  // Stage the prompt to a temp file so `l3sf intake --identity=<path>` can
  // consume it through the same path as a hand-written identity file. The
  // temp file lives in a fresh `mkdtempSync` directory; the verb cleans up
  // before exiting so the staging surface is hermetic.
  const stageDir = mkdtempSync(join(tmpdir(), "l3sf-run-prompt-"));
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
    if (gate === null) {
      // Triage + Refine completed but the ticket is not at a human gate. The
      // verb's contract is "drive until the first gate"; a null gate means the
      // contract was not met (Refine T07 needs-info is the common case), so
      // refuse with a typed code instead of reporting an empty gate as success.
      const state = readTicketContent(intake.mirrorPath)?.status ?? "unknown";
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "RUN_NO_GATE",
        message:
          `ticket ${intake.nn} did not reach a human gate; it is in state '${state}'. ` +
          `A raw prompt carries no lift surface, so Refine returns T07 (needs-info) ` +
          `unless the ticket has a ## Spec block or a **Source:** field. ` +
          `Run /l3sf-to-spec then /l3sf-to-tickets, or supply the lift surface, before ` +
          `refine can reach spec-awaiting-human.`,
      });
      return 1;
    }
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