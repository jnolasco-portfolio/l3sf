// One-shot retrofit: append `## Audit` to every `.scratch/<feature>/issues/*.md`
// that lacks it.
//
// Context. The `/to-tickets` provenance audit
// (`lib/tickets-provenance-audit.ts`) requires a `## Audit` heading and flags
// every ticket that lacks one. The tickets authored before the heading became
// part of the template don't carry it — they were merged via the close skill,
// which writes `## Comments` but not `## Audit`. As a result the audit
// reports all of them as `audit-section` failures.
//
// This script mechanically appends a bare `## Audit` heading to each affected
// ticket. The heading goes at the END of the file, so the ticket's existing
// content is a byte-for-byte prefix of the result and the audit section
// parses as zero events. Future runtime appends (via
// `appendAuditEventToTicketLocked`) add events below the heading.
//
// Scope note. `parseTicketContent` is NOT the gate here: it tolerates a
// missing `## Audit` heading. The retrofitted tickets that still fail it do
// so on the bolded `**Status:**` line, which this retrofit does not address.
//
// Idempotent: tickets that already carry `## Audit` are skipped.
//
// The library lives at `lib/retrofit-audit-section.ts`; the script is a thin
// CLI wrapper.
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import {
  retrofitOne,
  type RetrofitResult,
} from "../lib/retrofit-audit-section.ts";

const REPO_ROOT = process.cwd();
const SCRATCH_ROOT = join(REPO_ROOT, ".scratch");

/** Recursively enumerate every `.md` file under `.scratch/`. */
async function listMarkdownFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function visit(dir: string): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw err;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(full);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(full);
      }
    }
  }
  await visit(root);
  return out;
}

async function main(): Promise<void> {
  const files = await listMarkdownFiles(SCRATCH_ROOT);
  const results: RetrofitResult[] = [];
  for (const file of files) {
    results.push(await retrofitOne(file, REPO_ROOT));
  }
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const appended = results.filter((r) => r.action === "appended");
  const alreadyPresent = results.filter((r) => r.action === "skipped-already-present");
  const notTickets = results.filter((r) => r.action === "skipped-not-a-ticket");

  // eslint-disable-next-line no-console
  console.log(
    `retrofit complete: ${appended.length} tickets appended, ` +
    `${alreadyPresent.length} already had ## Audit, ` +
    `${notTickets.length} non-ticket files skipped`,
  );
  if (appended.length > 0) {
    // eslint-disable-next-line no-console
    console.log("appended:");
    for (const r of appended) {
      // eslint-disable-next-line no-console
      console.log(`  + ${r.relativePath}`);
    }
  }
}

await main();
