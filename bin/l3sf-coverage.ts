#!/usr/bin/env node
// `l3sf coverage` — Report current-scope transition coverage for a feature
//
// Verbs:
//   show [--feature=<slug>] [--repo=<path>] [--json]
//     Show coverage matrix with transition status.
//
//   diff [--against=<path>]
//     Compare current bug reports against a baseline audit directory.

import { join, resolve } from "node:path";
import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";

interface TransitionInfo {
  id: string;
  from: string;
  to: string;
  phase: string;
  status: "exercised" | "unexercised" | "missing";
  ticket?: string;
}

interface CoverageReport {
  exercised: string[];
  unexercised: string[];
  missing: string[];
  coverage_pct: number;
  transitions: TransitionInfo[];
}

const SCOPE_TRANSITIONS: TransitionInfo[] = [
  { id: "T01", from: "needs-triage", to: "needs-info", phase: "C1", status: "missing" },
  { id: "T02", from: "needs-triage", to: "ready-to-spec", phase: "C1", status: "missing" },
  { id: "T03", from: "needs-triage", to: "wontfix", phase: "C1", status: "missing" },
  { id: "T05", from: "needs-info", to: "needs-triage", phase: "D", status: "missing" },
  { id: "T06", from: "ready-to-spec", to: "spec-awaiting-human", phase: "C2", status: "missing" },
  { id: "T07", from: "ready-to-spec", to: "needs-info", phase: "D", status: "missing" },
  { id: "T08", from: "spec-awaiting-human", to: "ready-to-implement", phase: "C2", status: "missing" },
  { id: "T09", from: "spec-awaiting-human", to: "ready-to-spec", phase: "C2", status: "missing" },
  { id: "T10", from: "spec-awaiting-human", to: "wontfix", phase: "C2", status: "missing" },
  { id: "T11", from: "ready-to-implement", to: "ready-for-ci", phase: "C3", status: "missing" },
  { id: "T12", from: "ready-to-implement", to: "awaiting-human-decision", phase: "C3", status: "missing" },
  { id: "T13", from: "ready-for-ci", to: "ready-for-review", phase: "C4", status: "missing" },
  { id: "T14", from: "ready-for-ci", to: "ready-to-implement", phase: "C4", status: "missing" },
  { id: "T16", from: "ready-for-ci", to: "awaiting-human-decision", phase: "C4", status: "missing" },
  { id: "T17", from: "ready-for-review", to: "ready-to-implement", phase: "C5", status: "missing" },
  { id: "T18", from: "ready-for-review", to: "ready-for-verify", phase: "C5", status: "missing" },
  { id: "T19", from: "ready-for-review", to: "awaiting-human-decision", phase: "C5", status: "missing" },
  { id: "T20", from: "ready-for-verify", to: "awaiting-human-decision", phase: "C6", status: "missing" },
  { id: "T21", from: "ready-for-verify", to: "ready-to-implement", phase: "C6", status: "missing" },
  { id: "T23", from: "ready-for-verify", to: "awaiting-human-decision", phase: "C6", status: "missing" },
  { id: "T24", from: "awaiting-human-decision", to: "ready-to-implement", phase: "C3", status: "missing" },
  { id: "T25", from: "awaiting-human-decision", to: "ready-to-spec", phase: "C3", status: "missing" },
  { id: "T26", from: "awaiting-human-decision", to: "ready-to-merge", phase: "C7", status: "missing" },
  { id: "T27", from: "awaiting-human-decision", to: "wontfix", phase: "C3", status: "missing" },
  { id: "T28", from: "ready-to-merge", to: "done", phase: "C7", status: "missing" },
  { id: "T29", from: "ready-to-merge", to: "awaiting-human-decision", phase: "C7", status: "missing" },
];

// T31/T32 (the synthetic blocked-family transitions) are not driven by the CLI
// verbs, so they are reported as `unexercised` rather than `missing`.
const UNEXERCISED_TRANSITIONS = ["T31", "T32"];

async function cmdShow(args: string[]): Promise<number> {
  const { flags, includes } = parseFlags(args);
  const feature = flags["--feature"] || process.env.L3SF_FEATURE;
  const repo = flags["--repo"] || process.env.L3SF_REPO || process.cwd();
  const json = includes.includes("--json");

  if (!feature) {
    process.stderr.write("error: --feature is required (or set L3SF_FEATURE)\n");
    return 1;
  }

  // Read ticket statuses and audit events
  const issuesDir = join(repo, ".scratch", feature, "issues");
  if (!existsSync(issuesDir)) {
    process.stdout.write(JSON.stringify({ kind: "coverage", feature, coverage_pct: 0, transitions: SCOPE_TRANSITIONS }) + "\n");
    return 0;
  }

  const files = await readdir(issuesDir);
  const ticketStates: { [nn: string]: string } = {};
  const auditEvents: { [nn: string]: any[] } = {};

  for (const file of files) {
    if (!file.endsWith(".md")) continue;
    const nn = file.match(/^(\d+)-/)?.[1];
    if (!nn) continue;

    try {
      const content = await readFile(join(issuesDir, file), "utf8");
      const statusMatch = content.match(/^Status:\s*(\S+)/m);
      if (statusMatch && statusMatch[1] !== undefined) {
        ticketStates[nn] = statusMatch[1];
      }

      // Extract audit events (line-delimited JSON)
      const auditMatch = content.match(/## Audit\s*\n([\s\S]*)$/);
      if (auditMatch && auditMatch[1] !== undefined) {
        auditEvents[nn] = auditMatch[1].trim().split("\n")
          .filter(Boolean)
          .map(l => { try { return JSON.parse(l); } catch { return null; } })
          .filter(Boolean);
      }
    } catch {
      // skip unreadable files
    }
  }

  // Extract transition IDs from all audit events
  const exercised = new Set<string>();
  for (const events of Object.values(auditEvents)) {
    for (const event of events) {
      if (event.transition_id) {
        exercised.add(event.transition_id);
      }
    }
  }

  // Update transition statuses
  const transitions: TransitionInfo[] = SCOPE_TRANSITIONS.map(t => ({
    ...t,
    status: exercised.has(t.id) ? "exercised" : (UNEXERCISED_TRANSITIONS.includes(t.id) ? "unexercised" : "missing"),
  }));

  const exercisedCount = transitions.filter(t => t.status === "exercised").length;
  const totalCount = transitions.filter(t => t.status !== "unexercised").length;
  const coveragePct = Math.round((exercisedCount / totalCount) * 100);

  const report: CoverageReport = {
    exercised: transitions.filter(t => t.status === "exercised").map(t => t.id),
    unexercised: UNEXERCISED_TRANSITIONS,
    missing: transitions.filter(t => t.status === "missing").map(t => t.id),
    coverage_pct: coveragePct,
    transitions,
  };

  if (json) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    // Pretty print
    process.stdout.write(`\nCoverage for feature: ${feature}\n`);
    process.stdout.write(`Exerciseed: ${exercisedCount}/${totalCount} (${coveragePct}%)\n\n`);
    process.stdout.write("| T | From → To | Status |\n");
    process.stdout.write("|---|---|---|\n");
    for (const t of transitions) {
      if (t.status === "unexercised") continue;
      const emoji = t.status === "exercised" ? "✅" : "⬜";
      process.stdout.write(`| ${t.id} | ${t.from} → ${t.to} | ${emoji} |\n`);
    }
    process.stdout.write("\n");
  }

  return 0;
}

async function cmdDiff(args: string[]): Promise<number> {
  const { flags } = parseFlags(args);
  const against = flags["--against"] || "";

  if (!against) {
    process.stderr.write("usage: l3sf coverage diff --against=<baseline-dir>\n");
    return 1;
  }

  const currentDir = ".scratch/qa-e2e-2026-09-26/bug-reports";
  const baselineDir = against;

  const currentBugs = await getBugFiles(currentDir);
  const baselineBugs = await getBugFiles(baselineDir);

  const currentNames = new Set(currentBugs.map(b => b.name));
  const baselineNames = new Set(baselineBugs.map(b => b.name));

  const fixed = baselineBugs.filter(b => !currentNames.has(b.name));
  const new_bugs = currentBugs.filter(b => !baselineNames.has(b.name));
  const unchanged = currentBugs.filter(b => baselineNames.has(b.name));

  const report = {
    kind: "coverage-diff",
    baseline: baselineDir,
    current: currentDir,
    fixed: fixed.map(b => b.name),
    new: new_bugs.map(b => b.name),
    unchanged: unchanged.map(b => b.name),
    fixed_count: fixed.length,
    new_count: new_bugs.length,
    unchanged_count: unchanged.length,
  };

  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  return 0;
}

async function getBugFiles(dir: string): Promise<{ name: string; path: string }[]> {
  if (!existsSync(dir)) return [];
  const files = await readdir(dir);
  return files.filter(f => f.endsWith(".md")).map(f => ({ name: f, path: join(dir, f) }));
}

function parseFlags(args: string[]): { flags: Record<string, string>; includes: string[] } {
  const flags: Record<string, string> = {};
  const includes: string[] = [];
  for (const arg of args) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags[arg.slice(0, eq)] = arg.slice(eq + 1);
      } else {
        flags[arg] = "";
        includes.push(arg);
      }
    }
  }
  return { flags, includes };
}

// --- Main ---

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const verb = args[0];
  const rest = args.slice(1);

  switch (verb) {
    case "show":
      return await cmdShow(rest);
    case "diff":
      return await cmdDiff(rest);
    default:
      process.stderr.write("usage: l3sf coverage <show|diff> [args]\n");
      return 1;
  }
}

main().then(code => process.exit(code)).catch(err => {
  process.stderr.write(`L3SF coverage crashed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
});
