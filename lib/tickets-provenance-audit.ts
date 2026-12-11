// Library for the `/to-tickets` provenance audit (ticket 21 + 23).
//
// `scripts/audit-tickets-provenance.ts` walks every `.scratch/*/issues/*.md`
// and asserts each ticket matches the `/to-tickets` template shape
// (`skills/l3sf-to-tickets/SKILL.md`). This module exposes the audit's pure
// shape-check vocabulary + the `checkTicket` reader + the markdown-file
// enumerator so the script and the regression test (ticket 23) consume the
// same source of truth.
//
// The audit's contract is locked by `tests/tickets-provenance-audit.test.ts`:
//   - `SHAPE_CHECKS` exposes exactly the 6 documented labels.
//   - A `/to-tickets`-shaped fixture passes ALL 6 checks.
//   - Dropping exactly one shape element flags exactly that label.
//
// Pure types + node:fs/promises. No runtime dependency on LangGraph or
// Vercel AI SDK.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

/** A single shape-check entry: a stable label (part of the audit
 *  contract) and a regex-style predicate over the ticket's raw
 *  content. */
export interface ShapeCheck {
  readonly label: string;
  readonly test: (content: string) => boolean;
}

/** The 6 shape checks the audit applies. Locked by the regression
 *  test: any rename / drop / addition breaks the test. The order is
 *  stable so the audit's findings table reads in a predictable order. */
export const SHAPE_CHECKS: ReadonlyArray<ShapeCheck> = [
  {
    label: "h1-heading-numeric-title",
    test: (c) => /^#\s+\d{2,}[^:\n]*:\s+\S/m.test(c),
  },
  {
    label: "what-to-build-line",
    test: (c) => /^\*\*What to build:\*\*\s+\S/m.test(c),
  },
  {
    label: "blocked-by-line",
    test: (c) => /^\*\*Blocked by:\*\*\s+.+/m.test(c),
  },
  // Status lines in this repo carry the bold-marked form
  // `**Status:** <state>` per the close-skill / agent conventions;
  // the `/to-tickets` template documents the plain `Status: <state>`
  // form. Accept BOTH.
  {
    label: "status-line",
    test: (c) => /^(?:\*\*)?Status:\*?\*?\s+\S/m.test(c),
  },
  {
    label: "ac-checkboxes",
    test: (c) => /^- \[[ x]\]\s+\S/m.test(c),
  },
  {
    label: "audit-section",
    test: (c) => /^##\s+Audit\s*$/m.test(c),
  },
];

/** Per-ticket audit result. `failures` is the empty array when every
 *  shape check passes; otherwise it carries the labels of the checks
 *  that failed. */
export interface TicketCheckResult {
  readonly relativePath: string;
  readonly status: string;
  readonly nn: string;
  readonly title: string;
  readonly failures: readonly string[];
}

function titleFromH1(content: string): string {
  const m = /^#\s+\d{2,}[^:\n]*:\s+(.+?)\s*$/m.exec(content);
  return m !== null && m[1] !== undefined ? m[1] : "(missing)";
}

function nnFromH1(content: string): string {
  const m = /^#\s+(\d{2,})[^:\n]*:/m.exec(content);
  return m !== null && m[1] !== undefined ? m[1] : "(missing)";
}

/** Run the audit against a single ticket file. The path is resolved
 *  relative to `repoRoot` for the `relativePath` field (mirrors the
 *  script's behavior). Files that can't be read produce a
 *  `read-failed` failure rather than throwing — the audit is a sweep,
 *  not a parser. */
export async function checkTicket(
  absPath: string,
  repoRoot: string = process.cwd(),
): Promise<TicketCheckResult> {
  const relativePath = relative(repoRoot, absPath);
  let content: string;
  try {
    content = await readFile(absPath, "utf8");
  } catch (err) {
    return {
      relativePath,
      status: "(unreadable)",
      nn: nnFromH1(""),
      title: titleFromH1(""),
      failures: [`read-failed: ${(err as Error).message}`],
    };
  }

  const failures: string[] = [];
  for (const check of SHAPE_CHECKS) {
    if (!check.test(content)) failures.push(check.label);
  }

  // Recover the status value from the file (regex-based — accepts the
  // bold-marked `**Status:** <state>` form, which the canonical
  // `parseTicketContent` rejects as a "no Status: line" error).
  const statusMatch = /^(?:\*\*)?Status:\*?\*?\s+([^\r\n]+?)\s*$/m.exec(content);
  const status = statusMatch !== null && statusMatch[1] !== undefined
    ? statusMatch[1].trim()
    : "(missing)";

  return {
    relativePath,
    status,
    nn: nnFromH1(content),
    title: titleFromH1(content),
    failures,
  };
}

/** Recursively enumerate every `.md` file under `root`. Returns the
 *  absolute paths. Missing roots are silently skipped (matches the
 *  script's permissive behavior). */
export async function listMarkdownFiles(root: string): Promise<string[]> {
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
