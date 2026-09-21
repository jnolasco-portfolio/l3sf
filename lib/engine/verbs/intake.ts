// `dsf intake --feature=<slug> --identity=<id> [--explicit-nn=<NN>]` — adopt a
// brand-new ticket from a raw body file through the existing intake pipeline
// and immediately dispatch the Triage worker (ticket 04). The verb:
//
//   1. Resolves the raw body source (`--identity`).
//   2. Runs `classifyIntake` first so refused bodies never leave a stale
//      mirror behind (a not-a-DSF-ticket / already-in-flight body exits 1
//      without writing anything).
//   3. Computes the canonical mirror path `.scratch/<feature>/issues/
//      <NN>-<slug>.md`: `NN` comes from `--explicit-nn` when given, otherwise
//      the next free number in the feature; `slug` is derived from the body's
//      first `# heading` (kebab-cased) or the source filename.
//   4. Stages the raw body at the mirror path with an exclusive create
//      (`open(..., "wx")` — the same atomic-create primitive ADR-0003 uses, so
//      a concurrent intake that computes the same NN fails here instead of
//      silently overwriting), runs `runProductionIntake` (ADR-0006) against
//      it, which re-runs `classifyIntake`, normalises the body to `Status:
//      needs-triage`, and appends the `intake normalized` `note` audit event.
//   5. Dispatches the Triage worker via `dispatchUnderLock` and applies the
//      resulting T02/T01/T03 transition under the per-ticket `flock`.
//
// The `--explicit-nn` flag is meaningful even for `Local Markdown` (the only
// kind wired in the CLI): it pins the NN used to derive the mirror filename.
// Without it the verb numbers the new ticket after the highest existing one.
//
// Failure modes:
//   INTAKE_FEATURE_REQUIRED     — `--feature` is missing or empty.
//   INTAKE_IDENTITY_REQUIRED    — `--identity` is missing or empty.
//   INTAKE_SOURCE_NOT_FOUND     — the identity file does not exist / is not
//                                 readable.
//   INTAKE_REFUSED              — `classifyIntake` refused the body
//                                 (`intake.not_a_dsf_ticket`,
//                                 `intake.already_in_flight`,
//                                 `intake.audit_heading_missing`); nothing was
//                                 staged or written.
//   INTAKE_WRITE_FAILED         — staging or the runtime write failed.
//   INTAKE_DISPATCH_REFUSED     — intake succeeded but the Triage dispatch was
//                                 refused by the 13-step procedure (the
//                                 rejection audit event is already recorded).
//                                 The staged mirror ticket is rolled back so a
//                                 retry of the same intake starts clean.
import { basename, extname, join, resolve } from "node:path";
import { readFile, unlink } from "node:fs/promises";

import { classifyIntake } from "../../orchestrator-intake.ts";
import { runProductionIntake } from "../../intake-runtime.ts";
import { writeTicketContentExclusive } from "../../ticket-file.ts";
import { listTicketsInFeature, writeRefusal } from "../ticket-index.ts";
import {
  dispatchUnderLock,
  makeEventIdGenerator,
} from "./dispatch.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

// Intake is all-or-nothing: when the post-stage runtime or the Triage dispatch
// refuses, remove the mirror ticket this intake exclusively created so a retry
// (e.g. after a RATE_LIMITED worker) finds a clean feature instead of a stale
// `needs-triage` orphan that makes the same NN refuse with INTAKE_WRITE_FAILED.
// Best-effort: the file is only removed when it still exists, so a concurrent
// process that already adopted it is never disturbed.
async function rollbackStagedTicket(mirrorPath: string): Promise<void> {
  try {
    await unlink(mirrorPath);
  } catch {
    // already gone (or never flushed): nothing to roll back
  }
}

// The NN must be at least two digits (matches the ticket-file pattern
// `^(\d{2,})-(.+)\.md$` in lib/engine/ticket-index.ts).
const NN_PATTERN = /^\d{2,}$/;

function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug.length > 0 ? slug : "untitled";
}

// Derives the mirror slug from the raw body's first `#` heading, falling back
// to the source filename (sans extension) when the body has no heading.
function deriveSlug(body: string, identityPath: string): string {
  const heading = /^#\s+(.+)$/m.exec(body);
  if (heading !== null && heading[1] !== undefined) {
    return slugify(heading[1]);
  }
  return slugify(basename(identityPath, extname(identityPath)));
}

// Computes the NN for the new mirror: `--explicit-nn` wins, otherwise the
// highest existing ticket NN in the feature plus one. Padded to at least two
// digits so `01`…`09` sort before `10`.
function resolveNextNN(explicit: string | null, current: readonly string[]): string {
  if (explicit !== null) {
    if (!NN_PATTERN.test(explicit)) {
      throw new Error(`--explicit-nn must be a number with at least two digits; got ${JSON.stringify(explicit)}`);
    }
    return explicit;
  }
  let max = 0;
  for (const nn of current) {
    const value = Number.parseInt(nn, 10);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return String(max + 1).padStart(2, "0");
}

function nextNNFree(nn: string, current: readonly string[]): boolean {
  return !current.includes(nn);
}

export const handle: VerbHandler = async (
  args: VerbArgs,
): Promise<number> => {
  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.trim().length > 0
      ? featureFlag.trim()
      : null;
  if (feature === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "INTAKE_FEATURE_REQUIRED",
      message: "usage: dsf intake --feature=<slug> --identity=<id> [--explicit-nn=<NN>]",
    });
    return 1;
  }

  const identityFlag = args.flags["identity"];
  const identity =
    typeof identityFlag === "string" && identityFlag.trim().length > 0
      ? identityFlag.trim()
      : null;
  if (identity === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "INTAKE_IDENTITY_REQUIRED",
      message: "usage: dsf intake --feature=<slug> --identity=<id> [--explicit-nn=<NN>]",
    });
    return 1;
  }

  const explicitNNFlag = args.flags["explicit-nn"];
  const explicitNN =
    typeof explicitNNFlag === "string" && explicitNNFlag.trim().length > 0
      ? explicitNNFlag.trim()
      : null;

  const idleTimeoutFlag = args.flags["idle-timeout"];
  const idleTimeoutMs =
    typeof idleTimeoutFlag === "string" && idleTimeoutFlag.length > 0
      ? Number.parseInt(idleTimeoutFlag, 10)
      : undefined;
  if (
    idleTimeoutFlag !== undefined &&
    (idleTimeoutMs === undefined || !Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0)
  ) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "INVALID_IDLE_TIMEOUT",
      message: `usage: dsf intake --feature=<slug> --identity=<id> [--idle-timeout=<ms>] (got '${String(idleTimeoutFlag)}')`,
    });
    return 1;
  }

  try {
    const identityPath = resolve(args.cwd, identity);

    let rawBody: string;
    try {
      rawBody = await readFile(identityPath, "utf8");
    } catch (err) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "INTAKE_SOURCE_NOT_FOUND",
        message: `cannot read identity '${identityPath}': ${err instanceof Error ? err.message : String(err)}`,
      });
      return 1;
    }

    // Classify first so refused bodies never get staged at the mirror path.
    const classification = classifyIntake(rawBody);
    if (classification.kind === "refusal") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "INTAKE_REFUSED",
        message: classification.reason,
      });
      return 1;
    }

    const existing = await listTicketsInFeature(args.cwd, feature);
    const existingNNs = existing.map((t) => t.nn);
    let nn: string;
    let mirrorPath: string;
    try {
      nn = resolveNextNN(explicitNN, existingNNs);
      if (!nextNNFree(nn, existingNNs)) {
        throw new Error(`ticket '${nn}' already exists in feature '${feature}'`);
      }
      const slug = deriveSlug(rawBody, identityPath);
      mirrorPath = join(args.cwd, ".scratch", feature, "issues", `${nn}-${slug}.md`);
    } catch (err) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "INTAKE_WRITE_FAILED",
        message: err instanceof Error ? err.message : String(err),
      });
      return 1;
    }

    // Stage the raw body at the mirror path with an exclusive create. A
    // brand-new ticket has no per-ticket `flock` yet (ADR-0003 serializes an
    // existing ticket's read-modify-write, but nothing serializes the NN
    // allocation for a file that doesn't exist), so `"wx"` makes the NN
    // reservation atomic: two concurrent intakes that both computed the same
    // next-free NN — the second fails here with EEXIST and becomes
    // INTAKE_WRITE_FAILED rather than silently replacing the first's ticket
    // and losing its audit trail. The runtime then re-reads the staged body,
    // repeats the classification (now guaranteed `ready` for this exact input),
    // and normalises + appends the intake `note` event over the file this
    // process already exclusively created.
    try {
      await writeTicketContentExclusive(mirrorPath, rawBody);
    } catch (err) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "INTAKE_WRITE_FAILED",
        message: `failed to stage mirror '${mirrorPath}': ${err instanceof Error ? err.message : String(err)}`,
      });
      return 1;
    }

    const outcome = await runProductionIntake({
      featureSlug: feature,
      identity: mirrorPath,
      kind: "local",
    });

    if (outcome.kind === "refusal") {
      await rollbackStagedTicket(mirrorPath);
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "INTAKE_REFUSED",
        message: outcome.reason,
      });
      return 1;
    }

    // Dispatch the Triage worker against the fresh `needs-triage` ticket and
    // apply the resulting T02/T01/T03 transition under the per-ticket flock.
    const dispatchOutcome = await dispatchUnderLock({
      ticketPath: mirrorPath,
      feature,
      cwd: args.cwd,
      generateEventId: makeEventIdGenerator(),
      ...(idleTimeoutMs !== undefined ? { idleTimeoutMs } : {}),
    });

    if (dispatchOutcome.kind === "refused") {
      await rollbackStagedTicket(mirrorPath);
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "INTAKE_DISPATCH_REFUSED",
        message: dispatchOutcome.message,
      });
      return 1;
    }

    args.stdout.write(
      JSON.stringify({
        kind: "intaked",
        mirror_path: outcome.mirrorPath,
        nn,
        transition_id: dispatchOutcome.transitionId,
        from_state: dispatchOutcome.fromState,
        to_state: dispatchOutcome.toState,
      }) + "\n",
    );
    return 0;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "INTAKE_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};