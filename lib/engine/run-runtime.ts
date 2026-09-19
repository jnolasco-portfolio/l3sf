// Helpers for `dsf run --prompt` (ticket 12). Wraps the existing intake +
// resume pipeline so the verb composes the two without re-implementing
// them. The intake side runs `dsf intake` against the staged prompt file;
// the resume side reads the ticket state and returns the first gate's
// state (or null when the workflow has not reached a gate).

import { readTicketContent } from "./ticket-intake-helpers.ts";
import { classifyIntake } from "../orchestrator-intake.ts";
import { runProductionIntake } from "../intake-runtime.ts";
import {
  listTicketsInFeature,
  type TicketFileEntry,
} from "./ticket-index.ts";
import { writeTicketContentExclusive } from "../ticket-file.ts";
import { dispatchUnderLock, makeEventIdGenerator } from "./verbs/dispatch.ts";

export type IntakeOutcome =
  | { kind: "intaked"; mirrorPath: string; nn: string }
  | { kind: "refused"; refusal: { kind: "refused"; refusalCode: string; message: string } };

export async function dispatchIntakeAndResume(args: {
  repoPath: string;
  feature: string;
  identity: string;
}): Promise<IntakeOutcome> {
  // The intake side runs the existing intake pipeline. We compose here
  // rather than invoke the verb subprocess so the test seam can stub the
  // dispatch primitive directly. The intake logic is small enough to inline.
  const fsPromises = await import("node:fs/promises");
  const rawBody = await fsPromises.readFile(args.identity, "utf8");
  const classification = classifyIntake(rawBody);
  if (classification.kind === "refusal") {
    return {
      kind: "refused",
      refusal: {
        kind: "refused",
        refusalCode: "INTAKE_REFUSED",
        message: classification.reason,
      },
    };
  }
  const existing: readonly TicketFileEntry[] = await listTicketsInFeature(args.repoPath, args.feature);
  let nn: string;
  let max = 0;
  for (const t of existing) {
    const value = Number.parseInt(t.nn, 10);
    if (Number.isFinite(value) && value > max) max = value;
  }
  nn = String(max + 1).padStart(2, "0");
  // Slugify from the body's first `#` heading or filename.
  const heading = /^#\s+(.+)$/m.exec(rawBody);
  const slugSource = heading !== null && heading[1] !== undefined
    ? heading[1]
    : args.identity;
  const slug = slugSource
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const finalSlug = slug.length > 0 ? slug : "untitled";
  const mirrorPath = `${args.repoPath}/.scratch/${args.feature}/issues/${nn}-${finalSlug}.md`;
  try {
    await writeTicketContentExclusive(mirrorPath, rawBody);
  } catch (err) {
    return {
      kind: "refused",
      refusal: {
        kind: "refused",
        refusalCode: "INTAKE_WRITE_FAILED",
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
  const outcome = await runProductionIntake({
    featureSlug: args.feature,
    identity: mirrorPath,
    kind: "local",
  });
  if (outcome.kind === "refusal") {
    return {
      kind: "refused",
      refusal: {
        kind: "refused",
        refusalCode: "INTAKE_REFUSED",
        message: outcome.reason,
      },
    };
  }
  // Drive the workflow through the resume loop. We invoke the dispatch
  // verb's Triage dispatch path inline (the resume verb does this in
  // production). For the harness flow, we stop at the first gate.
  const dispatchOutcome = await dispatchUnderLock({
    ticketPath: mirrorPath,
    feature: args.feature,
    cwd: args.repoPath,
    generateEventId: makeEventIdGenerator(),
  });
  if (dispatchOutcome.kind === "refused") {
    return {
      kind: "refused",
      refusal: {
        kind: "refused",
        refusalCode: "INTAKE_DISPATCH_REFUSED",
        message: dispatchOutcome.message,
      },
    };
  }
  // After Triage, drive Refine so the ticket lands at the first gate.
  // Only the Triage + Refine pair belongs to the run verb; gates and
  // downstream workers are user-driven via `dsf answer-gate` / `dsf resume`.
  const refineOutcome = await dispatchUnderLock({
    ticketPath: mirrorPath,
    feature: args.feature,
    cwd: args.repoPath,
    generateEventId: makeEventIdGenerator(),
  });
  if (refineOutcome.kind === "refused") {
    return {
      kind: "refused",
      refusal: {
        kind: "refused",
        refusalCode: "RUN_REFINE_REFUSED",
        message: refineOutcome.message,
      },
    };
  }
  return { kind: "intaked", mirrorPath, nn };
}

// Reads the ticket file and returns the first human-gate state if the
// ticket has reached one (T08/T10/T24–T27 family). Returns null when the
// workflow is mid-dispatch.
const GATE_STATES = new Set([
  "spec-awaiting-human",
  "awaiting-human-decision",
]);

export function findGateAfterIntake(mirrorPath: string): string | null {
  const ticket = readTicketContent(mirrorPath);
  if (ticket === null) return null;
  return GATE_STATES.has(ticket.status) ? ticket.status : null;
}