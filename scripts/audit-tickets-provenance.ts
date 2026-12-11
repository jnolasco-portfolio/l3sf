// One-shot provenance audit for `.scratch/<feature>/issues/*.md`
// (ticket 21). Walks every ticket file, parses it via the shared
// `checkTicket` helper from `lib/tickets-provenance-audit.ts`, and
// asserts the ticket matches the `/to-tickets` shape.
//
// The shape-check vocabulary (`SHAPE_CHECKS`), `checkTicket`, and
// `listMarkdownFiles` all live in `lib/tickets-provenance-audit.ts`
// so the script and the regression test (ticket 23) consume the same
// source of truth.
//
// Output: a Markdown findings file at
// `.scratch/cycles/05-to-tickets-provenance-audit.md` plus a per-
// ticket summary table.
import { mkdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import {
  checkTicket,
  listMarkdownFiles,
  type TicketCheckResult,
} from "../lib/tickets-provenance-audit.ts";

const REPO_ROOT = process.cwd();
const SCRATCH_ROOT = join(REPO_ROOT, ".scratch");
const OUTPUT_PATH = join(
  SCRATCH_ROOT,
  "cycles",
  "05-to-tickets-provenance-audit.md",
);

function renderFindingsTable(results: readonly TicketCheckResult[]): string {
  const lines: string[] = [];
  lines.push("| Ticket | Status | Failures |");
  lines.push("|---|---|---|");
  for (const r of results) {
    const failures = r.failures.length === 0 ? "— (passing)" : r.failures.join(", ");
    lines.push(`| ${r.nn} ${r.title} (${r.relativePath}) | ${r.status} | ${failures} |`);
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  const ticketFiles = (await listMarkdownFiles(SCRATCH_ROOT))
    // Skip the audit's own output (it's not a ticket).
    .filter((p) => !p.includes("/cycles/05-to-tickets-provenance-audit"));

  const results: TicketCheckResult[] = [];
  for (const file of ticketFiles) {
    results.push(await checkTicket(file, REPO_ROOT));
  }
  // Sort by relative path for stable output across runs.
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const total = results.length;
  const failing = results.filter((r) => r.failures.length > 0);
  const passing = results.filter((r) => r.failures.length === 0);

  // Tickets in the canonical `.scratch/<feature>/issues/` path
  // receive a stricter verdict: every shape check (including the
  // canonical `## Audit` heading) must pass for the audit to
  // certify the ticket's provenance. Files anywhere else are
  // audited for shape but are NOT tickets — they may be audit
  // reports, scratch notes, or QA artifacts that happen to be
  // markdown.
  const isRealTicket = (r: TicketCheckResult): boolean =>
    /(^|\/)\.scratch\/[^/]+\/issues\//.test(r.relativePath);
  const realTicketsPassing = passing.filter(isRealTicket);
  const realTicketsFailing = failing.filter(isRealTicket);
  const nonTicketsFailing = failing.filter((r) => !isRealTicket(r));

  const lines: string[] = [];
  lines.push("# /to-tickets provenance audit (ticket 21)");
  lines.push("");
  lines.push(`**Tickets inspected (markdown files under \`.scratch/\`):** ${total}`);
  lines.push(`**Real tickets (under \`.scratch/<feature>/issues/\`):** ${realTicketsPassing.length + realTicketsFailing.length} (${realTicketsPassing.length} passing / ${realTicketsFailing.length} failing)`);
  lines.push(`**Non-ticket markdown files:** ${total - (realTicketsPassing.length + realTicketsFailing.length)} (audit reports, scratch notes, QA artifacts — NOT tickets; checked for shape completeness only)`);
  lines.push("");
  if (realTicketsFailing.length > 0) {
    lines.push("**Flagged tickets (verify provenance):**");
    lines.push("");
    for (const r of realTicketsFailing) {
      lines.push(`- ${r.relativePath} — failures: ${r.failures.join(", ")}`);
    }
    lines.push("");
  } else {
    lines.push("**Flagged tickets:** (none — every ticket under `.scratch/<feature>/issues/` matches the `/to-tickets` template)");
    lines.push("");
  }
  if (nonTicketsFailing.length > 0) {
    lines.push("**Non-ticket markdown files (NOT tickets — flagged for completeness only):**");
    lines.push("");
    for (const r of nonTicketsFailing) {
      lines.push(`- ${r.relativePath} — failures: ${r.failures.join(", ")}`);
    }
    lines.push("");
  }
  lines.push("**Per-ticket shape checks:**");
  lines.push("");
  lines.push("Each ticket is asserted against the `/to-tickets` template (`skills/l3sf-to-tickets/SKILL.md`): `# NN: Title`, `**What to build:**`, `**Blocked by:**`, `Status: <state>`, AC checkboxes, `## Audit`. Tickets with `Status: done` are NOT exempt from the other shape checks — they still must carry `## Audit` etc.");
  lines.push("");
  lines.push(`**Observed baseline (this run):** ${realTicketsFailing.length === 0 ? "Every actual ticket under \`.scratch/<feature>/issues/\` matches the \`/to-tickets\` template." : `${realTicketsFailing.length} ticket(s) still fail shape checks (listed above).`} Before the \`## Audit\` retrofit (\`scripts/retrofit-audit-section.ts\`), the single common failure across every pre-existing ticket was \`audit-section\`: the close skill writes \`## Comments\` but not \`## Audit\`, so the tickets merged before this audit ran all lacked the heading. The retrofit appended a bare \`## Audit\` heading to each of them, which clears the label. Note that \`parseTicketContent\` in \`lib/ticket-file.ts\` TOLERATES a missing \`## Audit\` heading (the whole file becomes the body and the audit section parses as zero events) — the \`audit-section\` label is a template-convention check, not a parser gate. Tickets written with the bolded \`**Status:**\` form still fail \`parseTicketContent\`, which requires an unbolded \`Status:\` line; that is a separate inconsistency this audit does not flag (its \`status-line\` check accepts both forms).`);
  lines.push("");
  lines.push(renderFindingsTable(results));
  lines.push("");
  lines.push("## How this was run");
  lines.push("");
  lines.push(`- Script: \`scripts/audit-tickets-provenance.ts\` (re-runnable; the findings file is regenerated output)`);
  lines.push(`- Library: \`lib/tickets-provenance-audit.ts\` — exports \`SHAPE_CHECKS\` (the 6-element shape-check table), \`checkTicket\` (per-file predicate), and \`listMarkdownFiles\` (recursive \`.md\` enumerator). The script is a thin CLI wrapper; the regression test at \`tests/tickets-provenance-audit.test.ts\` (ticket 23) consumes the same library, locking the contract against refactors.`);
  lines.push(`- Enumerator: \`listMarkdownFiles('.scratch')\` filtered to \`.md\` files outside the audit's own output path`);
  lines.push("- Per-ticket check: 6 regex assertions (H1 title, what-to-build, blocked-by, status, AC checkboxes, audit section). The canonical `parseTicketContent` is NOT in the audit's hot path: it requires an unbolded `Status:` line (the pre-existing tickets carry the bolded `**Status:**` form, which it rejects) and it TOLERATES a missing `## Audit` heading. The audit is a SHAPE audit against the `/to-tickets` template, not a parser-acceptance audit; the two check different things.");
  lines.push(`- Output: this file, written by the script on each run`);
  lines.push("");
  lines.push("## What this audit does NOT do");
  lines.push("");
  lines.push("This is a SHAPE audit, not a provenance audit in the strict sense. Tickets published before this audit ran are presumed to have been published via `/to-tickets`; if any fail shape checks, the audit flags them as \"verify provenance\" rather than \"hand-authored\" (no commit-history evidence was retained when the tickets were first published — see ticket 21's body).");
  lines.push("");
  lines.push("For future tickets: each ticket published via `/to-tickets` carries the template shape by construction. A hand-authored ticket that bypasses `/to-tickets` is a workflow violation — the audit detects the violation by shape mismatch, not by tracing the publishing pipeline.");

  await mkdir(join(SCRATCH_ROOT, "cycles"), { recursive: true });
  await writeFile(OUTPUT_PATH, lines.join("\n"), "utf8");
  // eslint-disable-next-line no-console
  console.log(
    `audit complete: ${total} tickets inspected, ${passing.length} passing, ${failing.length} failing; findings at ${relative(REPO_ROOT, OUTPUT_PATH)}`,
  );
}

await main();
