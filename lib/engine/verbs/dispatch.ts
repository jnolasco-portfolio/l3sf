// `dsf dispatch <NN>` — run one Sub-agent dispatch through the dispatch
// primitive and apply the result via the 13-step decision procedure. After
// ticket 05 the verb dispatches every Sub-agent role the engine knows —
// triage, refine, implement, ci, review, verify, merge (the human gates and
// `needs-info`/`wontfix` are handled by other verbs) — resolving the role
// from the ticket's current state via `roleForState`.
//
// Failure modes (mirrored from `lib/engine/dispatch.ts:DispatchError`):
//   - DISPATCH_FAILED         — the dispatch primitive raised a `DispatchError`
//                               (binary missing, spawn failed, timeout, envelope
//                               extraction/validation); the rejection audit
//                               event is appended under the per-ticket `flock`
//                               and the verb exits 1. The tool-loop's typed
//                               codes (TOOL_LOOP_BUDGET_EXHAUSTED,
//                               ENVELOPE_PARSE_FAILED — ticket 01,
//                               qa-e2e-quick-2026-10-19) surface VERBATIM in
//                               refusalCode/audit/CLI at every dispatch-raise
//                               site; other DispatchError codes keep the
//                               generic DISPATCH_FAILED surface.
//   - DISPATCH_REJECTED       — the dispatch returned a typed envelope but
//                               the 13-step procedure refused the proposed
//                               transition; the rejection audit event is
//                               appended under the per-ticket `flock` and the
//                               verb exits 1.
//   - TICKET_NOT_DISPATCHABLE — the ticket is in a state with no dispatchable
//                               role (a human-gate state, a terminal state, or
//                               `needs-info`/`wontfix`).
//   - TRANSITION_APPLIED — the 13-step procedure accepted the proposed
//                               transition; the ticket file is rewritten with
//                               the new status and the appended transition
//                               audit event under the per-ticket `flock`. The
//                               verb exits 0.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { access } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dirname, basename, relative, resolve } from "node:path";
import { join } from "node:path";

import { decide, type DecisionActor } from "../../orchestrator-decide.ts";
import { canonicalTicketId, type AuditEvent } from "../../audit-log.ts";
import {
  activeChecklistItems,
  appendAuditEventToTicketLocked,
  computeAcceptanceChecklistUpdate,
  computeResearchProvenanceUpdate,
  computeResolvedLibrariesUpdate,
  computeApplicableAdrsUpdate,
  extractGroupPointerFromPreamble,
  parseTicketContent,
  withTicketLock,
  writeTicketAtomically,
  type ChecklistRenderMode,
  type ParsedTicket,
  type TicketDraft,
} from "../../ticket-file.ts";
import { implementationCommitFromAudit, sameCommit } from "../../verify-analysis.ts";
import {
  implementationBearingPaths,
  implementationDrift,
} from "../t11-commit-completeness.ts";
import {
  mergeApprovalFromAudit,
  reviewApprovalFromAudit,
  verificationPassFromAudit,
} from "../../merge-analysis.ts";
import { roleForState } from "../../state-machine.ts";
import { runAgent, DispatchError, type DispatchErrorCode } from "../dispatch.ts";
import { isReplayActive } from "../replay-cassette.ts";
import { resolveModelId } from "../../ai/provider.ts";
import { resolveDsfHome } from "../dsf-home.ts";
import { defaultPolicyGate } from "../seams/policy-gate.ts";
import { buildDispatchWorkspace } from "../seams/workspace/factory.ts";
import { GitRepository } from "../seams/repository/local.ts";
import { threadIdForTicket } from "../langgraph/checkpointer.ts";
import { buildRefineAnalysis } from "../../refine-analysis.ts";
import {
  declaresSpecLocation,
  verifySpecClaim,
} from "../../refine-spec.ts";
import {
  probeLocalSpec,
  probeGhPrA,
  type SpecProbeResult,
} from "../seams/spec-probe.ts";
import {
  proposeT06FromGhPath,
  type GhRefineShellOut,
} from "../seams/refine-github-path.ts";
import type { Envelope, RefineEnvelope } from "../envelope.ts";
import type { Role } from "../langgraph/roles.ts";
import {
  findTicketByNN,
  writeRefusal,
} from "../ticket-index.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";
import { loadTrackerKind, defaultGhShellOut } from "./answer-gate-github.ts";
import { readDsfConfig } from "../dsf-config.ts";

// The GitHub-path integration branch: the configured base branch
// (`dsf.config.json` `workspace.baseBranch`), else `main` — the same default
// the local repository seam (`seams/repository/local.ts`) and the merge
// subgraph (`langgraph/subgraphs/merge.ts`) use. Never hardcode a branch name:
// the trunk is `main` on repos created since git 2.28.
function resolveIntegrationBranch(cwd: string): string {
  return readDsfConfig(cwd)?.workspace?.baseBranch ?? "main";
}

// Rerun ticket 06: the dispatch's workspace routing (`dsf.config.json`
// `workspace.kind`, default `local`). Under a `worktree` routing the
// implement commit lands on the per-ticket worktree branch, and the T11
// guards evaluate against that branch's tree via
// `Workspace.workingHeadSha()` (rerun ticket 13) — no skip state left.
// Top-level dispatch config lookup for the base branch (ticket 12).

// The audit actor for a dispatch is the worker that ran, keyed by role. CI in
// this phase is an engine-shell concern, so the `ci` role records the run
// under the Orchestrator's identity; every other role maps to its dedicated
// Sub-agent identity. The map is exhaustive over the LangGraph `Role` union so
// a role added to `langgraph/roles.ts` but missing here is a compile error —
// never a silent audit mis-attribution.
// Ticket 01 (qa-e2e-quick-2026-10-19): the two typed tool-loop terminal
// codes surface verbatim in `refusalCode` everywhere a dispatch raise is
// converted to a refusal; every other error keeps the generic
// DISPATCH_FAILED surface (legacy consumers pattern-match on it).
const TYPED_TOOL_LOOP_CODES: ReadonlySet<DispatchErrorCode> = new Set([
  "TOOL_LOOP_BUDGET_EXHAUSTED",
  "ENVELOPE_PARSE_FAILED",
  "TOOL_PHASE_NO_TOOL_CALL",
] satisfies ReadonlyArray<DispatchErrorCode>);

// The commit a dispatch's commands must describe.
//
// The verify role and the CI gate exercise the implementation, and a
// working tree carries files the implementation commit does not. The
// verification's headline evidence can therefore describe a tree the
// commit cannot reproduce — a defect the 2026-10-20 sweep hit, where
// "17/17 green against commit 4c51018" counted seven cases from a file
// that commit did not contain.
//
// These two roles therefore run against a checkout of the commit the
// ticket's audit trail pins (ticket `implementation-ground-truth/04`).
// Every other role works on the working tree.
function pinnedCommitFor(role: string, ticket: ParsedTicket): string | null {
  if (role !== "verify" && role !== "ci") return null;
  return implementationCommitFromAudit(ticket.auditEvents) ?? null;
}

// The model that produced a dispatch, for the audit event.
//
// The id is resolved the same way the provider resolves it for the role
// (`getModel` calls `resolveModelId` internally), so the audit trail names
// the model that actually ran. Two cases record no model at all: a dispatch
// driven by a test double, and a dispatch replayed from a cassette. Both
// produced their envelope without a model, and recording the configured
// route for them would be a false record.
function dispatchModelId(
  role: string,
  cwd: string | undefined,
  usedTestDouble: boolean,
): string | null {
  if (usedTestDouble) return null;
  if (isReplayActive()) return null;
  try {
    return resolveModelId(role, cwd);
  } catch {
    return null;
  }
}

function dispatchRefusalCode(err: unknown): string {
  return err instanceof DispatchError && TYPED_TOOL_LOOP_CODES.has(err.code)
    ? err.code
    : "DISPATCH_FAILED";
}

const ROLE_ACTOR_IDS: Record<Role, string> = {
  triage: "dsf-triage",
  refine: "dsf-refine",
  research: "dsf-research",
  implement: "dsf-implement",
  ci: "dsf-orchestrator",
  review: "dsf-review",
  verify: "dsf-verify",
  merge: "dsf-merge",
};

function actorForRole(role: string): DecisionActor {
  if (!(role in ROLE_ACTOR_IDS)) {
    throw new Error(`no audit actor mapped for dispatch role '${role}'`);
  }
  return { actorType: "agent", actorId: ROLE_ACTOR_IDS[role as Role] };
}

// Counts the ticket's completed T06 refine rounds. Only `transition` events
// count: the T06 body-checklist and research-provenance renders also append
// `note` events tagged `transition_id: "T06"` (so a `grep` for T06 finds the
// render trail), and counting those would inflate the round number that keys
// the spec-probe fast-forward (QA 2026-10-16-full, bug 02).
function t06RoundCount(events: readonly AuditEvent[]): number {
  return events.filter(
    (e) => e.event_type === "transition" && e.transition_id === "T06",
  ).length;
}

// Builds the synthetic Refine envelope the dispatch uses on the T06 fast-
// forward path (ADR-0020, ticket `t06-fast-forward/01`). Mirrors the shape
// the Refine Sub-agent would emit on a normal T06 run, but with
// `agent: "dsf-spec-probe"` so a `grep` against the audit log distinguishes
// fast-forwards from `agent: "dsf-refine"` Sub-agent envelopes. The
// `output_artifacts` is empty: the spec.md is already on disk from a prior
// Refine Sub-agent run, and `decide` (T06) reads it from
// `refine_analysis.spec_path` directly. The audit trail records the
// `agent: "dsf-spec-probe"` marker on the transition event for grep-ability.
function buildProbeEnvelope(args: {
  probe: Extract<SpecProbeResult, { kind: "durable" }>;
  ticket: ParsedTicket;
  ticketNN: string;
  feature: string;
  currentIter: string;
  operationId: string;
  timestamp: string;
}): RefineEnvelope {
  const { probe, ticket, ticketNN, feature, currentIter, operationId, timestamp } = args;
  // Canonical specification artifact (ADR-0020 + ticket 05 bug fix). The
  // T06 transition's `requiresEvidence: true` gate at
  // orchestrator-decide.ts:455 refuses empty `evidence_refs`. The
  // fast-forward path bypasses the Sub-agent (so no Sub-agent-supplied
  // artifact exists), but the durable spec is real — emitted here as a
  // canonical artifact with `uri` + `content_sha256` (matching the
  // Sub-agent's canonical shape per dispatch.test.ts:291-334). The
  // `output_artifacts` carries the artifact; `evidence_refs` references
  // it. hydrateSpecArtifacts at dispatch.ts:296-269 sees `uri` set and
  // no inline `content`, so it's a no-op (the spec on disk came from the
  // probe's pre-decide write, not from this artifact).
  const artifactId = `artifact-spec-fast-forward-${feature}-${ticketNN}-iter-${currentIter}`;
  const specSha = createHash("sha256")
    .update(probe.spec_content)
    .digest("hex");
  return {
    kind: "refine",
    operation_id: operationId,
    ticket_id: ticket.filePath,
    agent: "dsf-spec-probe",
    status: "succeeded",
    proposed_state: "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    reason:
      `T06 fast-forward via spec-probe (ADR-0020): durable spec at ` +
      `${probe.spec_path} (iter ${probe.iter}, spec ${probe.spec_version}, ` +
      `acceptance criteria ${probe.acceptance_criteria_version}) for ticket ` +
      `${feature}/${ticketNN}; Sub-agent path skipped.`,
    output_artifacts: [
      {
        artifact_id: artifactId,
        type: "specification",
        uri: probe.spec_path,
        content_sha256: specSha,
        created_at: timestamp,
      },
    ],
    evidence_refs: [{ artifact_id: artifactId }],
    warnings: [],
    errors: [],
    created_at: timestamp,
    refine_analysis: buildRefineAnalysis({
      spec_path: probe.spec_path,
      spec_version: probe.spec_version,
      acceptance_criteria_version: probe.acceptance_criteria_version,
      elements: probe.elements,
    }),
  };
}

// GH-path counterpart of `buildProbeEnvelope` (ticket 05). Same envelope
// shape (RefineEnvelope with `agent: "dsf-spec-probe"`, populated
// `refine_analysis`); the `reason` text names PR-A URL and head SHA
// from the durable probe result so a `grep` against the audit log
// distinguishes GH-path fast-forwards from local-path ones. The
// `output_artifacts` carries the canonical spec artifact (mirroring the
// local helper, ticket 05 bug fix) so T06's `requiresEvidence` gate
// passes — the fast-forward path bypasses the Sub-agent so no
// Sub-agent-supplied artifact exists, but the durable spec is real.
function buildGhProbeEnvelope(args: {
  probe: Extract<SpecProbeResult, { kind: "durable" }>;
  ticket: ParsedTicket;
  ticketNN: string;
  feature: string;
  currentIter: string;
  prUrl: string;
  headSha: string;
  operationId: string;
  timestamp: string;
}): RefineEnvelope {
  const {
    probe,
    ticket,
    ticketNN,
    feature,
    currentIter,
    prUrl,
    headSha,
    operationId,
    timestamp,
  } = args;
  const artifactId = `artifact-spec-fast-forward-gh-${feature}-${ticketNN}-iter-${currentIter}`;
  const specSha = createHash("sha256")
    .update(probe.spec_content)
    .digest("hex");
  return {
    kind: "refine",
    operation_id: operationId,
    ticket_id: ticket.filePath,
    agent: "dsf-spec-probe",
    status: "succeeded",
    proposed_state: "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    reason:
      `T06 fast-forward via spec-probe (ADR-0020): durable spec on ` +
      `PR-A ${prUrl} (head ${headSha.slice(0, 7)}, iter ${probe.iter}, ` +
      `spec ${probe.spec_version}, acceptance criteria ` +
      `${probe.acceptance_criteria_version}) for ticket ` +
      `${feature}/${ticketNN}; Sub-agent path skipped.`,
    output_artifacts: [
      {
        artifact_id: artifactId,
        type: "specification",
        uri: probe.spec_path,
        content_sha256: specSha,
        created_at: timestamp,
      },
    ],
    evidence_refs: [{ artifact_id: artifactId }],
    warnings: [],
    errors: [],
    created_at: timestamp,
    refine_analysis: buildRefineAnalysis({
      spec_path: probe.spec_path,
      spec_version: probe.spec_version,
      acceptance_criteria_version: probe.acceptance_criteria_version,
      elements: probe.elements,
    }),
  };
}

type DecisionOutcome =
  | {
      kind: "applied";
      exitCode: 0;
      transitionId: string;
      fromState: string;
      toState: string;
      event: AuditEvent;
    }
  | {
      kind: "refused";
      exitCode: 1;
      refusalCode: string;
      message: string;
    };

// Builds a fresh per-call event-id generator so each dispatch run produces
// a stable sequence (`evt-dispatch-0001`, `evt-dispatch-0002`, ...) without
// holding module-scope state. Seeding the counter from the ticket's existing
// audit log keeps IDs unique across multiple `dsf dispatch` invocations on
// the same ticket (QA r3, Bug 06). Production callers pass no explicit
// generator and rely on the default inside `dispatchUnderLock`, which seeds
// from `readTicketFromDisk(args.ticketPath).auditEvents`. Tests inject
// deterministic IDs.
// Exported so the `intake` verb (ticket 04) can dispatch the Triage worker
// against the freshly-written mirror without a second `findTicketByNN` lookup.
export function makeEventIdGenerator(
  existing: readonly { event_id: string }[] = [],
): () => string {
  const re = /^evt-dispatch-(\d+)$/;
  let counter = 0;
  for (const ev of existing) {
    const m = re.exec(ev.event_id);
    if (m && m[1] !== undefined) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > counter) counter = n;
    }
  }
  return () =>
    `evt-dispatch-${(counter += 1).toString().padStart(4, "0")}`;
}

async function readTicketFromDisk(filePath: string): Promise<ParsedTicket> {
  const content = await readFile(filePath, "utf8");
  return parseTicketContent(filePath, content);
}

// Renders the per-ticket context block the dispatch primitive passes to the
// worker as `promptArgs`. The shape matches what `agents/dsf-triage.md` reads
// (`ticket_path`, `feature_slug`, current state) plus an audit tail so the
// worker sees the recent transitions in addition to its own procedure body.
// The leading `NN` of a ticket filename (`<NN>-<slug>.md` in the tracker
// layout `.scratch/<feature>/issues/`). `null` when the filename has no
// numeric prefix, so callers can fall back to a stable literal.
// A ticket that points at a durable spec — a slice. The to-tickets
// template puts `**Source:**` in the metadata block ahead of the `Status:`
// line, which the parser keeps as the ticket's preamble.
function hasSourcePointer(ticket: ParsedTicket): boolean {
  return /\*\*Source:\*\*/.test(ticket.preamble) || /\*\*Source:\*\*/.test(ticket.body);
}

function ticketNumberFromPath(ticketPath: string): string | null {
  const match = /^(\d+)/.exec(basename(ticketPath));
  return match ? (match[1] ?? null) : null;
}

/** The feature-scoped spec path, always relative to the repository root. */
export function specRelativePath(feature: string): string {
  return `.scratch/${feature}/spec.md`;
}

/**
 * A path as the role's workspace sees it: relative when it lives inside the
 * root, absolute when it does not (a root the caller did not scope).
 */
export function renderWorkspacePath(root: string, absolutePath: string): string {
  const rel = relative(root, absolutePath);
  if (rel === "" || rel.startsWith("..")) return absolutePath;
  return rel.split("\\").join("/");
}

export function renderPromptArgs(args: {
  ticket: ParsedTicket;
  feature: string;
  /**
   * The workspace root the role runs in. When given, the paths are rendered
   * relative to it, because that is the tree `read_file` resolves against.
   *
   * The role prompts document `ticket_path` as
   * `.scratch/<feature>/issues/<NN>-<slug>.md` — a relative path — and the
   * renderer used to emit an absolute path under the target repository. On a
   * pinned dispatch the role's workspace is the exact-commit checkout, not the
   * target, so those absolute paths were refused as a workspace escape: run C's
   * verify lost two `read_file` calls to it (corridor-2026-10-22/23).
   */
  root?: string;
}): string {
  const ticketPath =
    args.root === undefined
      ? args.ticket.filePath
      : renderWorkspacePath(args.root, args.ticket.filePath);
  const lines: string[] = [
    // H3 (not H2) so role-prompt sections don't get misclassified when
    // the parser walks the file looking for `## Phase-1 user prompt` /
    // `## Corrective prompt (phase-2 parse failure)` boundaries — see
    // ticket 03.
    "### Context (rendered by dsf dispatch)",
    "",
    `- ticket_path: ${ticketPath}`,
    `- spec_path: ${specRelativePath(args.feature)}`,
    `- feature_slug: ${args.feature}`,
    `- current_state: ${args.ticket.status}`,
    "- paths_are: relative to the workspace root; pass them to `read_file` as given",
    "",
    "### Audit tail (most recent first)",
    "",
  ];
  if (args.ticket.auditEvents.length === 0) {
    lines.push("(no prior audit events)");
  } else {
    for (const event of [...args.ticket.auditEvents].reverse()) {
      // Keep the reason's head AND its trailing binding (`[commit: <sha>; ...]`,
      // `[review: approved; commit <sha>; ...]`, `[verification: ...; commit
      // <sha>; ...]`). Bindings ride at the END of the reason — a plain head
      // truncation hides the exact commit the sub-agent must pin, and the model
      // falls back to an invented SHA (QA sweep 2026-09-25: verify mirrored a
      // fabricated SHA from review's T18 event instead of the T11 pin). The
      // head keeps the human-readable verdict; the bridge elides the middle.
      const reason = event.reason;
      const shown =
        reason.length <= 320
          ? reason
          : `${reason.slice(0, 160)} … ${reason.slice(-140)}`;
      lines.push(
        `- ${event.event_type} ${event.transition_id || "(no-id)"} ` +
          `${event.from_state} -> ${event.to_state} ` +
          `at ${event.timestamp} (${shown})`,
      );
    }
  }
  return lines.join("\n");
}

// Refine workers deliver the spec either as a file they wrote (`uri` +
// `content_sha256`, the canonical artifact shape) or, when the harness leaves
// them no usable write tool, as inline `content`. The engine persists the
// inline shape to `cwd/.scratch/<feature>/spec.md` (ticket 17) and
// canonicalizes the artifact BEFORE the transition decision, so:
//   - `decide` (orchestrator-decide.ts T06) finds the claimed file on disk
//     when it reads `refine_analysis.spec_path`;
//   - the audit trail records a canonical artifact, not a transient inline
//     payload;
//   - downstream roles (implement) read the spec from `.scratch/.../spec.md`.
// Only `specification` artifacts are materialized, and only when they carry
// inline content. A canonical artifact is left untouched.
//
// Persist a feedback block emitted by a Sub-agent to the artifact store
// (ticket 32 / feedback channel). The verify role is the first role wired
// to emit one; the path is designed for any role that does. Each feedback
// block gets its own file keyed by ticket + timestamp so a single ticket's
// multiple verify runs accumulate distinct records for audit.
export async function persistFeedback(args: {
  envelope: Envelope;
  dsfHome: string;
  feature: string;
  ticketNN: string;
}): Promise<void> {
  const { envelope, dsfHome, feature, ticketNN } = args;
  if (
    envelope.feedback === undefined ||
    Object.keys(envelope.feedback).length === 0
  ) {
    return;
  }
  const feedbackRoot = resolve(dsfHome, ".artifacts", "feedback", feature);
  const timestamp = envelope.created_at ?? new Date().toISOString();
  const feedbackPath = resolve(
    feedbackRoot,
    `${ticketNN}-${timestamp.replace(/[:.]/g, "-")}.json`,
  );
  const record = {
    ticket_id: envelope.ticket_id,
    agent: envelope.agent,
    timestamp,
    operation_id: envelope.operation_id,
    feedback: envelope.feedback,
  };
  await mkdir(dirname(feedbackPath), { recursive: true });
  await writeFile(feedbackPath, JSON.stringify(record, null, 2), "utf8");
}

// Ticket 18 / spec-path-misplacement: when the Sub-agent's claimed `uri`
// resolves outside `<cwd>/.scratch/`, the engine relocates the write to
// the canonical fallback instead of producing a stray at the wrong path.
export async function hydrateSpecArtifacts(args: {
  envelope: Envelope;
  cwd: string;
  feature: string;
}): Promise<void> {
  const { envelope, cwd, feature } = args;
  if (envelope.kind !== "refine") return;

  const fallbackPath = resolve(cwd, ".scratch", feature, "spec.md");
  const ts = new Date().toISOString();

  for (const artifact of envelope.output_artifacts) {
    if (artifact.type !== "specification") continue;

    // A specification row that names a file the worker wrote, with no
    // inline content: the worker cannot hash the file (the refine role has
    // no shell and no hash tool), so the engine hashes it here. The
    // worker's file stays authoritative — nothing is transcribed, so
    // nothing can be garbled.
    if (!("content" in artifact) || artifact.content.length === 0) {
      if (artifact.content_sha256 !== undefined) continue;
      const uri = artifact.uri;
      if (uri === undefined) continue;
      const claimed = resolve(cwd, uri);
      if (!isUnderScratch(claimed, cwd)) continue;
      let specContent: string;
      try {
        specContent = await readFile(claimed, "utf8");
      } catch {
        // The file the worker claims is not on disk. The T06 guard will
        // refuse the transition, and it will say the artifact was not
        // produced. Nothing to fill in.
        continue;
      }
      artifact.content_sha256 = createHash("sha256")
        .update(specContent)
        .digest("hex");
      artifact.created_at ??= ts;
      continue;
    }

    const inline = artifact as Envelope["output_artifacts"][number] & {
      content: string;
    };
    const wantsTarget = inline.uri !== undefined && !inline.uri.startsWith("inline://");
    let targetPath: string;
    if (wantsTarget) {
      const claimed = resolve(cwd, inline.uri!);
      // Trust a `uri` only when it stays inside `.scratch/`. A path
      // outside that surface (e.g. `<feature>/spec.md` from a Sub-agent
      // that dropped the `.scratch/` prefix) is relocated to the
      // canonical fallback instead of producing a stray.
      targetPath = isUnderScratch(claimed, cwd) ? claimed : fallbackPath;
    } else {
      targetPath = fallbackPath;
    }

    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, inline.content, "utf8");

    inline.uri = targetPath;
    inline.content_sha256 ??=
      createHash("sha256").update(inline.content).digest("hex");
    inline.created_at ??= ts;
    // Canonicalize: drop the transient inline payload once it is on disk.
    delete (inline as { content?: string }).content;
  }
}

// Returns true when `resolved` is the scratch root itself or a path
// nested under `<cwd>/.scratch/`. Defends against a Sub-agent
// returning a `uri` that escapes the durable-spec surface (ticket 18 /
// spec-path-misplacement).
function isUnderScratch(resolved: string, cwd: string): boolean {
  const rel = relative(cwd, resolved);
  if (rel.startsWith("..") || rel.includes("..\\")) return false;
  return rel === ".scratch" || rel.startsWith(".scratch/");
}

// Runs one dispatch under the per-ticket `flock`. The lock covers both the
// read of the current state and the write that applies the decision so
// concurrent dispatches against the same ticket serialize (ADR-0003).
// Because the verb holds the lock for the entire dispatch lifecycle, the
// rejection path uses `appendAuditEventToTicketLocked` (the canonical
// validator + atomic-write seam) instead of `appendAuditEventToTicket`,
// which would re-acquire the same lock and deadlock against itself.
//
// `cwd` is passed through so the worker's subprocess is rooted at the
// ticket's repo, not at wherever the `dsf` CLI was invoked from. The role
// prompt lookup is handled inside `lib/engine/dispatch.ts` via a package-
// root walk so it stays correct regardless of the worker's cwd.
export async function dispatchUnderLock(args: {
  ticketPath: string;
  feature: string;
  cwd: string;
  // Test seam. When omitted, the lock seeds `generateEventId` from the
  // ticket's existing audit log so IDs continue across multiple
  // invocations on the same ticket (QA r3, Bug 06). Production callers
  // should not set this.
  generateEventId?: () => string;
  // GitHub-path dispatch (ticket 04 / ticket 05). Empty string on the
  // local path. Populated only when trackerKind === "github"; the verb
  // surface refuses the dispatch otherwise (see `handle` below). Ticket
  // 05's GH-path fast-forward branch reads this; ticket 04's threading
  // is purely a non-behavior-change on dispatchUnderLock.
  ghRepo?: string;
  // Production gh / git shell-out (ticket 05). The verb surface
  // defaults this to `defaultGhShellOut` from
  // `lib/engine/verbs/answer-gate-github.ts:47-66` when ghRepo is set;
  // tests inject a cassette. Unused on the local path.
  shellOut?: GhRefineShellOut;
  // Test seam (ticket 06). When set, replaces the real runAgent
  // dispatch. Production callers leave this undefined; the GH-path
  // Sub-agent tests inject a canned-envelope Sub-agent to drive
  // dispatchUnderLock's GH-path absent fallthrough without a live
  // LangGraph subgraph. The agent invocation here is the same
  // `runAgent({ role: "refine", ... })` call the local-path
  // dispatchUnderLock uses; the override is a hook for test cassettes
  // (mirroring the spec-probe / refine-github-path seam pattern).
  runAgentOverride?: (input: import("../dispatch.ts").RunAgentInput) => Promise<Envelope>;
  // Test seam (rerun ticket 13). Pins the `DSF_HOME` the worker workspace
  // (and its per-ticket worktree under `workspace.kind: "worktree"`) is
  // rooted at; matches `RunAgentInput.dsfHomeOverride`. Production callers
  // leave this undefined and get the resolved engine anchor.
  dsfHomeOverride?: string;
}): Promise<DecisionOutcome> {  return await withTicketLock(args.ticketPath, async () => {
    const ticket = await readTicketFromDisk(args.ticketPath);
    // Default event-id generator seeds from the ticket's existing audit log
    // so IDs are unique across multiple invocations on the same ticket
    // (QA r3, Bug 06). Tests can still inject a deterministic generator.
    const generateEventId = args.generateEventId ?? makeEventIdGenerator(ticket.auditEvents);
    // Workspace-relative ticket path for audit events (ticket 09).
    // When dispatch hands an absolute path (CLI resolves from the issue index),
    // audit events embed this relative form so downstream consumers join on
    // `ticket_id` consistently regardless of verb. Derived from the path
    // itself (`.scratch/` anchor) rather than `relative(args.cwd, ...)` so the
    // id does not depend on the caller's cwd (QA r3, Bug 06).
    const ticketPathRelative = canonicalTicketId(args.ticketPath);
    // Note events are produced by the T06 renderers (AC checklist, research,
    // libraries, applicable ADRs). Their `timestamp` is captured at render
    // time, strictly later than `decide()`'s transition `timestamp` (which is
    // captured at dispatch start). To keep the on-disk audit log in
    // non-decreasing timestamp order, we collect note events separately and
    // append them AFTER the decision's transition/rejection event at write
    // time (QA r3, Bug 06).
    const pendingNoteEvents: AuditEvent[] = [];
    const role = roleForState(ticket.status);
    if (role === null) {
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "TICKET_NOT_DISPATCHABLE",
        message:
          `dispatch is not available for state '${ticket.status}'; ` +
          "this state has no dispatchable role (human gates run via " +
          "`dsf answer-gate`; needs-info and wontfix are resolved by other verbs)",
      };
    }

    // A SLICE with no acceptance criterion has nothing to implement
    // against and nothing to verify against. The 2026-10-20 sweep's
    // ticket 05 (FR-3, static assets) shipped with an empty checklist —
    // the spec had no criterion for that requirement — and the verify role
    // invented one ("FR-3") to verify against. A slice with no criterion
    // is not a slice.
    //
    // The check is scoped to a SLICE — a ticket carrying a `**Source:**`
    // pointer at the durable spec. The to-tickets skill's contract is
    // "AC Checklist: Render only from the parent spec", and a slice that
    // renders none of them has broken that contract. A hand-written
    // ticket with no source pointer is the operator's own scoping, and
    // the human gates are there for it.
    if (
      role === "implement" &&
      hasSourcePointer(ticket) &&
      activeChecklistItems(ticket.body).length === 0
    ) {
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "TICKET_NO_ACCEPTANCE_CRITERIA",
        message:
          `ticket ${ticketNumberFromPath(ticket.filePath) ?? "?"} carries no acceptance criterion, ` +
          "so there is nothing to implement against and nothing to verify against; " +
          "the spec needs a criterion for this requirement, or this is not a slice",
      };
    }

    const promptArgs = renderPromptArgs({
      ticket,
      feature: args.feature,
      root: args.cwd,
    });
    // The ticket's `<NN>` from its filename (`<NN>-<slug>.md`), shared by the
    // LangGraph threadId (ticket 11) and the per-ticket worktree scope
    // (ticket 12).
    const ticketNN = ticketNumberFromPath(ticket.filePath) ?? "unknown";
    const timestamp = new Date().toISOString();
    const actor = actorForRole(role);

    // Merge-role context (ticket 09; 2026-09-25 sweep fix): the deterministic
    // merge subgraph pins the T28 audit bindings from the ticket's own audit
    // trail — the T11 implementation commit the human approval referenced, and
    // the review/verification/approval artifact ids from the last T18/T20/T26
    // events — so the merge record carries the real proof ids instead of
    // placeholders and the step-9i gate can resolve them. Every other role
    // ignores these fields.
    const mergeCtx =
      role === "merge"
        ? {
            approvedCommitSha:
              implementationCommitFromAudit(ticket.auditEvents) ?? undefined,
            mergeRecordCtx: {
              ticket_id: ticketPathRelative,
              review_artifact_id:
                reviewApprovalFromAudit(ticket.auditEvents) ?? "review-unknown",
              verification_artifact_id:
                verificationPassFromAudit(ticket.auditEvents) ?? "verification-unknown",
              human_approval_id:
                mergeApprovalFromAudit(ticket.auditEvents) ?? "approval-unknown",
            },
          }
        : {};

    // GH-path absent tracking (ticket 06). When the GH path is in
    // scope (ghRepo set, role === "refine", ticket.status ===
    // "ready-to-spec") and probeGhPrA returns "absent", the dispatch
    // routes the fallthrough to the `gh` CLI seam: run the local
    // Refine Sub-agent for spec content, then call
    // proposeT06FromGhPath to open PR-A. The seam's envelope replaces
    // the Sub-agent's envelope on the decision. We use a flag rather
    // than building a probeEnvelope shape because the seam returns a
    // shape that isn't ready until after the Sub-agent runs.
    let ghPathAbsent = false;

    let envelope: Envelope;
    try {
      // T06 fast-forward (ADR-0020, ticket `t06-fast-forward/01`): when the
      // ticket is in `ready-to-spec` and the durable `.scratch/<feature>/spec.md`
      // is already durable (probe returns `"durable"`), skip the Sub-agent
      // and apply T06 directly with a `dsf-spec-probe` envelope. Every
      // other transition (T07, T08, T09, T11, T13/14/15/16, T17–T29) is
      // unchanged — the probe is T06-only.
      //
      // GH-path fast-forward (ticket 05; ADR-0020): on the GH path
      // (ghRepo set, role === "refine", ticket.status === "ready-to-spec"),
      // the dispatch consults probeGhPrA instead of probeLocalSpec.
      // probeGhPrA returns `"durable"` when PR-A's spec.md matches the
      // dispatch's current iter; the dispatch then writes the probe's
      // `spec_content` to `cwd/.scratch/<feature>/spec.md` so the
      // post-render regenerateAcceptanceChecklist step reads it, and
      // builds a `dsf-spec-probe` envelope via buildGhProbeEnvelope. The
      // GH branch lives BEFORE the local branch so a ticket with both a
      // local spec.md and a remote PR-A routes to the GH path on the GH
      // tracker.
      let probeEnvelope: Envelope | null = null;
      if (
        args.ghRepo !== undefined &&
        args.ghRepo !== "" &&
        args.shellOut !== undefined &&
        role === "refine" &&
        ticket.status === "ready-to-spec"
      ) {
        const currentIter = String(
          t06RoundCount(ticket.auditEvents) + 1,
        );
        const issueNumber = Number.parseInt(ticketNN, 10);
        if (Number.isFinite(issueNumber)) {
          const probe = await probeGhPrA({
            issueNumber,
            repo: args.ghRepo,
            feature: args.feature,
            currentIter,
            shellOut: args.shellOut,
          });
          if (probe.kind === "durable") {
            // Write the durable spec content from PR-A to the local
            // disk so the dispatch's post-render `access(specPath)` at
            // line 455+ finds the file. The fast-forward envelope's
            // `output_artifacts` is empty (matching the local helper);
            // hydrateSpecArtifacts is a no-op here.
            const localSpecPath = resolve(args.cwd, probe.spec_path);
            await mkdir(dirname(localSpecPath), { recursive: true });
            await writeFile(localSpecPath, probe.spec_content, "utf8");
            probeEnvelope = buildGhProbeEnvelope({
              probe,
              ticket,
              ticketNN,
              feature: args.feature,
              currentIter,
              prUrl: probe.pr_url ?? "<missing-pr-url>",
              headSha: probe.head_sha ?? "<missing-head-sha>",
              operationId: randomUUID(),
              timestamp,
            });
          } else {
            ghPathAbsent = true;
          }
        }
      } else if (role === "refine" && ticket.status === "ready-to-spec") {
        const currentIter = String(
          t06RoundCount(ticket.auditEvents) + 1,
        );
        const probe = await probeLocalSpec({
          feature: args.feature,
          cwd: args.cwd,
          currentIter,
        });
        if (probe.kind === "durable") {
          probeEnvelope = buildProbeEnvelope({
            probe,
            ticket,
            ticketNN,
            feature: args.feature,
            currentIter,
            operationId: randomUUID(),
            timestamp,
          });
        }
      }
      if (probeEnvelope !== null) {
        envelope = probeEnvelope;
      } else if (ghPathAbsent && args.shellOut !== undefined && args.ghRepo !== undefined && args.ghRepo !== "") {
        // GH-path absent fallthrough (ticket 06). The Sub-agent
        // (runAgent) generates spec content + writes it to disk; the
        // dispatch then reads it, calls proposeT06FromGhPath to open
        // PR-A, and uses the seam's envelope on the decision. The
        // Sub-agent's envelope is dropped (it carries a transient
        // marker; the seam's envelope stamps `agent: "dsf-refine"`
        // since the local Refine Sub-agent is the worker that
        // produced the spec content). The issue-tracker side
        // effects are the seam's — abstracted via `gh`/`git` CLI
        // through the injected `shellOut`, not a dedicated GitHub
        // Sub-agent.
        const runAgentFn = args.runAgentOverride ?? runAgent;
        const subagentEnvelope = await runAgentFn({
          role,
          promptArgs,
          cwd: args.cwd,
          threadId: threadIdForTicket({
            feature: args.feature,
            ticketNN,
          }),
          ticketScope: { feature: args.feature, nn: ticketNN },
          // The ticket this dispatch is about, and the audit event-id
          // generator. The `append_audit` tool writes the role's note into
          // this ticket's audit trail through the engine's own writer
          // (ticket `implement-tool-surface/04`).
          ticketPath: args.ticketPath,
          generateEventId,
          currentIter:
            role === "refine" && ticket.status === "ready-to-spec"
              ? String(
                  t06RoundCount(ticket.auditEvents) + 1,
                )
              : undefined,
          ...mergeCtx,
        });
        // Hydrate the Sub-agent's inline spec content to disk so we
        // can pass it to proposeT06FromGhPath. Hydration is a no-op
        // when the Sub-agent shipped a canonical artifact (uri + sha)
        // or when it already wrote the file.
        await hydrateSpecArtifacts({
          envelope: subagentEnvelope,
          cwd: args.cwd,
          feature: args.feature,
        });
        const localSpecPath = resolve(args.cwd, ".scratch", args.feature, "spec.md");
        let specFileContent: string;
        try {
          specFileContent = await readFile(localSpecPath, "utf8");
        } catch {
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "GH_PATH_SPEC_CONTENT_MISSING",
            message:
              `GH-path Sub-agent fallthrough failed: ${localSpecPath} was not produced`,
          };
        }
        const issueNumber = Number.parseInt(ticketNN, 10);
        if (!Number.isFinite(issueNumber)) {
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "GH_PATH_INVALID_ISSUE_NUMBER",
            message:
              `GH-path Sub-agent fallthrough failed: ticket NN '${ticketNN}' is not a valid issue number`,
          };
        }
        const ticketSlug = basename(ticket.filePath, ".md").replace(/^\d+-/, "");
        const specRelativePath = `.scratch/${args.feature}/spec.md`;
        const seam = await proposeT06FromGhPath({
          issueNumber,
          repo: args.ghRepo,
          ticketNumber: issueNumber,
          ticketSlug,
          ticketPath: ticket.filePath,
          featureSlug: args.feature,
          specPath: specRelativePath,
          specFileContent,
          integrationBranch: resolveIntegrationBranch(args.cwd),
          shellOut: args.shellOut,
        });
        if (seam.kind === "refused") {
          const event: AuditEvent = {
            event_id: generateEventId(),
            ticket_id: ticketPathRelative,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: "proposeT06FromGhPath-refused",
            reason: `proposeT06FromGhPath refused: ${seam.reason}`,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(args.ticketPath, event);
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "DISPATCH_REJECTED",
            message: seam.reason,
          };
        }
        envelope = seam.envelope;
      } else {
        // Test seam (same hook as the GH-path fallthrough): when the
        // caller supplied a `runAgentOverride`, the local path and the
        // corrective re-dispatch go through it as well, so test cassettes
        // can drive any role without a live model.
        const runAgentFn = args.runAgentOverride ?? runAgent;

        // Rerun tickets 06 / 07 / 11 / 12 / 13: two integrity guards on the
        // implement and review dispatches, evaluated before the sub-agent
        // runs, against the tree the worker commits in. Ticket 11 records
        // guard skips as note events; ticket 12 keeps the staleness guard
        // live under replay; ticket 13 removes the worktree skip by making
        // the reference tree the worker workspace (the dispatch cwd in
        // `local` routing; the per-ticket worktree under `workspace.kind:
        // "worktree"`, opened through the same factory the dispatch
        // primitive uses — idempotent, so a pre-existing worktree resumes).
        const replayActive =
          process.env["REPLAY_SCRIPT"] !== undefined ||
          process.env["DSF_REPLAY_ENVELOPE"] !== undefined;

        const guardApplicable = role === "implement" || role === "review";
        // Ticket 13: the staleness guard is live in worktree mode too (its
        // reference HEAD is the worker tree's), so the only remaining skip
        // cause is the newness guard under replay cassettes — the replay
        // has no real agent commit window to pin a new commit from.
        const guardSkippedForRole = role === "implement" && replayActive;
        if (guardApplicable && guardSkippedForRole) {
          pendingNoteEvents.push({
            event_id: generateEventId(),
            ticket_id: ticketPathRelative,
            event_type: "note",
            transition_id: "",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: "guard-skip",
            reason:
              "t11-commit-newness-guard skipped: replay cassette active (no real agent commit window; commit newness not evaluated)",
            evidence_refs: [],
            timestamp,
          });
          pendingNoteEvents.push({
            event_id: generateEventId(),
            ticket_id: ticketPathRelative,
            event_type: "note",
            transition_id: "",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: "guard-skip",
            reason:
              "t11-commit-completeness-guard skipped: replay cassette active (no real agent commit window; commit completeness not evaluated)",
            evidence_refs: [],
            timestamp,
          });
        }

        // Ticket 13: open the worker workspace before the agent runs so
        // both guards see the tree the worker actually commits in. Under
        // worktree routing this creates (or reuses)
        // `<DSF_HOME>/.worktrees/<feature>/<NN>/`; the subgraph's own
        // surface resolution opens the same tree again. A null
        // `workingHeadSha` (non-git target) no-ops the newness guard; the
        // commit-completeness guard records a `not evaluated` note instead.
        const workerWorkspace =
          guardApplicable && !guardSkippedForRole
            ? await buildDispatchWorkspace({
                cwd: args.cwd,
                dsfHome: args.dsfHomeOverride ?? resolveDsfHome().resolved,
                workspaceConfig: readDsfConfig(args.cwd)?.workspace,
                policyGate: defaultPolicyGate(readDsfConfig(args.cwd)?.policy),
                ticketScope: { feature: args.feature, nn: ticketNN },
              })
            : null;
        const workerRepository = workerWorkspace !== null
          ? new GitRepository({ cwd: workerWorkspace.path })
          : null;
        const spawnHead =
          role === "implement" && workerWorkspace !== null
            ? await workerWorkspace.workingHeadSha()
            : null;

        // Rerun ticket 07: the review's contract pins
        // `reviewed_commit_sha` to the last T11 `[commit: <sha>; …]`
        // binding. When that binding is stale relative to the worker
        // tree's current HEAD (docs/other commits landed after the
        // implementation), the review would build its verdict on a dead
        // diff — refuse before the agent runs, naming both SHAs, so the
        // operator re-runs implement instead. Tickets with no T11
        // binding (weird-but-legal trails) are not blocked here.
        // Ticket 13: under worktree routing the reference HEAD is the
        // per-ticket worktree's, so a main-repo commit that the worker
        // tree does not carry is stale exactly as in local routing.
        if (role === "review" && workerRepository !== null && workerWorkspace !== null) {
          const binding = implementationCommitFromAudit(ticket.auditEvents);
          if (binding !== null) {
            const reviewHead = await workerWorkspace.workingHeadSha();
            if (reviewHead !== null && !sameCommit(binding, reviewHead)) {
              const refusalReason =
                `review dispatch refused: the ticket's last T11 binding ` +
                `[commit: ${binding}] is stale — the worker tree's ` +
                `current HEAD is ${reviewHead.slice(0, 7)}. The review ` +
                "would evaluate a commit that no longer carries the " +
                "implementation. Re-run dsf dispatch so the implement " +
                "agent commits the implementation under review.";
              const event: AuditEvent = {
                event_id: generateEventId(),
                ticket_id: ticketPathRelative,
                event_type: "rejection",
                transition_id: "",
                from_state: ticket.status,
                to_state: ticket.status,
                actor_type: actor.actorType,
                actor_id: actor.actorId,
                operation_id: "t11-binding-staleness-guard",
                reason: refusalReason,
                evidence_refs: [],
                timestamp,
              };
              await appendAuditEventToTicketLocked(args.ticketPath, event);
              return {
                kind: "refused",
                exitCode: 1,
                refusalCode: "DISPATCH_REJECTED",
                message: refusalReason,
              };
            }
          }
        }

        envelope = await runAgentFn({
          role,
          promptArgs,
          cwd: args.cwd,
          // Ticket 11: the production dispatch threads the per-ticket threadId
          // `<feature>-<NN>` (derived from the ticket filename) so LangGraph
          // persists and resumes each ticket's runs under a stable key.
          threadId: threadIdForTicket({
            feature: args.feature,
            ticketNN,
          }),
          // Ticket 12: give the dispatch this ticket's scope so a
          // `workspace.kind: "worktree"` config isolates the worker inside
          // `<DSF_HOME>/.worktrees/<feature>/<NN>/`.
          ticketScope: { feature: args.feature, nn: ticketNN },
          // The commit the verify role and the CI gate must describe
          // (ticket `implementation-ground-truth/04`). Null for every
          // other role, and for these two when the ticket has no T11
          // binding yet.
          pinnedCommitSha: pinnedCommitFor(role, ticket),
          // The ticket this dispatch is about, and the audit event-id
          // generator. The `append_audit` tool writes the role's note into
          // this ticket's audit trail through the engine's own writer
          // (ticket `implement-tool-surface/04`).
          ticketPath: args.ticketPath,
          generateEventId,
          // Refine-only T06 round count (ADR-0020). The Refine subgraph
          // stamps it onto spec.md's frontmatter as `iter` so the
          // spec-probe seam can match on the next T06. Other roles
          // ignore this field.
          currentIter:
            role === "refine" && ticket.status === "ready-to-spec"
              ? String(
                  t06RoundCount(ticket.auditEvents) + 1,
                )
              : undefined,
          ...mergeCtx,
        });

        // Rerun ticket 06: the implement envelope proposing T11 must pin a
        // commit newer than the spawn-time HEAD. A stale/fabricated SHA
        // corrupts the audit `[commit: <sha>; …]` binding the review then
        // trusts, so the refusal happens here — before the transition is
        // recorded.
        //
        // Binding refresh (ticket t11-binding-refresh/01): when the
        // implementation is already committed in HEAD and the agent is just
        // adding an audit note, the agent may amend the existing commit
        // (same SHA) or create a new commit on top. If the proposed SHA
        // equals the current HEAD after the agent runs, it's a valid
        // binding refresh — the implementation is already there, and the
        // envelope just re-binds it. Only refuse when the SHA matches
        // spawn-time HEAD AND the tree has not changed (i.e., no new commit
        // was created and no amendment was made).
        if (
          workerRepository !== null &&
          spawnHead !== null &&
          envelope.kind === "implement" &&
          envelope.proposed_state === "ready-for-ci"
        ) {
          const sha = envelope.implement_analysis?.commit_sha ?? null;
          const shortSpawn = spawnHead.slice(0, 7);
          let refusalReason: string | null = null;
          if (sha === null) {
            refusalReason =
              `implement proposal claims ready-for-ci with commit_sha null; ` +
              "no commit was produced by this dispatch";
          } else if (sha === spawnHead) {
            // Check if the tree has changed since spawn — if so, the agent
            // may have amended the commit or created a new one on top.
            const currentHead = workerWorkspace !== null
              ? await workerWorkspace.workingHeadSha()
              : null;
            if (currentHead !== null && sha === currentHead && sha !== spawnHead) {
              // The SHA equals the current HEAD and is different from spawn-time
              // HEAD, meaning the agent amended the existing commit or created
              // a new one. This is a valid binding refresh — allow it.
            } else if (currentHead !== null && sha === currentHead && sha === spawnHead) {
              // The SHA equals both the current HEAD and spawn-time HEAD,
              // meaning no new commit was created. This is a stale envelope
              // — refuse it.
              refusalReason =
                `implement commit_sha '${sha.slice(0, 7)}' matches the spawn-time ` +
                `HEAD '${shortSpawn}' — create_commit never produced a new ` +
                "commit in this dispatch. Re-run dsf dispatch to let the " +
                "implement agent commit.";
            } else {
              // The SHA does not match the current HEAD — something unexpected
              // happened. Refuse with the original message.
              refusalReason =
                `implement commit_sha '${sha.slice(0, 7)}' matches the spawn-time ` +
                `HEAD '${shortSpawn}' — create_commit never produced a new ` +
                "commit in this dispatch. Re-run dsf dispatch to let the " +
                "implement agent commit.";
            }
          } else if (!(await workerRepository.commitExists(sha))) {
            refusalReason =
              `implement commit_sha '${sha.slice(0, 7)}' does not resolve to ` +
              `a commit object in the worker tree's repo (unknown commit; spawn-time ` +
              `HEAD '${shortSpawn}'). Refusing the T11 proposal.`;
          } else if (!(await workerRepository.isAncestor(spawnHead, sha))) {
            refusalReason =
              `implement commit_sha '${sha.slice(0, 7)}' does not descend ` +
              `from the spawn-time HEAD '${shortSpawn}'. Refusing the T11 ` +
              "proposal so the audit's commit binding stays truthful.";
          }
          if (refusalReason !== null) {
            const event: AuditEvent = {
              event_id: generateEventId(),
              ticket_id: ticketPathRelative,
              event_type: "rejection",
              transition_id: "",
              from_state: ticket.status,
              to_state: ticket.status,
              actor_type: actor.actorType,
              actor_id: actor.actorId,
              operation_id: "t11-commit-newness-guard",
              reason: refusalReason,
              evidence_refs: [],
              timestamp,
            };
            await appendAuditEventToTicketLocked(args.ticketPath, event);
            return {
              kind: "refused",
              exitCode: 1,
              refusalCode: "DISPATCH_REJECTED",
              message: refusalReason,
            };
          }
        }

        // Ticket `t11-commit-completeness/01`: the newness guard above checks
        // that the commit is new and real; it does not check that the commit
        // CARRIES the implementation. A dispatch that staged only the file it
        // edited — leaving the ticket's own test file untracked — produced a
        // commit whose exact-commit pin described a tree the commit could not
        // reproduce: the verify step then reported "17/17 green against
        // commit X" while part of the suite lived in a file X did not
        // contain. This guard reads the worker tree's uncommitted paths and
        // refuses the T11 proposal when the implementation is among them.
        //
        // The check is repo-wide by design: the pin describes the whole tree,
        // so a file the commit does not carry makes the pin unfaithful
        // whatever its origin. The tree is compared against the PROPOSED
        // commit, not against HEAD — a dispatch that made two commits and
        // pinned the earlier one leaves files the pin does not describe, and
        // the guard must see them. The recovery is a new commit on top of
        // the current HEAD: an amended commit does not descend from the
        // spawn-time HEAD, so the newness guard refuses it.
        if (
          role === "implement" &&
          envelope.kind === "implement" &&
          envelope.proposed_state === "ready-for-ci" &&
          workerWorkspace !== null
        ) {
          // Under a replay cassette there is no real agent commit window, so
          // the worker workspace is never opened and the guard is skipped —
          // the skip is recorded in the shared guard-skip note above.
          const proposed = envelope.implement_analysis?.commit_sha ?? undefined;
          const status = await workerWorkspace.workingTreeStatus(proposed);
          if (status === null) {
            pendingNoteEvents.push({
              event_id: generateEventId(),
              ticket_id: ticketPathRelative,
              event_type: "note",
              transition_id: "",
              from_state: ticket.status,
              to_state: ticket.status,
              actor_type: actor.actorType,
              actor_id: actor.actorId,
              operation_id: "t11-commit-completeness-guard",
              reason:
                "t11-commit-completeness-guard not evaluated: the worker tree's git status is unavailable (non-git tree, denied command, or a non-zero exit)",
              evidence_refs: [],
              timestamp,
            });
          } else {
            // The commit itself must carry the implementation. The tree's
            // status cannot say so: a commit that changes only the ticket
            // body leaves a clean tree, so the tree looks complete while
            // the commit describes nothing. That is the same defect class
            // as a commit that is missing the implementation's test file
            // (bug 15), and it is how a binding-refresh dispatch produced
            // an audit-only commit that the verification then pinned.
            //
            // Binding refresh shortcut: if the proposed commit is a descendant
            // of spawn-time HEAD and spawn-time HEAD already carries the
            // implementation, this is a binding refresh — the agent is just
            // adding an audit note on top of an existing implementation.
            const currentHead = await workerWorkspace.workingHeadSha();
            let isBindingRefresh = false;
            if (
              proposed !== undefined &&
              spawnHead !== null &&
              workerRepository !== null &&
              (await workerRepository.isAncestor(spawnHead, proposed))
            ) {
              // Check if spawn-time HEAD already carries the implementation
              // by looking at what the spawn-time HEAD commit contains.
              const spawnFiles = await workerRepository.commitFiles(spawnHead);
              const spawnBearsImplementation = implementationBearingPaths(spawnFiles);
              // If spawn-time HEAD already carries implementation files,
              // and the diff between spawnHead and proposed carries no
              // additional implementation, this is a binding refresh.
              if (spawnBearsImplementation.length > 0) {
                const spawnToProposedPaths = await workerWorkspace.changedPaths(spawnHead, proposed);
                const bearsImplementation = spawnToProposedPaths
                  ? implementationBearingPaths(spawnToProposedPaths)
                  : null;
                isBindingRefresh = bearsImplementation === null || bearsImplementation.length === 0;
              }
            }
            if (!isBindingRefresh) {
              const commitPaths =
                spawnHead !== null
                  ? await workerWorkspace.changedPaths(spawnHead, proposed!)
                  : null;
              const bearsImplementation =
                commitPaths === null
                  ? null
                  : implementationBearingPaths(commitPaths);
              if (bearsImplementation !== null && bearsImplementation.length === 0) {
                const changed = commitPaths ?? [];
                const refusalReason =
                  `implement T11 refused: the proposed commit ${proposed!.slice(0, 7)} changes ` +
                  `only ${changed.length === 0 ? "nothing" : changed.join(", ")} — no implementation. ` +
                  "The commit the event names is the ticket's exact-commit pin, so a commit that " +
                  "carries no implementation makes the verification describe a tree the commit " +
                  "cannot reproduce. Land the implementation in the commit the event names, or " +
                  "report the dispatch honestly.";
                const event: AuditEvent = {
                  event_id: generateEventId(),
                  ticket_id: ticketPathRelative,
                  event_type: "rejection",
                  transition_id: "",
                  from_state: ticket.status,
                  to_state: ticket.status,
                  actor_type: actor.actorType,
                  actor_id: actor.actorId,
                  operation_id: "t11-commit-carries-implementation-guard",
                  reason: refusalReason,
                  evidence_refs: [],
                  timestamp,
                };
                await appendAuditEventToTicketLocked(args.ticketPath, event);
                return {
                  kind: "refused",
                  exitCode: 1,
                  refusalCode: "DISPATCH_REJECTED",
                  message: refusalReason,
                };
              }
            }
            const drift = implementationDrift(status);
            if (drift.length > 0) {
              const refusalReason =
                `implement T11 refused: the worker tree still carries files the commit ` +
                `does not contain: ${drift.join(", ")}. The commit is the ticket's ` +
                "exact-commit pin — a file left out of it is a file the verification " +
                "pin does not describe. Re-run dsf dispatch and commit these files on " +
                "top of the current HEAD — that commit is the ticket's implementation " +
                "commit — or leave them out of the tree.";
              const event: AuditEvent = {
                event_id: generateEventId(),
                ticket_id: ticketPathRelative,
                event_type: "rejection",
                transition_id: "",
                from_state: ticket.status,
                to_state: ticket.status,
                actor_type: actor.actorType,
                actor_id: actor.actorId,
                operation_id: "t11-commit-completeness-guard",
                reason: refusalReason,
                evidence_refs: [],
                timestamp,
              };
              await appendAuditEventToTicketLocked(args.ticketPath, event);
              return {
                kind: "refused",
                exitCode: 1,
                refusalCode: "DISPATCH_REJECTED",
                message: refusalReason,
              };
            }
          }
        }
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // Ticket 01 (qa-e2e-quick-2026-10-19): the typed tool-loop codes —
      // TOOL_LOOP_BUDGET_EXHAUSTED / ENVELOPE_PARSE_FAILED — surface verbatim
      // in refusalCode, the audit reason, and the CLI message, so the failure
      // family is triageable without opening the dispatch log. Legacy
      // DispatchError codes (SPAWN_FAILED, ENVELOPE_EXTRACTION_FAILED) keep
      // the generic DISPATCH_FAILED surface their consumers were built
      // against; non-DispatchError failures also fall back to it.
      const dispatchCode =
        err instanceof DispatchError ? err.code : "DISPATCH_FAILED";
      const event: AuditEvent = {
        event_id: generateEventId(),
        ticket_id: ticketPathRelative,
        event_type: "rejection",
        transition_id: "",
        from_state: ticket.status,
        to_state: ticket.status,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        operation_id: "dispatch-failed",
        reason: `dispatch(${role}): ${dispatchCode} — ${reason}`,
        evidence_refs: [],
        timestamp,
      };
      await appendAuditEventToTicketLocked(args.ticketPath, event);
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: dispatchRefusalCode(err),
        message: `dispatch failed: ${dispatchCode} — ${reason}`,
      };
    }

    // Persist any inline refine artifact before the decision reads it
    // (ticket 17) — see `hydrateSpecArtifacts`. Now also persist feedback
    // (ticket 32 / feedback channel) when present.
    let augmentedTicket: ParsedTicket = ticket;
    if (envelope.kind === "refine") {
      await hydrateSpecArtifacts({
        envelope,
        cwd: args.cwd,
        feature: args.feature,
      });
      // Persist feedback when present (ticket 32 / feedback channel)
      if (envelope.feedback && Object.keys(envelope.feedback).length > 0) {
        await persistFeedback({
          envelope,
          dsfHome: args.dsfHomeOverride ?? resolveDsfHome().resolved,
          feature: args.feature,
          ticketNN,
        });
      }
      // ADR-0014: refine wrote spec.md, so render the body checklist now
      // and feed the post-render body into the decision. The mode is
      // `replace` for the first T06 and `append` for any subsequent T06
      // (re-dispatch after a T09 request_changes). Detection: scan the
      // ticket's audit log for a prior body-checklist render event.
      const specPath = resolve(args.cwd, envelope.refine_analysis.spec_path);
      const hasPriorRender = ticket.auditEvents.some(
        (e) =>
          e.event_type === "note" &&
          e.reason.startsWith("acceptance-criteria checklist"),
      );
      const mode: ChecklistRenderMode = hasPriorRender ? "append" : "replace";
      // Defensive read: in replay-cassette mode the spec artifact is
      // virtual (no inline content, no on-disk file), so the file
      // legitimately does not exist. Skip the render in that case;
      // the body checklist is left untouched.
      let specContent: string | null = null;
      try {
        await access(specPath);
        specContent = await readFile(specPath, "utf8");
      } catch {
        specContent = null;
      }
      // T06 must be backed by the spec it claims. The 13-step procedure
      // validates the envelope's `refine_analysis` (versions + element list)
      // but is a pure function with no filesystem access, so the file-side
      // check the Refine prompt promises — `dsf-refine.md`: "The Orchestrator
      // reads the file you claim and checks `specMetadataMatches` before
      // dispatching; a mismatch is rejected" — has to happen here, where the
      // file is already read for the checklist render. Without it the claim is
      // a self-report: a run that wrote an empty spec while claiming every
      // version and section reached `spec-awaiting-human`, and every human gate
      // keyed off the false claim (QA r3, Bug 04).
      //
      // Scoped to the spec-producing outcome: a refusal (`needs-info`) also
      // carries a `refine_analysis` (the flat arm schema requires it) but
      // writes no spec, so verifying it would refuse a legitimate T07.
      if (envelope.proposed_state === "spec-awaiting-human") {
        const verdict = verifySpecClaim({
          specPath: envelope.refine_analysis.spec_path,
          specContent,
          analysis: envelope.refine_analysis,
          declaresLocation: declaresSpecLocation(envelope.output_artifacts),
        });
        if (!verdict.ok) {
          const rejectionEvent: AuditEvent = {
            event_id: generateEventId(),
            ticket_id: ticketPathRelative,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: envelope.operation_id,
            reason: verdict.reason,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(args.ticketPath, rejectionEvent);
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "SPEC_METADATA_MISMATCH",
            message: verdict.reason,
          };
        }
      }
      if (specContent === null) {
        // No spec.md on disk; proceed with the transition without a
        // body-checklist render. The audit log carries no render note.
      } else {
        // Extract group pointer from ticket preamble for group-scoped checklist render
        const groupId = extractGroupPointerFromPreamble(augmentedTicket.preamble);
        const rendered = computeAcceptanceChecklistUpdate({
          ticket: augmentedTicket,
          specContent,
          mode,
          operationId: envelope.operation_id,
          transitionId: "T06",
          groupId,
        });
        if (!rendered.ok) {
          const rejectionEvent: AuditEvent = {
            event_id: generateEventId(),
            ticket_id: ticketPathRelative,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: envelope.operation_id,
            reason: `acceptance-checklist render failed: ${rendered.reason}`,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(
            args.ticketPath,
            rejectionEvent,
          );
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "ACCEPTANCE_CHECKLIST_RENDER_FAILED",
            message: rendered.reason,
          };
        }
        if (rendered.changed) {
          augmentedTicket = { ...augmentedTicket, body: rendered.newBody };
          // Note event is appended after the decision event at write time
          // so the on-disk log is sorted by timestamp (Bug 06).
          pendingNoteEvents.push(rendered.auditEvent);
        }
      }
      // Render research provenance and resolved libraries from spec.md
      // (ADR-0018 augmentation). Same pattern as the AC checklist render:
      // read spec.md, compute update, apply to augmentedTicket.
      // Bug 03 fix: the compute functions now return `newPreamble`
      // (not `newBody`); the fields live in the preamble metadata
      // block before `Status:`.
      for (const compute of [
        () => computeResearchProvenanceUpdate({
          ticket: augmentedTicket,
          specContent: specContent ?? "",
          operationId: envelope.operation_id ?? "",
          transitionId: "T06",
        }),
        () => computeResolvedLibrariesUpdate({
          ticket: augmentedTicket,
          specContent: specContent ?? "",
          operationId: envelope.operation_id ?? "",
          transitionId: "T06",
        }),
      ]) {
        const result = compute();
        if (!result.ok) {
          const rejectionEvent: AuditEvent = {
            event_id: generateEventId(),
            ticket_id: ticketPathRelative,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: envelope.operation_id,
            reason: `research/libraries render failed: ${result.reason}`,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(args.ticketPath, rejectionEvent);
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "RESEARCH_RENDER_FAILED",
            message: result.reason,
          };
        }
        if (result.changed) {
          augmentedTicket = {
            ...augmentedTicket,
            // Bug 03 fix: the research/libraries fields live in the
            // preamble, so write the new preamble back instead of the
            // body. Previously `body: result.newBody` appended a
            // duplicate `**Research:**` line to the end of the body.
            preamble: "newPreamble" in result ? result.newPreamble : augmentedTicket.preamble,
          };
          // Note event is appended after the decision event at write time
          // so the on-disk log is sorted by timestamp (Bug 06).
          pendingNoteEvents.push(result.auditEvent);
        }
      }
    }
      // Applicable ADRs render reads from the audit trail, not spec.md.
      // Always run it so the field is populated when the ticket has a
      // narrowing event (even in replay-cassette mode where specContent is null).
      {
        const result = computeApplicableAdrsUpdate({
          ticket: augmentedTicket,
          operationId: envelope.operation_id,
          transitionId: "T06",
        });
        if (!result.ok) {
          const rejectionEvent: AuditEvent = {
            event_id: generateEventId(),
            ticket_id: ticketPathRelative,
            event_type: "rejection",
            transition_id: "T06",
            from_state: ticket.status,
            to_state: ticket.status,
            actor_type: actor.actorType,
            actor_id: actor.actorId,
            operation_id: envelope.operation_id,
            reason: `render failed: ${result.reason}`,
            evidence_refs: [],
            timestamp,
          };
          await appendAuditEventToTicketLocked(args.ticketPath, rejectionEvent);
          return {
            kind: "refused",
            exitCode: 1,
            refusalCode: "RESEARCH_RENDER_FAILED",
            message: result.reason,
          };
        }
        if (result.changed) {
          augmentedTicket = {
            ...augmentedTicket,
            // The `**Applicable ADRs:**` field lives in the preamble
            // (Bug 04 fix): `computeApplicableAdrsUpdate` renders against the
            // preamble and returns `newPreamble`. Writing `newBody` here (or
            // guarding on a nonexistent `newPreamble`) silently dropped the
            // narrowed set.
            preamble: result.newPreamble,
          };
          // Note event is appended after the decision event at write time
          // so the on-disk log is sorted by timestamp (Bug 06).
          pendingNoteEvents.push(result.auditEvent);
        }
      }

    let decision = decide({
      envelope,
      ticket: augmentedTicket,
      actor,
      timestamp,
      generateEventId,
      ticketPathRelative,
      model: dispatchModelId(role, args.cwd, args.runAgentOverride !== undefined),
    });

    // F2 (triage-hallucination fix): when the decision layer emits
    // `retry_with_corrective`, re-invoke the Sub-agent once with the
    // corrective prompt appended to the role prompt, then re-decide.
    // The budget is supplied by the decision itself (currently always 1);
    // a second failure converts the decision to `rejection` so a
    // persistently hallucinating model cannot loop.
    let correctiveRoundsLeft =
      decision.kind === "retry_with_corrective" ? decision.retryBudget : 0;
    // Same test seam as the initial dispatch: the corrective re-dispatch
    // also honors a caller-supplied `runAgentOverride`.
    const runAgentFn = args.runAgentOverride ?? runAgent;
    while (decision.kind === "retry_with_corrective" && correctiveRoundsLeft > 0) {
      correctiveRoundsLeft -= 1;
      try {
        envelope = await runAgentFn({
          role,
          promptArgs: `${promptArgs}\n\n## Corrective (fired by orchestrator)\n\n${decision.correctivePrompt}`,
          cwd: args.cwd,
          threadId: threadIdForTicket({
            feature: args.feature,
            ticketNN,
          }),
          ticketScope: { feature: args.feature, nn: ticketNN },
          // The ticket and the event-id generator, so the corrective round's
          // `append_audit` call reaches the same ticket and sequence.
          ticketPath: args.ticketPath,
          generateEventId,
          ...mergeCtx,
        });
      } catch (err) {
        // The corrective re-dispatch itself failed (e.g. transient
        // SpawnError). Convert to a terminal rejection using the
        // original corrective event's reason plus the new cause.
        const reason =
          decision.correctivePrompt +
          ` — corrective re-dispatch failed: ${err instanceof Error ? err.message : String(err)}`;
        return {
          kind: "refused",
          exitCode: 1,
          refusalCode: dispatchRefusalCode(err),
          message: reason,
        };
      }
      // Re-render any per-role artifacts (refine body checklist, etc.)
      // so the augmentedTicket reflects the corrective envelope.
      if (envelope.kind === "refine") {
        await hydrateSpecArtifacts({
          envelope,
          cwd: args.cwd,
          feature: args.feature,
        });
      }
      // Persist feedback when present (ticket 32 / feedback channel)
      if (envelope.feedback && Object.keys(envelope.feedback).length > 0) {
        await persistFeedback({
          envelope,
          dsfHome: args.dsfHomeOverride ?? resolveDsfHome().resolved,
          feature: args.feature,
          ticketNN,
        });
      }
        decision = decide({
          envelope,
          ticket: augmentedTicket,
          actor,
          timestamp,
          generateEventId,
          ticketPathRelative,
          model: dispatchModelId(role, args.cwd, args.runAgentOverride !== undefined),
        });
      if (decision.kind === "retry_with_corrective" && correctiveRoundsLeft === 0) {
        // Budget exhausted on a second failure — convert to terminal rejection.
        const reason =
          `corrective budget exhausted; ${decision.correctivePrompt}`;
        decision = {
          kind: "rejection",
          reason,
          // Ticket 10 (rerun bug 10): the printed refusal reads
          // `decision.reason`, and the persisted audit event must agree
          // with it — the original corrective event's reason ("…re-
          // dispatching with corrective prompt") cannot survive as the
          // terminal event's text.
          auditEvent: { ...decision.auditEvent, reason },
        };
      }
    }

    // After the corrective loop, decision must be `transition` or
    // `rejection`. If somehow a `retry_with_corrective` survives (logic
    // bug, future contract additions), convert it to terminal rejection.
    if (decision.kind === "retry_with_corrective") {
      const reason = `unhandled retry_with_corrective: ${decision.correctivePrompt}`;
      decision = {
        kind: "rejection",
        reason,
        auditEvent: { ...decision.auditEvent, reason },
      };
    }

    if (decision.kind === "rejection") {
      // Use the augmented ticket (post-render body) so the rejection
      // write preserves any body-checklist render the compute already
      // produced. `appendAuditEventToTicketLocked` reads the file, which
      // still has the pre-render body; the dispatch verb owns the
      // post-render body until the final write.
      const draft: TicketDraft = {
        preamble: augmentedTicket.preamble,
        status: augmentedTicket.status,
        body: augmentedTicket.body,
        // Rejection event carries `timestamp` (captured at dispatch start);
        // any note events from the T06 renders have a later timestamp and
        // are appended after the decision event so the on-disk log is
        // sorted by timestamp (Bug 06).
        auditEvents: [
          ...augmentedTicket.auditEvents,
          decision.auditEvent,
          ...pendingNoteEvents,
        ],
        evidenceSha: augmentedTicket.evidenceSha,
        evidenceRecordedAt: augmentedTicket.evidenceRecordedAt,
      };
      await writeTicketAtomically(args.ticketPath, draft);
      return {
        kind: "refused",
        exitCode: 1,
        refusalCode: "DISPATCH_REJECTED",
        // Ticket 10 (rerun bug 10): print the decision's effective reason.
        // For a corrective budget-exhausted rejection it is the conversion
        // reason, not the original corrective event's "…re-dispatching
        // with corrective prompt" text.
        message: decision.reason ?? decision.auditEvent.reason,
      };
    }

    // `decision.newDraft.auditEvents` is `[...originalEvents, transitionEvent]`
    // built from the (now-note-free) augmentedTicket. Note events from the T06
    // renders have a later timestamp than the transition's `timestamp`, so
    // they are appended last to keep the on-disk log in non-decreasing
    // timestamp order (Bug 06).
    if (pendingNoteEvents.length > 0) {
      await writeTicketAtomically(args.ticketPath, {
        ...decision.newDraft,
        auditEvents: [...decision.newDraft.auditEvents, ...pendingNoteEvents],
      });
    } else {
      await writeTicketAtomically(args.ticketPath, decision.newDraft);
    }
    return {
      kind: "applied",
      exitCode: 0,
      transitionId: decision.transitionId,
      fromState: decision.fromState,
      toState: decision.toState,
      event: decision.auditEvent,
    };
  });
}

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const nn = args.positional[0];
  if (nn === undefined || nn === "") {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "TICKET_NOT_SPECIFIED",
      message: "usage: dsf dispatch <NN> [--feature=<slug>]",
    });
    return 1;
  }

  const featureFlag = args.flags["feature"];
  const feature =
    typeof featureFlag === "string" && featureFlag.length > 0
      ? featureFlag
      : null;

  // GH-path dispatch (ticket 04; mirrors `dsf answer-gate`:530-560).
  // The --gh-repo flag threads the GitHub repo slug through to
  // dispatchUnderLock; the tracker-kind detection refuses mismatches
  // before any dispatch work runs.
  const ghRepoFlag = args.flags["gh-repo"];
  const ghRepo =
    typeof ghRepoFlag === "string" && ghRepoFlag.trim().length > 0
      ? ghRepoFlag.trim()
      : "";

  try {
    const lookup = await findTicketByNN(args.cwd, nn, feature);
    if (lookup.kind === "missing") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "TICKET_NOT_FOUND",
        message:
          feature !== null
            ? `no ticket '${nn}' in .scratch/${feature}/issues/`
            : `no ticket '${nn}' in any feature`,
      });
      return 1;
    }
    if (lookup.kind === "ambiguous") {
      const features = lookup.matches.map((m) => m.feature).join(", ");
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "AMBIGUOUS_TICKET",
        message: `ticket '${nn}' exists in multiple features (${features}); pass --feature=<slug> to disambiguate`,
      });
      return 1;
    }

    const trackerKind = await loadTrackerKind(args.cwd);
    if (trackerKind === "github" && ghRepo === "") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "GH_REPO_REQUIRED",
        message:
          "tracker is '# Issue tracker: GitHub'; --gh-repo=<owner/repo> is required to dispatch the GH-path runtime",
      });
      return 1;
    }
    if (trackerKind !== "github" && ghRepo !== "") {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "GH_REPO_NOT_APPLICABLE",
        message:
          `tracker is '${trackerKind}' (not GitHub); --gh-repo=<owner/repo> is only valid on the GH-path runtime`,
      });
      return 1;
    }

    const outcome = await dispatchUnderLock({
      ticketPath: lookup.entry.absolutePath,
      feature: lookup.entry.feature,
      cwd: args.cwd,
      ghRepo,
      // Production shell-out (ticket 05). On the GH path the dispatch's
      // fast-forward branch routes probeGhPrA's three `gh` calls through
      // this. Defaulted at the verb surface so direct dispatchUnderLock
      // callers can pass a cassette via this same field.
      shellOut: defaultGhShellOut,
    });

    if (outcome.kind === "applied") {
      args.stdout.write(
        JSON.stringify({
          kind: "transition",
          transition_id: outcome.transitionId,
          from_state: outcome.fromState,
          to_state: outcome.toState,
          event_id: outcome.event.event_id,
        }) + "\n",
      );
      return 0;
    }

    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: outcome.refusalCode,
      message: outcome.message,
    });
    return 1;
  } catch (err) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: dispatchRefusalCode(err),
      message: err instanceof Error ? err.message : String(err),
    });
    return 1;
  }
};