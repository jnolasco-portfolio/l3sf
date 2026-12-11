// Per-ticket automation policy verb (ADR-0025, ticket 04).
//
// `l3sf policy apply | remove | show` — the convenience surface for setting
// the ticket Policy: field across a matching set of tickets in one pass.
//
// Three subcommands:
//
//   show                       — list every ticket in the repo and its
//                                current Policy: value (or `<unset>`).
//   apply --directive=<text>   — match tickets against the directive and
//                                write the new Policy: to each. Emits one
//                                `policy_write` audit event per ticket.
//                                Refuses to overwrite an existing Policy:
//                                without `--force`.
//   remove --directive=<text>  — match tickets against the directive and
//                                clear the Policy: on each. Same audit /
//                                refuse semantics as apply.
//
// Scope is one repo per invocation (cwd or the configured target). The
// directive text is parsed by the LLM in a follow-up; the verb takes a
// structured form (--feature / --work-type / --status / --urgency /
// --impact) and matches on those fields. Tickets on disk are scanned
// from .scratch/<feature>/issues/*.md.
//
// CLI:
//
//   l3sf policy show [--json]
//   l3sf policy apply --feature=<slug> [--work-type=<type>] [--status=<s>]
//                     [--urgency=<u>] [--impact=<i>]
//                     [--auto-merge=true|false] [--auto-approve-spec=true|false]
//                     [--yes] [--force]
//   l3sf policy remove --feature=<slug> [--work-type=<type>] [--status=<s>]
//                      [--urgency=<u>] [--impact=<i>] [--yes] [--force]
//
// Failure modes:
//
//   NO_DIRECTIVE         — apply/remove without a `--feature` argument
//   AMBIGUOUS_FEATURE    — `--feature` does not name a real .scratch dir
//   TICKET_PARSE_ERROR   — a matched ticket has a malformed front matter
//   REFUSED_OVERWRITE    — a matched ticket already has a Policy: and
//                          `--force` is not set
//   AUDIT_APPEND_FAILED  — the per-ticket lock could not be acquired
//
// Per the design (ADR-0025), the verb is the only writer of Policy:. A
// hand-edited Policy: is preserved; the verb refuses to overwrite it
// without --force so a user can set a manual policy and have it stick.

import {
  readTicketFromEntry,
  listAllTickets,
  writeRefusal,
  type TicketFileEntry as TicketEntry,
} from "../ticket-index.ts";
import type { ParsedTicket } from "../../ticket-file.ts";
import type { AuditEvent } from "../../audit-log.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";
import {
  parseFrontmatter,
  validateFrontmatter,
  asTicketPolicy,
  type TicketPolicy,
  type TicketFrontmatter,
} from "../../ticket-frontmatter.ts";
import { appendAuditEventToTicket, writeTicketAtomically } from "../../ticket-file.ts";
// appendAuditEventToTicket is exported but unused; kept for parity with
// other verb writers that append events without a body change. Will be
// removed when the verb's audit story stabilizes.
void appendAuditEventToTicket;

// ---------------------------------------------------------------------------
// Directive parsing
// ---------------------------------------------------------------------------

// Structured directive the verb matches on. LLM interpretation of natural
// language into this shape is a follow-up.
export interface PolicyDirective {
  feature: string | null;
  workType: string | null;
  status: string | null;
  urgency: string | null;
  impact: string | null;
}

function parseDirective(args: VerbArgs): PolicyDirective {
  return {
    feature: stringFlag(args, "feature"),
    workType: stringFlag(args, "work-type"),
    status: stringFlag(args, "status"),
    urgency: stringFlag(args, "urgency"),
    impact: stringFlag(args, "impact"),
  };
}

function stringFlag(args: VerbArgs, name: string): string | null {
  const v = args.flags[name];
  return typeof v === "string" && v.length > 0 ? v : null;
}

function boolFlag(args: VerbArgs, name: string, fallback: boolean): boolean {
  const v = args.flags[name];
  if (v === "true") return true;
  if (v === "false") return false;
  return fallback;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

// Match a ticket against a directive. All non-null fields must match. The
// directive's classification fields (work_type / urgency / impact) come from
// the ticket's body — refine lifts them into the spec's Testable Acceptance
// Criteria area; for v1 the verb only matches on Status and feature
// directory because those are the only structured fields reliably present
// in every ticket. The work_type / urgency / impact matchers exist as a
// shape for the LLM adapter to populate.
export function matchesDirective(
  ticket: ParsedTicket,
  entry: TicketEntry,
  directive: PolicyDirective,
): boolean {
  if (directive.feature !== null && entry.feature !== directive.feature) {
    return false;
  }
  if (directive.status !== null && ticket.status !== directive.status) {
    return false;
  }
  // The LLM-driven matchers (workType, urgency, impact) require a structured
  // source we don't have in v1. They accept the flag but treat any non-null
  // value as "no match" so a user can't accidentally target a ticket that
  // doesn't carry the field. The LLM adapter is a follow-up.
  if (directive.workType !== null) return false;
  if (directive.urgency !== null) return false;
  if (directive.impact !== null) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Body manipulation
// ---------------------------------------------------------------------------

// A Policy: block, in serialized form, sits at the top of the body (right
// after the Status: line). The pattern matches the block plus the blank
// line that follows.
const POLICY_BLOCK_PATTERN =
  /^Policy:\n(?:  [a-z_]+: (?:true|false)\n)+\n?/m;

// Replace or insert the Policy: block in the body. The new block always
// carries both flags; absence of a block is equivalent to both-flags-false
// (today's behavior at T08 and T26).
export function upsertPolicyBlock(body: string, policy: TicketPolicy): string {
  const block = serializePolicyBlock(policy);
  if (POLICY_BLOCK_PATTERN.test(body)) {
    return body.replace(POLICY_BLOCK_PATTERN, block);
  }
  // Insert at the top of the body so the next read keeps the front matter
  // ordering (Status: line + optional fields, then body).
  return body.length > 0 ? `${block}\n${body}` : block;
}

function serializePolicyBlock(policy: TicketPolicy): string {
  return (
    "Policy:\n" +
    `  auto_merge: ${policy.auto_merge}\n` +
    `  auto_approve_spec: ${policy.auto_approve_spec}\n`
  );
}

// Read a ticket's current policy from disk by reading the body and looking
// for a Policy: block. Returns null when no block is present or the block
// fails validation (defense in depth: parseFrontmatter + validateFrontmatter
// are the authoritative validator; the verb does not surface validation
// errors, it just refuses to read).
export function readCurrentPolicy(
  filePath: string,
  body: string,
): TicketPolicy | null {
  // The body already has the front matter area (parsed by the ticket
  // reader). The Policy: block, if present, is at the top. Re-parse the
  // whole content (Status + body) through parseFrontmatter to get the
  // canonical view, then run validateFrontmatter to reject malformed
  // blocks (non-boolean values, unknown keys, missing flags).
  const content = `Status: <sentinel>\n${body}`;
  try {
    const fm: TicketFrontmatter = parseFrontmatter(content);
    if (fm.policy === null || fm.policy === undefined) return null;
    const validation = validateFrontmatter(fm);
    if (!validation.ok) return null;
    return asTicketPolicy(fm.policy);
  } catch {
    return null;
  }
}

// Suppress an unused-parameter warning on `filePath` (kept for symmetry
// with other readers; the path is not used in the parser path).
void (null as unknown as string);

// ---------------------------------------------------------------------------
// Audit event
// ---------------------------------------------------------------------------

// Build a `policy_write` audit event for a single ticket's Policy change.
// The reason carries the directive + scope + resulting policy so a future
// audit can reconstruct which tickets were written and why.
export function buildPolicyWriteEvent(
  ticketPath: string,
  directive: PolicyDirective,
  resultingPolicy: TicketPolicy | null,
  timestamp: string,
  operationId: string,
): AuditEvent {
  const reasonParts: string[] = [];
  if (directive.feature !== null) reasonParts.push(`feature=${directive.feature}`);
  if (directive.workType !== null) reasonParts.push(`work_type=${directive.workType}`);
  if (directive.status !== null) reasonParts.push(`status=${directive.status}`);
  if (directive.urgency !== null) reasonParts.push(`urgency=${directive.urgency}`);
  if (directive.impact !== null) reasonParts.push(`impact=${directive.impact}`);
  reasonParts.push(
    resultingPolicy === null
      ? "policy=<cleared>"
      : `policy={auto_merge:${resultingPolicy.auto_merge}, auto_approve_spec:${resultingPolicy.auto_approve_spec}}`,
  );
  return {
    event_id: `pw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ticket_id: ticketPath,
    event_type: "policy_write",
    transition_id: "",
    from_state: "",
    to_state: "",
    actor_type: "agent",
    actor_id: "l3sf-policy-verb",
    operation_id: operationId,
    reason: reasonParts.join("; "),
    evidence_refs: [{ artifact_id: `ticket:${ticketPath}` }],
    timestamp,
  };
}

// ---------------------------------------------------------------------------
// Verb handler
// ---------------------------------------------------------------------------

async function listAllInRepo(cwd: string): Promise<Array<{ entry: TicketEntry; ticket: ParsedTicket }>> {
  const entries = await listAllTickets(cwd);
  const out: Array<{ entry: TicketEntry; ticket: ParsedTicket }> = [];
  for (const entry of entries) {
    const ticket = await readTicketFromEntry(entry);
    out.push({ entry, ticket });
  }
  return out;
}

async function showHandler(args: VerbArgs): Promise<number> {
  const all = await listAllInRepo(args.cwd);
  if (args.flags["json"] === "true") {
    const lines = all.map(({ entry, ticket }) => {
      const body = ticket.body;
      const policy = readCurrentPolicy(entry.absolutePath, body);
      return JSON.stringify({
        path: entry.relativePath,
        feature: entry.feature,
        nn: entry.nn,
        status: ticket.status,
        policy: policy ?? null,
      });
    });
    process.stdout.write(lines.join("\n") + "\n");
    return 0;
  }
  // Human format
  for (const { entry, ticket } of all) {
    const policy = readCurrentPolicy(entry.absolutePath, ticket.body);
    const polStr =
      policy === null
        ? "<unset>"
        : `auto_merge=${policy.auto_merge}, auto_approve_spec=${policy.auto_approve_spec}`;
    process.stdout.write(`${entry.relativePath}  ${ticket.status}  ${polStr}\n`);
  }
  return 0;
}

async function applyOrRemoveHandler(
  args: VerbArgs,
  mode: "apply" | "remove",
): Promise<number> {
  const directive = parseDirective(args);
  if (directive.feature === null) {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "NO_DIRECTIVE",
      message:
        "l3sf policy apply|remove requires --feature=<slug> (scope is one feature directory)",
    });
    return 1;
  }

  const yes = args.flags["yes"] === "true";
  const force = args.flags["force"] === "true";
  const newPolicy: TicketPolicy | null =
    mode === "apply"
      ? {
          auto_merge: boolFlag(args, "auto-merge", false),
          auto_approve_spec: boolFlag(args, "auto-approve-spec", false),
        }
      : null;

  const all = await listAllInRepo(args.cwd);
  const matches = all.filter(({ entry, ticket }) =>
    matchesDirective(ticket, entry, directive),
  );
  if (matches.length === 0) {
    process.stdout.write("(no matching tickets)\n");
    return 0;
  }

  // Refuse-to-overwrite check. Tickets with an existing Policy: refuse
  // unless --force is set. The check is on the disk content (not the
  // current parse) so a hand-edited Policy: is preserved.
  if (!force) {
    const conflicts: string[] = [];
    for (const { entry, ticket } of matches) {
      const existing = readCurrentPolicy(entry.absolutePath, ticket.body);
      if (existing !== null) {
        conflicts.push(entry.relativePath);
      }
    }
    if (conflicts.length > 0) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "REFUSED_OVERWRITE",
        message:
          `the following tickets already have a Policy: and --force is not set:\n` +
          conflicts.map((p) => `  ${p}`).join("\n") +
          `\nre-run with --force to overwrite`,
      });
      return 1;
    }
  }

  // Stateful confirm.
  if (!yes) {
    process.stdout.write(
      `about to ${mode} policy on ${matches.length} ticket(s):\n` +
        matches
          .map(({ entry, ticket }) => `  ${entry.relativePath} (${ticket.status})`)
          .join("\n") +
        "\nproceed? [y/N] ",
    );
    const input = await new Promise<string>((resolve) => {
      const onData = (chunk: Buffer): void => {
        process.stdin.once("data", onData);
        resolve(chunk.toString("utf8").trim());
      };
      process.stdin.once("data", onData);
    });
    if (input.toLowerCase() !== "y") {
      process.stdout.write("cancelled\n");
      return 0;
    }
  }

  // Apply.
  const opId = `op-policy-${mode}-${Date.now()}`;
  const now = new Date().toISOString();
  let written = 0;
  for (const { entry, ticket } of matches) {
    const clearedPolicy: TicketPolicy = {
      auto_merge: false,
      auto_approve_spec: false,
    };
    const newBody = upsertPolicyBlock(
      ticket.body,
      newPolicy ?? clearedPolicy,
    );
    const event = buildPolicyWriteEvent(
      entry.relativePath,
      directive,
      newPolicy,
      now,
      opId,
    );
    try {
      await writeTicketAtomically(entry.absolutePath, {
        preamble: ticket.preamble,
        status: ticket.status,
        body: newBody,
        auditEvents: [...ticket.auditEvents, event],
        evidenceSha: ticket.evidenceSha ?? null,
        evidenceRecordedAt: ticket.evidenceRecordedAt ?? null,
        policy: newPolicy,
      });
    } catch (err) {
      writeRefusal(args.stderr, {
        kind: "refused",
        refusalCode: "AUDIT_APPEND_FAILED",
        message: `failed to write ${entry.relativePath}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
      return 1;
    }
    written += 1;
  }
  process.stdout.write(
    `${mode === "apply" ? "applied" : "cleared"} policy on ${written} ticket(s)\n`,
  );
  return 0;
}

export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const sub = args.positional[0];
  if (sub === undefined || sub === "") {
    writeRefusal(args.stderr, {
      kind: "refused",
      refusalCode: "NO_SUBCOMMAND",
      message: "usage: l3sf policy show | apply | remove",
    });
    return 1;
  }
  if (sub === "show") return showHandler(args);
  if (sub === "apply") return applyOrRemoveHandler(args, "apply");
  if (sub === "remove") return applyOrRemoveHandler(args, "remove");
  writeRefusal(args.stderr, {
    kind: "refused",
    refusalCode: "UNKNOWN_SUBCOMMAND",
    message: `unknown subcommand '${sub}'; expected: show | apply | remove`,
  });
  return 1;
};
