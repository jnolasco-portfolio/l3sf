import {
  open,
  readFile,
  rename,
  unlink,
  writeFile,
  mkdir,
  link,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

import {
  canonicalTicketId,
  parseAuditLog,
  serializeAuditEvent,
  validateAuditEvent,
  type AuditEvent,
} from "./audit-log.ts";
import { parseChangelog } from "./refine-spec.ts";
import { parseResolvedDependencies } from "./resolved-dependencies.ts";
import {
  ACCEPTANCE_CRITERION_MARKER_PATTERN,
  formatResearchProvenance,
  type AcceptanceCriterionMarker,
  type ChangelogResearchProvenance,
} from "./refine-analysis.ts";
import {
  isTicketState,
  type TicketState,
} from "./state-machine.ts";
import {
  parseFrontmatter,
  validateFrontmatter,
  asTicketPolicy,
  type TicketFrontmatter,
  type TicketPolicy,
} from "./ticket-frontmatter.ts";

// The Status line comes in two forms. The runtime serializer
// (`serializeTicket`) writes the plain `Status: <state>`. The upstream
// `close` skill writes the bolded `**Status:** <state>`, because
// `docs/agents/triage-labels.md` mandates that form. Both must parse — the
// bolded form is what every ticket closed through the upstream skills
// carries, and refusing it breaks `resume`, `answer-gate`, `pending`, and
// `dispatch` against those tickets.
//
// The alternation is strict on purpose: a partially-bolded line
// (`Status:**` / `**Status:`) is not one of the two supported forms, so it
// is not a Status line at all and the file is rejected. A lenient `\*?\*?`
// would silently accept it and then fail later on the state value.
//
// The bolded form is transitional: `serializeTicket` emits the plain form,
// so the first runtime write normalizes a bolded ticket to plain. Nothing
// is lost in that transition.
export const STATUS_LINE_PATTERN = /^(?:\*\*Status:\*\*|Status:)\s*([^\r\n]*?)\s*$/m;
const AUDIT_HEADING_PATTERN = /^##\s+Audit\s*$/m;
// Source pointer (ADR-0018): `**Source:** <path>` or `Source: <path>` field on
// to-tickets-origin tickets. Triage may read the parent spec to inform
// classification; refine uses the same field for source-pointer-lift.
// The regex accepts the bolded variant because some ticket bodies emit it
// from the upstream `to-tickets` skill (mirroring the STATUS_LINE_PATTERN
// pattern); the unbolded form is what the runtime writes.
const SOURCE_LINE_PATTERN = /^(?:\*\*Source:\*\*|Source:)\s*(\S+)\s*$/m;


export interface ParsedTicket {
  filePath: string;
  status: TicketState;
  /**
   * Bytes that appeared before the `Status:` line on disk (everything from
   * the start of the file up to the line break that immediately precedes
   * `Status:`). Empty string when the file starts with `Status:`. The
   * canonical ticket layout (H1 + metadata block, then `Status:`) puts
   * the title, `**Source:**`, `**Parent:**`, severity, root-cause, and
   * proposed-fix lines here. Capturing the bytes verbatim means a parse →
   * serialize round-trip is byte-equal apart from the status value
   * (ticket 01 / qa-e2e-2026-10-13).
   */
  preamble: string;
  body: string;
  auditEvents: AuditEvent[];
  // Stale-evidence tracking (used by T18/T20 guards in lib/orchestrator-decide.ts).
  evidenceSha: string | null;
  evidenceRecordedAt: string | null;
  // Per-ticket automation policy (ADR-0025). Null (or missing on legacy
  // ticket constructions) when the ticket has no Policy: block. The state
  // machine's T08/T26 guards read this field to decide whether to honor
  // the auto-approve / auto-merge flags.
  policy?: TicketPolicy | null;
}

export interface TicketDraft {
  status: TicketState;
  /**
   * Mirror of `ParsedTicket.preamble`. Required so every engine write
   * carries it through; `serializeTicket` re-emits the preamble before
   * `Status:`. A write that drops the preamble destroys the canonical
   * layout (H1 + metadata block + `**Source:**`) on the first engine
   * write — ticket 01 / qa-e2e-2026-10-13.
   */
  preamble: string;
  body: string;
  auditEvents: AuditEvent[];
  // Stale-evidence tracking (used by T18/T20 guards in lib/orchestrator-decide.ts).
  evidenceSha?: string | null;
  evidenceRecordedAt?: string | null;
  // Per-ticket automation policy (ADR-0025). Mirrors `ParsedTicket.policy`;
  // the l3sf policy verb is the only writer.
  policy?: TicketPolicy | null;
}

export class TicketParseError extends Error {
  readonly issues: ReadonlyArray<{ message: string }>;
  constructor(message: string, issues: ReadonlyArray<{ message: string }> = []) {
    super(message);
    this.name = "TicketParseError";
    this.issues = issues;
  }
}

function splitTicketSections(
  content: string,
): { preamble: string; body: string; auditSection: string } {
  const statusMatch = STATUS_LINE_PATTERN.exec(content);
  const statusStart =
    statusMatch !== null && statusMatch.index !== undefined
      ? statusMatch.index
      : 0;
  const statusEnd = statusStart + (statusMatch?.[0].length ?? 0);

  const auditMatch = AUDIT_HEADING_PATTERN.exec(content);
  const bodyEnd =
    auditMatch !== null && auditMatch.index !== undefined
      ? auditMatch.index
      : content.length;

  // Capture the preamble: every byte from the start of the file to the
  // start of the `Status:` line, EXCLUDING the line break that immediately
  // precedes `Status:`. The serializer re-emits the preamble bytes
  // verbatim followed by a single `\n` separator; skipping the trailing
  // newline here keeps round-trip byte-equal on the canonical layout
  // (`# NN: title\n\n**Metadata**\n\nStatus: ...` → split →
  // serialize). Walking back over a CRLF pair keeps Windows-line-ending
  // files byte-equal too.
  let preambleEnd = statusStart;
  if (preambleEnd > 0 && content[preambleEnd - 1] === "\n") {
    preambleEnd -= 1;
  }
  if (preambleEnd > 0 && content[preambleEnd - 1] === "\r") {
    preambleEnd -= 1;
  }
  const preamble = content.slice(0, preambleEnd);

  // Skip blank lines immediately after the Status line so the body never
  // re-includes the original Status: line on round-trip.
  let bodyStart = statusEnd;
  while (bodyStart < bodyEnd) {
    const ch = content[bodyStart];
    if (ch === "\n" || ch === "\r") {
      bodyStart += 1;
    } else {
      break;
    }
  }

  // Trim trailing whitespace (including trailing newlines) from the body so
  // the serializer can reliably insert its own section separators.
  let trimmedEnd = bodyEnd;
  while (trimmedEnd > bodyStart) {
    const ch = content[trimmedEnd - 1];
    if (ch === "\n" || ch === "\r" || ch === " " || ch === "\t") {
      trimmedEnd -= 1;
    } else {
      break;
    }
  }

  const body = content.slice(bodyStart, trimmedEnd);

  let auditSection = "";
  if (auditMatch !== null && auditMatch.index !== undefined) {
    const after = content.slice(auditMatch.index + auditMatch[0].length);
    const newlineMatch = /^(\r?\n)/.exec(after);
    const auditStart = newlineMatch !== null ? newlineMatch[0].length : 0;
    auditSection = after.slice(auditStart);
  }

  return { preamble, body, auditSection };
}

export async function readTicket(filePath: string): Promise<ParsedTicket> {
  const content = await readFile(filePath, "utf8");
  return parseTicketContent(filePath, content);
}

export function parseTicketContent(
  filePath: string,
  content: string,
): ParsedTicket {
  const statusMatch = STATUS_LINE_PATTERN.exec(content);
  if (statusMatch === null || statusMatch[1] === undefined) {
    throw new TicketParseError(
      `ticket file '${filePath}' has no 'Status:' line near the top`,
    );
  }
  const statusValue = statusMatch[1].trim();
  if (!isTicketState(statusValue)) {
    throw new TicketParseError(
      `ticket file '${filePath}' has an unknown status value '${statusValue}'`,
    );
  }

  // Parse stale-evidence frontmatter fields
  let evidenceSha: string | null = null;
  let evidenceRecordedAt: string | null = null;
  let policy: TicketPolicy | null = null;
  try {
    const fm = parseFrontmatter(content);
    // `parseFrontmatter` normalizes missing keys to `null`, but the interface
    // still permits `undefined`; coalesce defensively to keep the slot narrow.
    evidenceSha = fm.evidence_sha ?? null;
    evidenceRecordedAt = fm.evidence_recorded_at ?? null;
    // ADR-0025: validate the policy block before accepting it. A malformed
    // Policy: is a contract violation; the parser surfaces it as null and
    // the canAutoFire guard refuses to auto-fire (defense in depth).
    if (fm.policy !== null && fm.policy !== undefined) {
      const validation = validateFrontmatter(fm);
      if (validation.ok) {
        policy = asTicketPolicy(fm.policy);
      }
    }
  } catch {
    // Ignore frontmatter parse errors; use defaults
  }

  const { preamble, body, auditSection } = splitTicketSections(content);
  const parsed = parseAuditLog(auditSection);
  if (!parsed.ok) {
    throw new TicketParseError(
      `ticket file '${filePath}' has a malformed '## Audit' section`,
      parsed.issues,
    );
  }

  return {
    filePath,
    status: statusValue,
    preamble,
    body,
    auditEvents: parsed.events,
    evidenceSha,
    evidenceRecordedAt,
    policy,
  };
}

/**
 * Build a `TicketDraft` from a `ParsedTicket`, carrying the preamble +
 * status + body + frontmatter fields through verbatim. Use this when the
 * intent is "produce a draft that, when serialized, reproduces the on-disk
 * file apart from the audit-event delta". Without this helper the call
 * sites routinely dropped `preamble` (ticket 01 / qa-e2e-2026-10-13) and
 * the first engine write stripped the H1 + metadata block.
 *
 * `overrides` shallowly override any field — typically `status`,
 * `auditEvents`, or `body` (when a render replaces the body).
 */
export function cloneParsedDraft(
  parsed: ParsedTicket,
  overrides: Partial<TicketDraft> = {},
): TicketDraft {
  return {
    preamble: parsed.preamble,
    status: parsed.status,
    body: parsed.body,
    auditEvents: [...parsed.auditEvents],
    evidenceSha: parsed.evidenceSha,
    evidenceRecordedAt: parsed.evidenceRecordedAt,
    policy: parsed.policy ?? null,
    ...overrides,
  };
}

// Extracts the `**Acceptance criteria:** <group-id>` pointer from a ticket's
// Y-shape preamble (ADR-0031 § 2). The ticket producer writes the pointer;
// the engine resolves it against the spec's groups to render the ticket's own
// criteria. Returns null when no pointer is present — such a ticket falls
// back to the full active list.
export function extractGroupPointerFromPreamble(preamble: string): string | null {
  const match = /^(?:\*\*Acceptance criteria:\*\*|Acceptance criteria:)\s*(\S+)\s*$/m.exec(preamble);
  if (match === null || match[1] === undefined) return null;
  return match[1].trim();
}

// Extracts the `**Source:** <path>` (or `Source: <path>`) value from a ticket
// body. Returns null when no Source: field is present (to-spec-origin tickets
// have no Source: — the inline `## Spec` block is the source). Triage may
// read the parent spec via this field (ADR-0018); refine's source-pointer-
// lift reads the same path.
export function extractSourcePath(content: string): string | null {
  const match = SOURCE_LINE_PATTERN.exec(content);
  if (match === null || match[1] === undefined) return null;
  return match[1].trim();
}

// Opt-out for the l3sf-research phase (ADR-0017). When the ticket body carries
// `**Research: false**` (or the plain form), refine skips the research call.
// Defaults to `false` (do not opt out — research runs).
const RESEARCH_OPT_OUT_PATTERN = /^(?:\*\*Research:\*\*|Research:)\s*(\S+)\s*$/m;
export function extractResearchOptOut(content: string): boolean {
  const match = RESEARCH_OPT_OUT_PATTERN.exec(content);
  if (match === null || match[1] === undefined) return false;
  return match[1].trim().toLowerCase() === "false";
}

// Opt-in for the web_search tool (ADR-0017 / Q7-B). When the ticket body
// carries `**Web-Search: true**` (or the plain form), refine passes
// `web_search_enabled: true` to the l3sf-research sub-skill. Defaults to
// `false` (gated off — web_search closure throws BraveSearchUnavailableError
// unless explicitly opted in).
const WEB_SEARCH_OPT_IN_PATTERN = /^(?:\*\*Web-Search:\*\*|Web-Search:)\s*(\S+)\s*$/m;
export function extractWebSearchOptIn(content: string): boolean {
  const match = WEB_SEARCH_OPT_IN_PATTERN.exec(content);
  if (match === null || match[1] === undefined) return false;
  return match[1].trim().toLowerCase() === "true";
}

// Research provenance (ADR-0018 augmentation). Extracts the `**Research:**`
// field from a ticket body. Returns the same provenance string the changelog
// carries: "context7=N queries, context7_resolved=M, web_search=N queries,
// anchors=N". Returns null when the field is absent (pre-refine tickets, or
// research was skipped). Triage may use this to surface research status at a
// glance.
const RESEARCH_PROVENANCE_PATTERN =
  /^(?:\*\*Research:\*\*|Research:)\s*(.+?)\s*$/m;
export function extractResearchProvenance(content: string): string | null {
  const match = RESEARCH_PROVENANCE_PATTERN.exec(content);
  if (match === null || match[1] === undefined) return null;
  return match[1].trim();
}

// Derives the `**Research:**` provenance value from a spec.md: the newest
// changelog entry's structured research counts, else a raw `**Research:**`
// grep. Returns null when the spec carries neither, i.e. research was skipped
// or the spec predates the marker.
//
// This is the single source of truth for the value. The engine's
// `computeResearchProvenanceUpdate` and the off-engine `to-tickets` bridge both
// call it, so the bridge cannot fabricate a provenance that contradicts the
// spec it lifted its tickets from (QA r3, Bug 05).
export function researchProvenanceFromSpec(specContent: string): string | null {
  const changelogResult = parseChangelog(specContent);
  const entry = changelogResult.entries[0];
  if (entry?.research != null) {
    return formatResearchProvenance(entry.research);
  }
  return extractResearchProvenance(specContent);
}

// Resolved libraries (ADR-0018 augmentation). Extracts the
// `**Resolved Libraries:**` field and parses each entry as `name@version
// (context7_id)`. Returns an array of parsed entries. Returns empty array
// when the field is absent (pre-refine tickets, or no research ran).
const RESOLVED_LIB_PATTERN =
  /^(?:\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*(.+?)\s*$/m;
const LIB_ENTRY_PATTERN =
  /^(\S+?)@(\S+)\s*\(([^)]+)\)$/;
export interface ResolvedLibrary {
  name: string;
  version: string;
  context7_id: string | null;
}
export function extractResolvedLibraries(content: string): ResolvedLibrary[] {
  const match = RESOLVED_LIB_PATTERN.exec(content);
  if (match === null || match[1] === undefined) return [];
  const raw = match[1].trim();
  const entries: ResolvedLibrary[] = [];
  // Split on comma, parse each entry
  for (const part of raw.split(",").map((s) => s.trim())) {
    if (part.length === 0) continue;
    const entryMatch = LIB_ENTRY_PATTERN.exec(part);
    if (entryMatch !== null && entryMatch[1] !== undefined && entryMatch[2] !== undefined) {
      entries.push({
        name: entryMatch[1].trim(),
        version: entryMatch[2].trim(),
        context7_id: entryMatch[3]?.trim() ?? null,
      });
    }
  }
  return entries;
}

// Extracts resolved libraries from spec.md's `## External Dependencies`
// section. Matches lines of the form:
//   `name@version (context7_id)`
// where version and context7_id are the values refine wrote from the
// ResearchArtifact's external_dependencies entries. Libraries without
// a version or context7_id are omitted from the ticket body field
// (they remain fully listed in spec.md).
const EXTERNAL_DEPS_HEADING_PATTERN =
  /^##\s+External Dependencies\s*$/m;

export function extractResolvedLibrariesFromSpec(
  specContent: string,
): ResolvedLibrary[] {
  const headingMatch = EXTERNAL_DEPS_HEADING_PATTERN.exec(specContent);
  if (headingMatch === null || headingMatch.index === undefined) return [];
  const sectionStart = headingMatch.index + headingMatch[0].length;
  // Find the next `## ` heading or end of content.
  const nextHeading = /^##\s+.+/.exec(
    specContent.slice(sectionStart),
  );
  const sectionEnd =
    nextHeading !== null && nextHeading.index !== undefined
      ? sectionStart + nextHeading.index
      : specContent.length;
  const section = specContent.slice(sectionStart, sectionEnd);
  // The spec's dependency section is parsed by the module that owns its
  // format, so the ticket preamble and the spec cannot drift apart.
  return parseResolvedDependencies(section)
    .filter((record) => record.resolved && record.version !== null)
    .slice(0, 5)
    .map((record) => ({
      name: record.name,
      version: record.version!,
      context7_id: record.context7_id,
    }));
}

// --- Research provenance + resolved libraries render (ADR-0018 augmentation) ---
//
// These render functions mirror the `renderAcceptanceChecklist` /
// `computeAcceptanceChecklistUpdate` pair: a pure render that takes a
// computed provenance string and returns a new body + audit event, and an
// I/O wrapper that extracts the provenance from spec.md and writes the
// re-rendered ticket.
//
// Data source:
// - `**Research:**` provenance: parsed from the latest changelog entry in
//   spec.md by `parseChangelogEntryBlock` (which reads the `**Research:**`
//   line and populates `entry.research`). Falls back to `extractResearchProvenance`
//   on the raw spec content if the changelog parser yields a null research.
// - `**Resolved Libraries:**`: parsed from the `## External Dependencies`
//   section in spec.md, matching `name@version (context7_id)` lines.

// Renders the `**Research:**` field into the ticket body header.
// If `researchProvenance` is null, removes any existing `**Research:**` line.
// If `researchProvenance` is empty string, also removes the line.
function upsertResearchLine(
  body: string,
  provenance: string | null,
): string {
  // Replace existing Research line if present.
  const replaced = body.replace(
    /^(?:\*\*Research:\*\*|Research:)\s*.+?\s*$/m,
    "",
  );
  const cleaned = replaced !== body
    ? replaced.replace(/\n{3,}/g, "\n\n")
    : body;
  // Line does not exist or was removed: nothing to do if null.
  if (provenance === null || provenance.length === 0) return cleaned;
  const line = `**Research:** ${provenance}`;
  const sourceMatch = /^(?:\*\*Source:\*\*|Source:)\s*.+?\s*$/m.exec(cleaned);
  if (sourceMatch !== null && sourceMatch.index !== undefined) {
    const after = sourceMatch.index + sourceMatch[0].length;
    return cleaned.slice(0, after) + "\n" + line + cleaned.slice(after);
  }
  return cleaned + "\n" + line;
}

// Renders the `**Resolved Libraries:**` field into the ticket body header.
// If the libraries array is empty, removes any existing line.
function upsertResolvedLibrariesLine(
  body: string,
  libraries: readonly ResolvedLibrary[],
): string {
  if (libraries.length === 0) {
    return body.replace(
      /^(?:\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*.+?\s*$/m,
      "",
    );
  }
  const entries = libraries
    .map((l) => `${l.name}@${l.version} (${l.context7_id ?? ""})`)
    .join(", ");
  const line = `**Resolved Libraries:** ${entries}`;
  const replaced = body.replace(
    /^(?:\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*.+?\s*$/m,
    line,
  );
  if (replaced !== body) {
    return replaced;
  }
  // Line doesn't exist: insert after Source or Research line.
  const sourceMatch = /^(?:\*\*Source:\*\*|Source:)\s*.+?\s*$/m.exec(body);
  if (sourceMatch !== null && sourceMatch.index !== undefined) {
    const after = sourceMatch.index + sourceMatch[0].length;
    return body.slice(0, after) + "\n" + line + body.slice(after);
  }
  return body + "\n" + line;
}

export function renderResearchProvenanceField(args: {
  readonly researchProvenance: string | null;
  readonly existingBody: string;
}): { newBody: string; changed: boolean } {
  const newBody = upsertResearchLine(args.existingBody, args.researchProvenance);
  return { newBody, changed: newBody !== args.existingBody };
}

export function renderResolvedLibrariesField(args: {
  readonly resolvedLibraries: readonly ResolvedLibrary[];
  readonly existingBody: string;
}): { newBody: string; changed: boolean } {
  const newBody = upsertResolvedLibrariesLine(
    args.existingBody,
    args.resolvedLibraries,
  );
  return { newBody, changed: newBody !== args.existingBody };
}

export function computeResearchProvenanceUpdate(args: {
  readonly ticket: ParsedTicket;
  readonly specContent: string;
  readonly operationId: string;
  readonly transitionId: "T06" | "T09";
}):
  | { ok: true; newPreamble: string; auditEvent: AuditEvent; changed: boolean }
  | { ok: false; reason: string } {
  // Prefer the structured changelog research provenance; fall back to a
  // raw grep of the spec content if the changelog parser didn't populate it.
  // Shared with the off-engine `to-tickets` bridge (QA r3, Bug 05).
  const provenance = researchProvenanceFromSpec(args.specContent);
  // Bug 03 fix: the `**Research:**` line lives in the preamble (the
  // metadata block before `Status:`), not in the body. The previous
  // implementation passed `args.ticket.body` to the renderer, which
  // appended the line to the end of the body — producing a duplicate
  // `**Research:**` line glued (no blank line) to whatever was there
  // (often the last `## Audit` event). Operate on the preamble instead
  // and return the updated preamble so the dispatch verb can write it
  // back to the right region.
  const newPreamble = upsertPreambleResearchLine(args.ticket.preamble, provenance);
  const changed = newPreamble !== args.ticket.preamble;
  const auditEvent: AuditEvent = {
    event_id: `regenerate-research-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ticket_id: canonicalTicketId(args.ticket.filePath),
    event_type: "note",
    transition_id: args.transitionId,
    from_state: "",
    to_state: "",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: args.operationId,
    reason:
      "research provenance re-rendered from spec.md changelog " +
      `(provenance=${provenance ?? "null"})`,
    evidence_refs: [],
    timestamp: new Date().toISOString(),
  };
  if (!validateAuditEvent(auditEvent)) {
    return { ok: false, reason: "built an invalid audit event" };
  }
  return { ok: true, newPreamble, auditEvent, changed };
}

export function computeResolvedLibrariesUpdate(args: {
  readonly ticket: ParsedTicket;
  readonly specContent: string;
  readonly operationId: string;
  readonly transitionId: "T06" | "T09";
}):
  | { ok: true; newPreamble: string; auditEvent: AuditEvent; changed: boolean }
  | { ok: false; reason: string } {
  const libraries = extractResolvedLibrariesFromSpec(args.specContent);
  // Bug 03 fix: see `computeResearchProvenanceUpdate`. `**Resolved Libraries:**`
  // also lives in the preamble; render against the preamble and return
  // the updated preamble.
  const newPreamble = upsertPreambleResolvedLibrariesLine(args.ticket.preamble, libraries);
  const changed = newPreamble !== args.ticket.preamble;
  const auditEvent: AuditEvent = {
    event_id: `regenerate-resolved-libs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ticket_id: canonicalTicketId(args.ticket.filePath),
    event_type: "note",
    transition_id: args.transitionId,
    from_state: "",
    to_state: "",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: args.operationId,
    reason:
      "resolved libraries re-rendered from spec.md External Dependencies " +
      `(libraries=${libraries.length})`,
    evidence_refs: [],
    timestamp: new Date().toISOString(),
  };
  if (!validateAuditEvent(auditEvent)) {
    return { ok: false, reason: "built an invalid audit event" };
  }
  return { ok: true, newPreamble, auditEvent, changed };
}

// Preamble-aware variant of `upsertResearchLine` (Bug 03). The
// `**Research:**` line lives in the ticket's preamble (the metadata
// block before `Status:`), not in the body. Insertion mirrors the
// body's Source-anchored logic but uses the preamble's last metadata
// line as the anchor. When the preamble is empty, append at the end.
function upsertPreambleResearchLine(
  preamble: string,
  provenance: string | null,
): string {
  const replaced = preamble.replace(
    /^(?:\*\*Research:\*\*|Research:)\s*.+?\s*$/m,
    "",
  );
  const cleaned = replaced !== preamble
    ? replaced.replace(/\n{3,}/g, "\n\n")
    : preamble;
  if (provenance === null || provenance.length === 0) return cleaned;
  const line = `**Research:** ${provenance}`;
  // Anchor under `**Source:**` if present, else after the H1 title
  // (`# NN: ...`), else at the end of the preamble.
  const sourceMatch = /^(?:\*\*Source:\*\*|Source:)\s*.+?\s*$/m.exec(cleaned);
  if (sourceMatch !== null && sourceMatch.index !== undefined) {
    const after = sourceMatch.index + sourceMatch[0].length;
    return cleaned.slice(0, after) + "\n" + line + cleaned.slice(after);
  }
  const h1Match = /^#\s+.+?\s*$/m.exec(cleaned);
  if (h1Match !== null && h1Match.index !== undefined) {
    const after = h1Match.index + h1Match[0].length;
    return cleaned.slice(0, after) + "\n" + line + cleaned.slice(after);
  }
  return cleaned + (cleaned.length === 0 ? "" : "\n") + line;
}

// Renders the `**Resolved Libraries:**` value (without the field prefix) as
// `name@version (context7_id), ...`, or null when the list is empty. The
// engine's preamble upsert and the off-engine `to-tickets` bridge share it so
// both write the identical line (QA r3, Bug 05).
export function formatResolvedLibrariesValue(
  libraries: readonly ResolvedLibrary[],
): string | null {
  if (libraries.length === 0) return null;
  return libraries
    .map((l) => `${l.name}@${l.version} (${l.context7_id ?? ""})`)
    .join(", ");
}

// Preamble-aware variant of `upsertResolvedLibrariesLine` (Bug 03).
function upsertPreambleResolvedLibrariesLine(
  preamble: string,
  libraries: readonly ResolvedLibrary[],
): string {
  const value = formatResolvedLibrariesValue(libraries);
  if (value === null) {
    return preamble.replace(
      /^(?:\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*.+?\s*$/m,
      "",
    ).replace(/\n{3,}/g, "\n\n");
  }
  const line = `**Resolved Libraries:** ${value}`;
  const replaced = preamble.replace(
    /^(?:\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*.+?\s*$/m,
    line,
  );
  if (replaced !== preamble) {
    return replaced;
  }
  // Anchor under `**Source:**` or `**Research:**` if present, else H1,
  // else end of preamble.
  const anchorRe = /^(?:\*\*Source:\*\*|Source:|\*\*Research:\*\*|Research:)\s*.+?\s*$/m;
  const m = anchorRe.exec(preamble);
  if (m !== null && m.index !== undefined) {
    const after = m.index + m[0].length;
    return preamble.slice(0, after) + "\n" + line + preamble.slice(after);
  }
  const h1Match = /^#\s+.+?\s*$/m.exec(preamble);
  if (h1Match !== null && h1Match.index !== undefined) {
    const after = h1Match.index + h1Match[0].length;
    return preamble.slice(0, after) + "\n" + line + preamble.slice(after);
  }
  return preamble + (preamble.length === 0 ? "" : "\n") + line;
}

// --- Applicable ADRs render (ADR-0018 per-ticket narrowing) ---

// Parses the **Applicable ADRs:** field from a ticket body.
// Returns null when the field is absent.
const APPLICABLE_ADRS_PATTERN =
  /^(?:\*\*Applicable ADRs:\*\*|Applicable ADRs:)\s*(.+?)\s*$/m;
export function extractApplicableAdrs(content: string): { adrs: string[] } | null {
  const match = APPLICABLE_ADRS_PATTERN.exec(content);
  if (match === null || match[1] === undefined) return null;
  const raw = match[1].trim();
  if (raw.length === 0) return { adrs: [] };
  const adrs = raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  return { adrs };
}

// Renders the `**Applicable ADRs:**` field into the ticket body header.
function upsertApplicableAdrsLine(body: string, adrs: readonly string[]): string {
  if (adrs.length === 0) {
    return body.replace(
      /^(?:\*\*Applicable ADRs:\*\*|Applicable ADRs:)\s*.+?\s*$/m,
      "",
    );
  }
  const line = `**Applicable ADRs:** ${adrs.join(", ")}`;
  const replaced = body.replace(
    /^(?:\*\*Applicable ADRs:\*\*|Applicable ADRs:)\s*.+?\s*$/m,
    line,
  );
  if (replaced !== body) return replaced;
  // Insert after Resolved Libraries or Source line.
  const libMatch = /^(?:\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*.+?\s*$/m.exec(body);
  const sourceMatch = /^(?:\*\*Source:\*\*|Source:)\s*.+?\s*$/m.exec(body);
  let insertAfter = -1;
  if (libMatch !== null && libMatch.index !== undefined) insertAfter = libMatch.index;
  else if (sourceMatch !== null && sourceMatch.index !== undefined) insertAfter = sourceMatch.index;
  if (insertAfter === -1) return body + "\n" + line;
  const matched = body.slice(insertAfter).match(/^(?:\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*.+?\s*$/);
  const after = insertAfter + (matched !== null ? matched[0].length : 0);
  return body.slice(0, after) + "\n" + line + body.slice(after);
}

export function renderApplicableAdrsField(args: {
  readonly applicableAdrs: readonly string[];
  readonly existingBody: string;
}): { newBody: string; changed: boolean } {
  const newBody = upsertApplicableAdrsLine(args.existingBody, args.applicableAdrs);
  return { newBody, changed: newBody !== args.existingBody };
}

// Preamble-aware variant of `upsertApplicableAdrsLine`. The
// `**Applicable ADRs:**` line lives in the ticket's preamble (the metadata
// block before `Status:`), alongside `**Source:**` / `**Research:**` /
// `**Resolved Libraries:**`. `upsertApplicableAdrsLine` operates on the body
// region, so calling it against a parsed ticket inserts a duplicate field in
// the body instead of replacing the preamble line.
function upsertPreambleApplicableAdrsLine(
  preamble: string,
  adrs: readonly string[],
): string {
  if (adrs.length === 0) {
    return preamble
      .replace(
        /^(?:\*\*Applicable ADRs:\*\*|Applicable ADRs:)\s*.+?\s*$/m,
        "",
      )
      .replace(/\n{3,}/g, "\n\n");
  }
  const line = `**Applicable ADRs:** ${adrs.join(", ")}`;
  const replaced = preamble.replace(
    /^(?:\*\*Applicable ADRs:\*\*|Applicable ADRs:)\s*.+?\s*$/m,
    line,
  );
  if (replaced !== preamble) {
    return replaced;
  }
  // Anchor under `**Source:**` / `**Research:**` / `**Resolved Libraries:**`
  // if present, else H1, else end of preamble.
  const anchorRe =
    /^(?:\*\*Source:\*\*|Source:|\*\*Research:\*\*|Research:|\*\*Resolved Libraries:\*\*|Resolved Libraries:)\s*.+?\s*$/m;
  const m = anchorRe.exec(preamble);
  if (m !== null && m.index !== undefined) {
    const after = m.index + m[0].length;
    return preamble.slice(0, after) + "\n" + line + preamble.slice(after);
  }
  const h1Match = /^#\s+.+?\s*$/m.exec(preamble);
  if (h1Match !== null && h1Match.index !== undefined) {
    const after = h1Match.index + h1Match[0].length;
    return preamble.slice(0, after) + "\n" + line + preamble.slice(after);
  }
  return preamble + (preamble.length === 0 ? "" : "\n") + line;
}

export function computeApplicableAdrsUpdate(args: {
  readonly ticket: ParsedTicket;
  readonly operationId: string;
  readonly transitionId: "T06" | "T09";
}):
  | { ok: true; newPreamble: string; auditEvent: AuditEvent; changed: boolean }
  | { ok: false; reason: string } {
  const narrowingEvent = args.ticket.auditEvents.find(
    (e) => e.event_type === "note" && e.reason.startsWith("applicable-adrs narrow"),
  );
  if (narrowingEvent === undefined) {
    return { ok: true, newPreamble: args.ticket.preamble, auditEvent: narrowingEvent as unknown as AuditEvent, changed: false };
  }
  const notes = (narrowingEvent as any).notes as Array<{ action: string; adrs?: string[] }> | null;
  if (notes === null || notes === undefined) {
    return { ok: true, newPreamble: args.ticket.preamble, auditEvent: narrowingEvent as unknown as AuditEvent, changed: false };
  }
  const applicableAdrsEvent = notes.find((n) => n.action === "applicable_adrs");
  if (applicableAdrsEvent === undefined || applicableAdrsEvent.adrs === undefined) {
    return { ok: true, newPreamble: args.ticket.preamble, auditEvent: narrowingEvent as unknown as AuditEvent, changed: false };
  }
  const adrs = applicableAdrsEvent.adrs;
  const newPreamble = upsertPreambleApplicableAdrsLine(args.ticket.preamble, adrs);
  const changed = newPreamble !== args.ticket.preamble;
  const auditEvent: AuditEvent = {
    event_id: `regenerate-applicable-adrs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ticket_id: canonicalTicketId(args.ticket.filePath),
    event_type: "note",
    transition_id: args.transitionId,
    from_state: "",
    to_state: "",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: args.operationId,
    reason: `applicable-adrs re-rendered from audit trail (adrs=${adrs.length})`,
    evidence_refs: [],
    timestamp: new Date().toISOString(),
  };
  if (!validateAuditEvent(auditEvent)) {
    return { ok: false, reason: "built an invalid audit event" };
  }
  return { ok: true, newPreamble, auditEvent, changed };
}
function serializeTicket(draft: TicketDraft): string {
  const parts: string[] = [];
  // Re-emit the preamble (H1 + metadata block + `**Source:**` + …) before
  // the Status line so a parse → serialize round-trip stays byte-equal on
  // the canonical ticket layout. `draft.preamble` is the bytes captured
  // before `Status:` on disk, with the line break that immediately
  // precedes `Status:` already excluded; the join with the Status line
  // re-inserts exactly one separator newline. Ticket 01 / qa-e2e-2026-10-13.
  if (draft.preamble.length > 0) {
    parts.push(draft.preamble);
  }
  parts.push(`Status: ${draft.status}`, "");
  if (draft.body.length > 0) {
    parts.push(draft.body);
    parts.push("");
  }
  parts.push("## Audit");
  if (draft.auditEvents.length > 0) {
    parts.push(draft.auditEvents.map(serializeAuditEvent).join("\n"));
    parts.push("");
  }
  return parts.join("\n");
}
export async function writeTicketAtomically(
  filePath: string,
  draft: TicketDraft,
): Promise<void> {
  const serialized = serializeTicket(draft);
  await writeTicketContentAtomically(filePath, serialized);
}

export async function writeTicketContentAtomically(
  filePath: string,
  content: string,
): Promise<void> {
  const tmpPath = `${filePath}.tmp`;
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  await writeFile(tmpPath, content, "utf8");
  await rename(tmpPath, filePath);
}

// Exclusive-create a ticket's first mirror. `writeTicketContentAtomically`
// unconditionally overwrites its target via `rename`, so it is wrong for a
// brand-new ticket whose NN was allocated by a TOCTOU-prone read
// (`listTicketsInFeature` + `+1`): two concurrent intakes could pick the same
// NN and the second `rename` would silently replace the first's ticket (its
// audit events lost) — and a new ticket has no `flock` yet, so ADR-0003's
// per-ticket lock cannot serialize them. `open(..., "wx")` is the same
// atomic-create primitive the per-ticket lock uses (ADR-0003): the second
// writer fails with EEXIST instead of overwriting. Callers must not use this
// for updating an existing ticket — the atomic `.tmp` + `rename` path above is
// for writes into an already-locked ticket.
export async function writeTicketContentExclusive(
  filePath: string,
  content: string,
): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const handle = await open(filePath, "wx");
  try {
    await handle.writeFile(content, "utf8");
  } finally {
    await handle.close();
  }
}

export function ticketLockPath(filePath: string): string {
  return `${filePath}.lock`;
}

const LOCK_RETRY_BASE_MS = 10;
const LOCK_TIMEOUT_MS = 5_000;
// A lock older than this is considered abandoned — even when the holder
// PID is still alive (PID-recycling, container fork, hung node process).
// Picked at 6× the acquisition timeout so a healthy critical section
// (read-modify-write of a ticket file, typically sub-second) never trips
// the stale path.
const LOCK_STALE_MS = 30_000;
const LOCK_HOLDER_FORMAT_VERSION = 1;

// Per-ticket lock holder record (ADR-0003, QA bug 05 — stale-ticket-lock).
// The dispatch seam and `appendAuditEventToTicket` write this header into
// the lock file at acquisition so a subsequent holder can detect a crashed
// or timed-out previous holder and reclaim the lock instead of wedging the
// ticket. Tests inject raw lock files via direct write; production wires
// never read or write this structure directly.
interface LockHolder {
  readonly v: typeof LOCK_HOLDER_FORMAT_VERSION;
  readonly pid: number;
  readonly started_at: string;
}

function currentLockHolder(): LockHolder {
  return {
    v: LOCK_HOLDER_FORMAT_VERSION,
    pid: process.pid,
    started_at: new Date().toISOString(),
  };
}

async function readLockHolder(lockPath: string): Promise<LockHolder | null> {
  try {
    const text = await readFile(lockPath, "utf8");
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const o = parsed as Record<string, unknown>;
    if (
      o.v === LOCK_HOLDER_FORMAT_VERSION &&
      typeof o.pid === "number" &&
      Number.isFinite(o.pid) &&
      typeof o.started_at === "string"
    ) {
      return o as unknown as LockHolder;
    }
    return null;
  } catch {
    return null;
  }
}

// `process.kill(pid, 0)` probes for liveness without sending a signal.
// Linux/macOS throw ESRCH when the PID is dead, EPERM when the PID is
// alive but we lack permission to signal it. Windows returns true when
// the PID exists in the process table. Treat EPERM / successful probe
// as alive (the process is real); ESRCH and any other throw as dead.
function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EPERM") return true;
    return false;
  }
}

// A lock is stale when either (a) the holder record is missing or
// malformed (the previous holder crashed before writing the header),
// (b) the holder PID is dead, or (c) the holder's start timestamp is
// older than `LOCK_STALE_MS` (PID-recycling / hung process guard).
async function isLockStale(lockPath: string): Promise<boolean> {
  const holder = await readLockHolder(lockPath);
  if (holder === null) return true;
  if (!isPidAlive(holder.pid)) return true;
  const startedAt = Date.parse(holder.started_at);
  if (Number.isFinite(startedAt) && Date.now() - startedAt > LOCK_STALE_MS) {
    return true;
  }
  return false;
}

// Per-ticket serialization (ADR-0003). Node.js has no portable binding for the
// POSIX `flock(2)` syscall, so we implement the same mutex semantics via an
// O_EXCL lockfile: `open(path, "wx")` atomically creates the file or fails
// with EEXIST, and we retry with a small jitter until the lock is acquired.
// Each critical section holds the lock for the entire read-modify-write, and
// the ticket is rewritten atomically via `writeFile(.tmp) + rename` so the
// `Status:` line and `## Audit` section stay consistent.
//
// On EEXIST contention the loop first checks `isLockStale`. A stale lock
// (dead PID, expired timestamp, or no holder header at all — the residue
// from a crashed or killed dispatch) is reclaimed via `unlink` and the
// acquisition is retried without sleeping. A live lock is held; the loop
// sleeps a short jitter and retries until `LOCK_TIMEOUT_MS` elapses, at
// which point it throws with a message that includes the manual reclaim
// command. The lock file carries a JSON `LockHolder` header (PID +
// ISO timestamp) so a subsequent holder can detect staleness.
export async function withTicketLock<T>(
  filePath: string,
  fn: () => Promise<T>,
): Promise<T> {
  const lockPath = ticketLockPath(filePath);
  await mkdir(dirname(lockPath), { recursive: true });
  const start = Date.now();
  let handle: import("node:fs/promises").FileHandle | null = null;
  while (true) {
    // Write the holder header into a unique temp file, then hard-link it into
    // place. `link` is atomic and exclusive (EEXIST if the lock is taken), and
    // — unlike `open(lockPath, "wx")` followed by a separate header write —
    // the lock file is non-empty from the instant it becomes visible. A
    // contender can therefore never observe a live holder's lock as an empty
    // (and thus "stale") file, which is what let two holders coexist and race
    // on the shared `.tmp` write path.
    const tmpPath = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      handle = await open(tmpPath, "wx");
      await handle.writeFile(JSON.stringify(currentLockHolder()), "utf8");
      await link(tmpPath, lockPath);
      try {
        await unlink(tmpPath);
      } catch {
        // best-effort — the temp name is redundant once the link is live.
      }
      break;
    } catch (err) {
      // We lost the race (EEXIST) or hit a real error: drop the temp file and
      // the handle before deciding how to proceed.
      if (handle !== null) {
        try {
          await handle.close();
        } catch {
          // best-effort — the handle may already be closed.
        }
        handle = null;
      }
      try {
        await unlink(tmpPath);
      } catch {
        // best-effort — the temp file may already be gone.
      }
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw err;
      }
      if (await isLockStale(lockPath)) {
        // Reclaim: unlink the stale lock and retry the O_EXCL create
        // without sleeping. If another contender reclaimed it first
        // the next open fails with EEXIST again and we loop normally.
        try {
          await unlink(lockPath);
        } catch {
          // best-effort — race with another reclaim is fine.
        }
        continue;
      }
      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new Error(
          `Timed out waiting for ticket lock '${lockPath}' after ${LOCK_TIMEOUT_MS}ms — ` +
            `to reclaim manually: rm -f '${lockPath}'`,
        );
      }
      const sleep = LOCK_RETRY_BASE_MS + Math.floor(Math.random() * 10);
      await new Promise((r) => setTimeout(r, sleep));
    }
  }
  try {
    return await fn();
  } finally {
    if (handle !== null) {
      try {
        await handle.close();
      } catch {
        // best-effort — handle may already be closed if the inner fn
        // disposed it (rare; the close here is the canonical cleanup).
      }
    }
    try {
      await unlink(lockPath);
    } catch {
      // best-effort cleanup — the lock may already be gone.
    }
  }
}

export async function appendAuditEventToTicket(
  filePath: string,
  event: AuditEvent,
): Promise<ParsedTicket> {
  if (!validateAuditEvent(event)) {
    throw new Error("refusing to append an invalid audit event");
  }
  return withTicketLock(filePath, async () => {
    const current = await readTicket(filePath);
    const draft: TicketDraft = cloneParsedDraft(current, {
      auditEvents: [...current.auditEvents, event],
    });
    await writeTicketAtomically(filePath, draft);
    return { ...current, auditEvents: draft.auditEvents };
  });
}

// Same body as `appendAuditEventToTicket` minus the `withTicketLock`
// acquisition. The dispatch verb holds the per-ticket `flock` for the
// entire dispatch lifecycle (CLI ticket 03: "acquires the per-ticket flock
// before reading and writing; releases on exit, success or failure"), so
// the lock-acquiring variant would deadlock against itself. The `_Locked`
// suffix is the same convention Node.js uses for "expects lock held"
// primitives — callers must be inside a `withTicketLock` callback.
export async function appendAuditEventToTicketLocked(
  filePath: string,
  event: AuditEvent,
): Promise<ParsedTicket> {
  if (!validateAuditEvent(event)) {
    throw new Error("refusing to append an invalid audit event");
  }
  const current = await readTicket(filePath);
  const draft: TicketDraft = cloneParsedDraft(current, {
    auditEvents: [...current.auditEvents, event],
  });
  await writeTicketAtomically(filePath, draft);
  return { ...current, auditEvents: draft.auditEvents };
}

// ---------------------------------------------------------------------------
// Acceptance-criteria render (ADR-0014).
//
// `spec.md ## Testable Acceptance Criteria` is the canonical AC list (see
// ADR-0013's lift). The ticket body's `- [ ]` checklist is a render, not a
// separate source. This module owns the parse, the render, and the I/O
// wrapper that updates the ticket file and emits the audit event.
// ---------------------------------------------------------------------------

export interface ParsedAcceptanceCriterion {
  // The AC text with the inline marker still attached, e.g.
  // "Given X, when Y, then Z _(lifted)_" for a "lifted" AC. The leading
  // "- [ ] " checkbox and the list ordinal are stripped; the marker is not.
  // See `cleanText` for the marker-free form the body checklist renders.
  readonly text: string;
  // The cleaned AC line suitable for the body checklist, WITHOUT the marker
  // and WITHOUT the leading "- [ ] " checkbox or list ordinal. The render
  // adds the prefix.
  readonly cleanText: string;
  // The inline marker, or null if the AC is unmarked. The render does not
  // read the marker's value: only `dropped` (derived from it) affects the
  // output, so an unmarked AC renders exactly like any other active one.
  readonly marker: AcceptanceCriterionMarker | null;
  // True if the AC carries a `_(dropped)_` marker. Dropped items never
  // appear in the body checklist's active list; they go to the dropped
  // subsection.
  readonly dropped: boolean;
  // The id of the requirement group the criterion sits under, e.g. "FR-1"
  // for a criterion authored under `### FR-1 — CLI add` (ADR-0031 § 1).
  // Null when the criterion is not under a subsection — either because the
  // spec's criteria section has no subsections at all, or because the
  // criterion was authored above the first one.
  readonly groupId: string | null;
  // The heading text of the group the criterion sits under: the remainder of
  // the subsection heading line after the id, e.g. "CLI add" for
  // `### FR-1 — CLI add`. Null when the criterion is not under a subsection.
  readonly groupHeading: string | null;
}

// One requirement group's criteria — the `### FR-1 — CLI add` subsection of
// the spec's `## Testable Acceptance Criteria` section (ADR-0031 § 1). The
// group is the machine-readable link between the spec's criteria and the
// requirement they serve: `## Functional Requirements` items carry the ids
// the subsections name.
export interface ParsedAcceptanceCriterionGroup {
  // The group's id — the heading's leading id-shaped run: the leading run of
  // `[A-Za-z0-9_.-]` characters, after any markdown emphasis characters are
  // removed. e.g. "FR-1" for `### FR-1 — CLI add`, and the same "FR-1" for
  // `### FR-1: CLI add` and `### FR-1—CLI add`.
  //
  // Ids are expected to be unique within a spec. The parser does NOT
  // enforce it: two subsections sharing an id yield two groups with that id,
  // and a consumer resolving by id finds the first.
  readonly id: string;
  // The group's heading text — the remainder of the heading line after the
  // id, with at most one separator character (`-`, `—`, `–`, `:`) and its
  // surrounding whitespace trimmed. e.g. "CLI add" for `### FR-1 — CLI add`.
  readonly heading: string;
  // The group's active criteria, in document order.
  readonly active: readonly ParsedAcceptanceCriterion[];
  // The group's dropped criteria, in document order.
  readonly dropped: readonly ParsedAcceptanceCriterion[];
}

export interface ParsedAcceptanceCriteria {
  // Active ACs (every criterion that does not carry a `_(dropped)_` marker).
  readonly active: readonly ParsedAcceptanceCriterion[];
  // Dropped ACs (every criterion that carries a `_(dropped)_` marker).
  readonly dropped: readonly ParsedAcceptanceCriterion[];
  // The requirement groups, one per `###` subsection of the criteria
  // section, in document order. Every `###` in the section opens a group,
  // including a prose one (`### Notes`) — the parser does not second-guess
  // the author. Empty when the section has no subsections, or has no
  // `## Testable Acceptance Criteria` section at all: a spec that predates
  // ADR-0031 keeps today's flat shape and no groups.
  //
  // The flat `active` / `dropped` lists above are the section's criteria in
  // document order; the groups partition them, minus any criterion authored
  // outside a group (above the first `###`). Grouping is additive: it never
  // changes the flat view.
  readonly groups: readonly ParsedAcceptanceCriterionGroup[];
  // The spec_version from the spec.md frontmatter.
  readonly specVersion: string;
  // The acceptance_criteria_version from the spec.md frontmatter.
  readonly acceptanceCriteriaVersion: string;
}

const TESTABLE_AC_HEADING = "## Testable Acceptance Criteria";
const FRONTMATTER_VERSION_PATTERN = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*"?(.*?)"?\s*$/m;

function readFrontmatterVersions(
  content: string,
): { specVersion: string; acceptanceCriteriaVersion: string } | null {
  const frontmatterMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (frontmatterMatch === null || frontmatterMatch[1] === undefined) return null;
  const block = frontmatterMatch[1];
  const specMatch = FRONTMATTER_VERSION_PATTERN.exec(block);
  if (specMatch === null) return null;
  // Re-anchor for the second key
  const acPattern = new RegExp(
    `^acceptance_criteria_version\\s*:\\s*"?([^"\\r\\n]+)"?\\s*$`,
    "m",
  );
  const acMatch = acPattern.exec(block);
  if (acMatch === null) return null;
  // The specMatch was at the start of the block; rebuild from scratch.
  const specVersion = (block.match(/^spec_version\s*:\s*"?([^"\r\n]+)"?\s*$/m) ?? [])[1];
  const acVersion = (block.match(/^acceptance_criteria_version\s*:\s*"?([^"\r\n]+)"?\s*$/m) ?? [])[1];
  if (specVersion === undefined || acVersion === undefined) return null;
  return { specVersion, acceptanceCriteriaVersion: acVersion };
}

// Pulls the body of the `## Testable Acceptance Criteria` section out of
// the spec content. Returns the section body, or null if the section is
// missing. Stops at the next `## ` heading.
function extractTestableAcceptanceCriteriaSection(
  content: string,
): string | null {
  const headingPattern = /^##\s+(.+?)\s*$/gm;
  const headings: Array<{ name: string; start: number; end: number }> = [];
  for (const match of content.matchAll(headingPattern)) {
    const name = (match[1] ?? "").trim();
    const start = match.index ?? 0;
    const end = start + match[0].length;
    headings.push({ name, start, end });
  }
  const target = headings.find((h) => h.name === "Testable Acceptance Criteria");
  if (target === undefined) return null;
  const nextHeading = headings.find((h) => h.start > target.start);
  const end = nextHeading !== undefined ? nextHeading.start : content.length;
  return content.slice(target.end, end);
}

// Removes markdown emphasis markers from a heading's text, keeping the
// emphasised content.
//
// Only a matched pair is removed: `**FR-1**` and `*FR-1*` and `` `FR-1` ``
// lose their markers, but a lone `_` between word characters (`FR_1`) does
// not — `_` is also an id character, and stripping it would spell one id
// two ways (ADR-0031 § 1).
function stripMarkdownEmphasis(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(?<![A-Za-z0-9])\*(?!\s)(.+?)(?<!\s)\*(?![A-Za-z0-9])/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(?<![A-Za-z0-9_])_(?!\s)(.+?)(?<!\s)_(?![A-Za-z0-9_])/g, "$1");
}

// Parses one `###` subsection heading of the criteria section into the
// group's id and its heading text (ADR-0031 § 1).
//
// The id is the heading's leading id-shaped run — the leading run of
// `[A-Za-z0-9_.-]` characters, after any markdown emphasis characters are
// removed. It is NOT the heading's first whitespace token: a token taken
// verbatim would spell one requirement two ways (`### FR-1 — CLI add`
// yields `FR-1` but `### FR-1: CLI add` yields `FR-1:`), and the join in
// § 2 would then fail silently onto the full-list fallback.
//
// The heading text is the remainder of the line, with at most one separator
// character (`-`, `—`, `–`, `:`) and its surrounding whitespace trimmed.
//
// Returns null when the line is not a `###` heading, or when it carries no
// id-shaped run — such a heading opens no group and the caller treats it as
// ordinary prose.
function parseAcceptanceCriterionGroupHeading(
  rawLine: string,
): { id: string; heading: string } | null {
  const match = /^###\s+(.+?)\s*$/.exec(rawLine);
  if (match === null) return null;
  // Strip markdown emphasis so `### **FR-1** — CLI add` reads the same as
  // `### FR-1 — CLI add`. Only a PAIRED emphasis run is stripped: `_` is
  // also an id character, so a lone `_` between word characters (`FR_1`)
  // must survive — stripping it would spell one id two ways.
  const rest = stripMarkdownEmphasis((match[1] ?? "").trim());
  if (rest.length === 0) return null;
  // The id is the leading id-shaped run. The heading text is whatever
  // follows it, minus one separator character and its surrounding
  // whitespace.
  const idMatch = /^([A-Za-z0-9_.-]+)(.*)$/.exec(rest);
  if (idMatch === null) return null;
  const id = idMatch[1] ?? "";
  if (id.length === 0) return null;
  const remainder = (idMatch[2] ?? "").trim();
  const heading = remainder.replace(/^[-—–:]\s*/, "").trim();
  return { id, heading };
}

// Parses one line of the `## Testable Acceptance Criteria` section into an
// AC, carrying its inline marker (or null). Lines that are neither a dash
// list nor a numbered list are ignored; prose between ACs is dropped, and
// the section's `###` headings are consumed by the caller as group
// boundaries rather than parsed here.
function parseAcceptanceCriterionLine(
  rawLine: string,
  groupId: string | null = null,
  groupHeading: string | null = null,
): ParsedAcceptanceCriterion | null {
  // Accept three list formats:
  // 1. `- [ ] AC-1: ...` and `- [x] AC-1: ...` (checkbox with optional label)
  // 2. `- AC-1: ...` and `- AC1: ...` (plain dash list with label)
  // 3. `1. ...` and `2. ...` (numbered list — common LLM output)
  //
  // Return the content text (with leading ordinal/label stripped) or null if not
  // an AC line.
  let body: string;
  const checkboxOrDash = /^-\s*(?:\[[ x]\]\s+|AC-?\d*:\s*)?(.+?)\s*$/.exec(rawLine);
  if (checkboxOrDash !== null) {
    body = (checkboxOrDash[1] ?? "").trim();
  } else {
    const numbered = /^(\d+\.?\s*)(.+?)\s*$/.exec(rawLine);
    if (numbered === null) return null;
    body = (numbered[2] ?? "").trim();
  }
  if (!body) return null;
  const markerMatch = ACCEPTANCE_CRITERION_MARKER_PATTERN.exec(body);
  if (markerMatch === null) {
    return {
      text: body,
      cleanText: body,
      marker: null,
      dropped: false,
      groupId,
      groupHeading,
    };
  }
  const marker = markerMatch[1] as AcceptanceCriterionMarker;
  const stripped = body
    .replace(ACCEPTANCE_CRITERION_MARKER_PATTERN, "")
    .trim();
  return {
    text: body,
    cleanText: stripped,
    marker,
    dropped: marker === "dropped",
    groupId,
    groupHeading,
  };
}

export function parseAcceptanceCriteriaFromSpec(
  specContent: string,
): ParsedAcceptanceCriteria {
  const versions = readFrontmatterVersions(specContent);
  const specVersion = versions?.specVersion ?? "";
  const acceptanceCriteriaVersion = versions?.acceptanceCriteriaVersion ?? "";
  const section = extractTestableAcceptanceCriteriaSection(specContent);
  if (section === null) {
    return {
      active: [],
      dropped: [],
      groups: [],
      specVersion,
      acceptanceCriteriaVersion,
    };
  }
  const lines = section.split(/\r?\n/);
  const active: ParsedAcceptanceCriterion[] = [];
  const dropped: ParsedAcceptanceCriterion[] = [];
  // The groups, in document order. A group is created when its `###`
  // subsection heading is seen; criteria authored before the first heading
  // belong to no group and are only in the flat lists.
  const groups: Array<{
    id: string;
    heading: string;
    active: ParsedAcceptanceCriterion[];
    dropped: ParsedAcceptanceCriterion[];
  }> = [];
  let currentGroup: (typeof groups)[number] | null = null;
  for (const line of lines) {
    // A `###` heading opens a group. It is never a criterion: the criterion
    // regex below requires a leading `-` or a numbered ordinal, so the
    // heading cannot be mistaken for one.
    const heading = parseAcceptanceCriterionGroupHeading(line);
    if (heading !== null) {
      currentGroup = {
        id: heading.id,
        heading: heading.heading,
        active: [],
        dropped: [],
      };
      groups.push(currentGroup);
      continue;
    }
    const parsed = parseAcceptanceCriterionLine(
      line,
      currentGroup?.id ?? null,
      currentGroup?.heading ?? null,
    );
    if (parsed === null) continue;
    if (parsed.dropped) {
      dropped.push(parsed);
      currentGroup?.dropped.push(parsed);
    } else {
      active.push(parsed);
      currentGroup?.active.push(parsed);
    }
  }
  return {
    active,
    dropped,
    groups: groups.map((g) => ({
      id: g.id,
      heading: g.heading,
      active: g.active,
      dropped: g.dropped,
    })),
    specVersion,
    acceptanceCriteriaVersion,
  };
}

/**
 * The ticket body's ACTIVE acceptance criteria — the `- [ ]` items before
 * any `### Dropped` heading.
 *
 * A ticket with none of them has nothing to implement against and nothing
 * to verify against. The 2026-10-20 sweep's ticket 05 (FR-3, static
 * assets) shipped with an empty checklist — the spec had no criterion for
 * that requirement — and the verify role invented one ("FR-3") to verify
 * against. The engine refuses such a ticket at the implement dispatch
 * instead (see `TICKET_NO_ACCEPTANCE_CRITERIA` in
 * `lib/engine/verbs/dispatch.ts`).
 */
export function activeChecklistItems(body: string): readonly string[] {
  return splitBodyChecklist(body).activeLines.map((line) => line.trim());
}

export type ChecklistRenderMode = "replace" | "append";

export interface RenderedChecklist {
  // Active `- [ ] <text>` lines, no markers.
  readonly activeLines: readonly string[];
  // Dropped items, formatted as `### Dropped` subsection lines (no heading).
  // Empty when there are no dropped items.
  readonly droppedLines: readonly string[];
}

// The body checklist lives between the front matter and the first `## `
// heading. We identify the existing checklist by:
const CHECKLIST_ITEM_PATTERN = /^-\s+\[[ x]\]\s+(.+?)\s*$/;
const DROPPED_HEADING_PATTERN = /^###\s+Dropped\s*$/;

// Extracts the existing checklist from the ticket body. Returns:
// - `activeLines`: the `- [ ]` items before any `### Dropped` heading
// - `droppedBlock`: the raw `### Dropped` block, or null if absent
// - `frontMatter`: everything before the first `- [ ]` item
// - `afterChecklist`: everything after the checklist region
function splitBodyChecklist(body: string): {
  frontMatter: string;
  activeLines: string[];
  droppedBlock: string | null;
  afterChecklist: string;
} {
  const lines = body.split(/\r?\n/);
  let firstChecklistIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (CHECKLIST_ITEM_PATTERN.test(lines[i] ?? "")) {
      firstChecklistIdx = i;
      break;
    }
  }
  if (firstChecklistIdx === -1) {
    return {
      frontMatter: body,
      activeLines: [],
      droppedBlock: null,
      afterChecklist: "",
    };
  }
  const frontMatter = lines.slice(0, firstChecklistIdx).join("\n");
  // Find the dropped heading (if any) within or after the checklist.
  let droppedIdx = -1;
  for (let i = firstChecklistIdx; i < lines.length; i += 1) {
    if (DROPPED_HEADING_PATTERN.test(lines[i] ?? "")) {
      droppedIdx = i;
      break;
    }
    if (/^##\s+/.test(lines[i] ?? "")) {
      // Reached a `## ` section before any `### Dropped`; stop searching.
      break;
    }
  }
  let activeEnd = lines.length;
  let droppedBlock: string | null = null;
  if (droppedIdx !== -1) {
    activeEnd = droppedIdx;
    // Find the next `## ` or `### ` heading after `### Dropped` to bound
    // the dropped block.
    let droppedEnd = lines.length;
    for (let i = droppedIdx + 1; i < lines.length; i += 1) {
      if (/^##\s+/.test(lines[i] ?? "")) {
        droppedEnd = i;
        break;
      }
    }
    droppedBlock = lines.slice(droppedIdx, droppedEnd).join("\n");
  }
  const activeLines = lines
    .slice(firstChecklistIdx, activeEnd)
    .filter((l) => CHECKLIST_ITEM_PATTERN.test(l ?? ""));
  const afterChecklist = lines.slice(activeEnd).join("\n");
  return { frontMatter, activeLines, droppedBlock, afterChecklist };
}

// Renders the body checklist from parsed spec ACs and the existing body.
// mode === "replace": the active list is the full spec.md active list
//   (overwriting the previous body checklist).
// mode === "append": items in spec.md that are not already in the
//   existing body checklist are appended; existing items (including
//   `- [x]` marks) are preserved.
//
// The render takes `specActive` and `specDropped` as separate inputs so
// dropped items never leak into the active list, even when the caller
// forgot to filter them out.
//
// If `groupId` is provided, only that group's active/dropped criteria are
// rendered. No pointer or an invalid pointer falls back to the flat lists.
export function renderAcceptanceChecklist(args: {
  readonly specActive: readonly ParsedAcceptanceCriterion[];
  readonly specDropped: readonly ParsedAcceptanceCriterion[];
  readonly existingBody: string;
  readonly mode: ChecklistRenderMode;
  readonly groupId?: string | null;
}): RenderedChecklist {
  const { activeLines } = splitBodyChecklist(args.existingBody);
  const existingCleanTexts = new Set(
    activeLines.map((l) => {
      const m = CHECKLIST_ITEM_PATTERN.exec(l);
      return m !== null && m[1] !== undefined ? m[1].trim() : "";
    }),
  );
  // Filter to the named group when a groupId is provided.
  // If no criteria match the group, fall back to the full lists
  // (handles invalid pointers and ungrouped specs defensively).
  let effectiveActive = args.specActive;
  let effectiveDropped = args.specDropped;
  if (args.groupId) {
    const filteredActive = args.specActive.filter(
      (c) => c.groupId === args.groupId,
    );
    const filteredDropped = args.specDropped.filter(
      (c) => c.groupId === args.groupId,
    );
    if (filteredActive.length > 0 || filteredDropped.length > 0) {
      effectiveActive = filteredActive;
      effectiveDropped = filteredDropped;
    }
  }
  const specActiveLines = effectiveActive.map((c) => `- [ ] ${c.cleanText}`);
  let nextActive: string[];
  if (args.mode === "replace") {
    nextActive = [...specActiveLines];
  } else {
    // append: keep existing items in their order, then add any spec items
    // whose cleanText is not already in the body.
    nextActive = [...activeLines];
    for (const line of specActiveLines) {
      const m = CHECKLIST_ITEM_PATTERN.exec(line);
      const text = m !== null && m[1] !== undefined ? m[1].trim() : "";
      if (!existingCleanTexts.has(text)) {
        nextActive.push(line);
      }
    }
  }
  // Dropped items: each spec AC marked dropped becomes a single line in
  // the dropped subsection. We always re-render the dropped block from
  // spec.md so it stays in sync with the canonical source.
  const droppedLines = effectiveDropped.map(
    (c) => `- ${c.cleanText} _(dropped; see spec.md ## Source notes)_`,
  );
  return { activeLines: nextActive, droppedLines };
}

// I/O wrapper: read ticket + spec, render the body checklist, write the
// ticket (including the audit note), and return the new state.
//
// The caller is responsible for holding the per-ticket lock (via
// `withTicketLock` or the dispatch verb's own lock) before calling this
// helper. The helper does NOT acquire the lock itself; it assumes the
// caller has already serialised the read-modify-write.
//
// ADR-0014 §"Behavior" defines the two render modes:
//   - replace (T06): the body checklist is the full spec.md active list
//   - append (T09): items in spec.md that are not already in the body
//     are appended; existing items (including `- [x]` marks) are preserved
export interface RegenerateChecklistResult {
  readonly ticket: ParsedTicket;
  readonly auditEvent: AuditEvent;
  readonly changed: boolean;
}

// Pure compute: read a parsed ticket and a spec content string, return
// the new body and audit event for the body-checklist render. Used by
// the dispatch verb inside its per-ticket lock so the decision procedure
// and the final `writeTicketAtomically` see the post-render body in a
// single write.
//
// The caller is responsible for holding the per-ticket lock; this
// function does no I/O and does not write.
export function computeAcceptanceChecklistUpdate(args: {
  readonly ticket: ParsedTicket;
  readonly specContent: string;
  readonly mode: ChecklistRenderMode;
  readonly operationId: string;
  readonly transitionId: "T06" | "T09";
  // Workspace-relative ticket path for audit events (ticket 09). Defaults to
  // `ticket.filePath` when omitted. Supports both the dispatch verb and the
  // ticket-index path (which already hands relative paths).
  readonly ticketPathRelative?: string | null;
  // When provided, only the criteria belonging to this group id are rendered.
  // The group is looked up in parsedSpec.groups. No pointer or an invalid
  // pointer falls back to the full flat lists.
  readonly groupId?: string | null;
}):
  | { ok: true; newBody: string; auditEvent: AuditEvent; changed: boolean }
  | { ok: false; reason: string } {
  const { ticket, specContent, mode, operationId, transitionId, ticketPathRelative, groupId } = args;
  const parsedSpec = parseAcceptanceCriteriaFromSpec(specContent);
  if (parsedSpec.specVersion.length === 0) {
    return {
      ok: false,
      reason: "spec file has no spec_version in frontmatter",
    };
  }
  // Filter specActive/specDropped to the named group if groupId is given.
  let effectiveSpecActive: readonly ParsedAcceptanceCriterion[];
  let effectiveSpecDropped: readonly ParsedAcceptanceCriterion[];
  if (groupId) {
    const group = parsedSpec.groups.find((g) => g.id === groupId);
    if (group !== undefined) {
      effectiveSpecActive = group.active;
      effectiveSpecDropped = group.dropped;
    } else {
      // Invalid group id: fall back to full flat lists.
      effectiveSpecActive = parsedSpec.active;
      effectiveSpecDropped = parsedSpec.dropped;
    }
  } else {
    effectiveSpecActive = parsedSpec.active;
    effectiveSpecDropped = parsedSpec.dropped;
  }
  const rendered = renderAcceptanceChecklist({
    specActive: effectiveSpecActive,
    specDropped: effectiveSpecDropped,
    existingBody: ticket.body,
    mode,
    groupId,
  });
  // Rebuild the ticket body: front matter + active lines (+ optional
  // dropped subsection) + everything after the checklist.
  const split = splitBodyChecklist(ticket.body);
  const sections: string[] = [split.frontMatter];
  for (const line of rendered.activeLines) sections.push(line);
  if (rendered.droppedLines.length > 0) {
    sections.push("");
    sections.push("### Dropped");
    sections.push("");
    for (const line of rendered.droppedLines) sections.push(line);
  }
  if (split.afterChecklist.length > 0) {
    sections.push("");
    sections.push(split.afterChecklist);
  }
  const newBody = sections.join("\n").replace(/\n{3,}/g, "\n\n");
  const changed = newBody !== ticket.body;
  const auditEvent: AuditEvent = {
    event_id: `regenerate-ac-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ticket_id: canonicalTicketId(ticketPathRelative ?? ticket.filePath),
    event_type: "note",
    transition_id: transitionId,
    from_state: "",
    to_state: "",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: operationId,
    reason:
      `acceptance-criteria checklist ${mode === "append" ? "appended" : "replaced"} from spec.md ` +
      `(spec_version=${parsedSpec.specVersion}, ` +
      `acceptance_criteria_version=${parsedSpec.acceptanceCriteriaVersion}, ` +
      `active=${effectiveSpecActive.length}, ` +
      `dropped=${effectiveSpecDropped.length}` +
      (groupId ? `, group=${groupId}` : "") + ")",
    evidence_refs: [],
    timestamp: new Date().toISOString(),
  };
  if (!validateAuditEvent(auditEvent)) {
    return { ok: false, reason: "built an invalid audit event" };
  }
  return { ok: true, newBody, auditEvent, changed };
}

export async function regenerateAcceptanceChecklist(args: {
  readonly ticketPath: string;
  readonly specPath: string;
  readonly mode: ChecklistRenderMode;
  readonly operationId: string;
  readonly transitionId: "T06" | "T09";
  // Workspace-relative ticket path for audit events (ticket 09).
  readonly ticketPathRelative?: string | null;
  // When provided, only the criteria belonging to this group id are rendered.
  readonly groupId?: string | null;
}): Promise<RegenerateChecklistResult> {
  const { ticketPath, specPath, mode, operationId, transitionId, ticketPathRelative, groupId } = args;
  const [ticket, specContent] = await Promise.all([
    readTicket(ticketPath),
    readFile(specPath, "utf8"),
  ]);
  const result = computeAcceptanceChecklistUpdate({
    ticket,
    specContent,
    mode,
    operationId,
    transitionId,
    ticketPathRelative,
    groupId,
  });
  if (!result.ok) {
    throw new Error(`regenerateAcceptanceChecklist: ${result.reason}`);
  }
  const { newBody, auditEvent, changed } = result;
  if (changed) {
    const draft: TicketDraft = cloneParsedDraft(ticket, {
      body: newBody,
      auditEvents: [...ticket.auditEvents, auditEvent],
    });
    await writeTicketAtomically(ticketPath, draft);
  }
  return {
    ticket: changed
      ? { ...ticket, body: newBody, auditEvents: [...ticket.auditEvents, auditEvent] }
      : ticket,
    auditEvent,
    changed,
  };
}