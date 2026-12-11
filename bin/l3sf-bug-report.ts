#!/usr/bin/env node
// Auto-generate bug report from dispatch failure
// Usage: l3sf bug-report <error-message> [--severity=high] [--feature=<slug>] [--nn=<NN>]
//
// Creates a bug report in .scratch/qa-e2e-<date>/bug-reports/<nn>-<short-name>.md

import { join, resolve } from "node:path";
import { writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";

interface BugReportArgs {
  error: string;
  severity?: "critical" | "high" | "medium" | "low";
  feature?: string;
  nn?: string;
  repo?: string;
}

async function generateBugReport(args: BugReportArgs): Promise<string> {
  const { error, severity = "medium", feature, nn, repo } = args;
  const date = new Date().toISOString().slice(0, 10);
  const auditSlug = `qa-e2e-${date}`;

  // Generate short name from error
  const shortName = error.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/-$/, "");

  // Determine file path
  const l3sfHome = repo ?? process.cwd();
  const bugDir = join(l3sfHome, ".scratch", auditSlug, "bug-reports");

  // Create directory if needed
  if (!existsSync(bugDir)) {
    await mkdir(bugDir, { recursive: true });
  }

  // Generate filename
  const nnNum = nn ?? "00";
  const filename = `${nnNum.padStart(2, "0")}-${shortName}.md`;
  const filepath = join(bugDir, filename);

  // Check if already exists
  if (existsSync(filepath)) {
    return filepath;
  }

  // Generate report content
  const report = `# Bug Report: ${error.slice(0, 100)}${error.length > 100 ? "..." : ""}

**Reported:** ${new Date().toISOString()}
**Severity:** ${severity}
**Status:** Open

## Summary
${error}

## Reproduction
\`\`\`bash
l3sf dispatch ${nn} --feature=${feature} --repo=${repo}
\`\`\`

## Environment
- L3SF version: $(git rev-parse HEAD)
- Model: \${L3SF_MODEL}
- Base URL: \${L3SF_OPENAI_BASE_URL}

## Root Cause Analysis
<!-- Fill in after investigation -->

## Suggested Fix
<!-- Fill in after investigation -->

## Related
- Previous audit: .scratch/l3sf-e2e-audit-2026-09-19/
`;

  await writeFile(filepath, report);
  return filepath;
}

// --- CLI ---

async function main(): Promise<number> {
  const args = process.argv.slice(2);

  if (args.length < 1) {
    process.stderr.write("usage: l3sf bug-report <error-message> [--severity=high|medium|low] [--feature=<slug>] [--nn=<NN>] [--repo=<path>]\n");
    return 1;
  }

  const error = args[0] ?? "";
  const flags: { [key: string]: string } = {};

  for (const arg of args.slice(1)) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      }
    }
  }

  try {
    const filepath = await generateBugReport({
      error,
      severity: (flags.severity as "critical" | "high" | "medium" | "low") ?? "medium",
      feature: flags.feature,
      nn: flags.nn,
      repo: flags.repo,
    });

    process.stdout.write(JSON.stringify({
      kind: "bug-report-created",
      path: filepath,
      error: error.slice(0, 100),
    }, null, 2) + "\n");

    return 0;
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    process.stderr.write(`error: ${message}\n`);
    return 1;
  }
}

main().then(code => process.exit(code)).catch(err => {
  process.stderr.write(`L3SF bug-report crashed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
});
