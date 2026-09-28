// Library for the `## Audit` retrofit script (ticket 24).
//
// The `/to-tickets` provenance audit (`lib/tickets-provenance-audit.ts`)
// requires a `## Audit` heading and flags every ticket that lacks one. The
// tickets authored before the heading became part of the template don't
// carry it, so the audit reports them all as `audit-section` failures. This
// retrofit appends the heading so the audit passes and so the heading is
// already in place for a future runtime write (the serializer
// `serializeTicket` in `lib/ticket-file.ts` always writes one).
//
// Scope note. `parseTicketContent` is NOT the gate here: it tolerates a
// missing `## Audit` heading (the whole file becomes the body and the audit
// section parses as zero events). The retrofitted tickets that still fail
// `parseTicketContent` do so on the bolded `**Status:**` line, which this
// retrofit does not address.
//
// The retrofit appends `## Audit\n` to the END of the ticket file. The
// canonical parser's `splitTicketSections` finds the FIRST `## Audit`
// heading via a line-anchored regex, so a heading at the end makes the
// ticket text the body and leaves the audit section empty. The ticket's
// existing content (H1, what-to-build, status, AC, comments) stays intact
// above the new heading.
//
// Idempotent: tickets that already carry `## Audit` are skipped.
//
// Pure types + node:fs/promises. No runtime dependency on LangGraph or
// Vercel AI SDK.
import { readFile, writeFile } from "node:fs/promises";
import { relative } from "node:path";

export const AUDIT_HEADING_PATTERN = /^##\s+Audit\s*$/m;

export interface RetrofitResult {
  readonly relativePath: string;
  readonly action: "appended" | "skipped-already-present" | "skipped-not-a-ticket";
}

/** The `## Audit` heading + trailing newline. Appended verbatim to
 *  tickets that lack it. The bare heading is sufficient: the canonical
 *  parser's audit-log section starts at the heading and runs to EOF;
 *  `parseAuditLog("")` returns `{ ok: true, events: [] }`. */
export const AUDIT_HEADING_TO_APPEND = "## Audit\n";

/** Tickets live at `.scratch/<feature>/issues/*.md`. Files anywhere
 *  else under `.scratch/` (audit reports, scratch notes, QA
 *  artifacts) are NOT tickets; the retrofit skips them. */
export function isRealTicketPath(absPath: string, repoRoot: string = process.cwd()): boolean {
  const rel = relative(repoRoot, absPath);
  return /(^|\/)\.scratch\/[^/]+\/issues\//.test(rel);
}

/** Apply the retrofit to a single file. Returns the action taken so
 *  callers (script, test) can assert on it. Idempotent: a file that
 *  already carries `## Audit` is left unchanged. */
export async function retrofitOne(
  absPath: string,
  repoRoot: string = process.cwd(),
): Promise<RetrofitResult> {
  const rel = relative(repoRoot, absPath);
  if (!isRealTicketPath(absPath, repoRoot)) {
    return { relativePath: rel, action: "skipped-not-a-ticket" };
  }

  const content = await readFile(absPath, "utf8");
  if (AUDIT_HEADING_PATTERN.test(content)) {
    return { relativePath: rel, action: "skipped-already-present" };
  }

  // Append at the end of the file so the ticket's existing content is a
  // byte-for-byte prefix of the result — no body byte moves.
  const separator = content.endsWith("\n") ? "\n" : "\n\n";
  await writeFile(absPath, `${content}${separator}${AUDIT_HEADING_TO_APPEND}`, "utf8");
  return { relativePath: rel, action: "appended" };
}
