#!/usr/bin/env node
// `l3sf snapshot` — Save/restore ticket state for crash recovery
//
// Verbs:
//   save [--name=<name>] [--feature=<slug>]
//     Save current ticket states to .scratch/snapshots/<name>.json
//
//   restore [--name=<name>] [--feature=<slug>]
//     Restore tickets from a saved snapshot
//
//   list [--feature=<slug>]
//     List available snapshots

import { join, resolve } from "node:path";
import { readFile, writeFile, readdir, unlink, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";

interface TicketState {
  nn: string;
  slug: string;
  path: string;
  status: string;
  last_audit_timestamp?: string;
}

interface Snapshot {
  name: string;
  feature: string;
  created_at: string;
  tickets: TicketState[];
}

async function cmdSave(args: string[]): Promise<number> {
  const { flags } = parseFlags(args);
  const name = flags["--name"] || `pre-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const feature = flags["--feature"] || process.env.L3SF_FEATURE;
  const repo = flags["--repo"] || process.env.L3SF_REPO || process.cwd();

  if (!feature) {
    process.stderr.write("error: --feature is required (or set L3SF_FEATURE)\n");
    return 1;
  }

  const issuesDir = join(repo, ".scratch", feature, "issues");
  if (!existsSync(issuesDir)) {
    process.stderr.write(`warning: no issues directory at ${issuesDir}\n`);
  }

  const files = await readdir(issuesDir);
  const tickets: TicketState[] = [];

  for (const file of files) {
    if (!file.endsWith(".md")) continue;
    const match = file.match(/^(\d+)-(.+)\.md$/);
    if (!match) continue;

    const nn = match[1] ?? "";
    const slug = match[2] ?? "";
    const filePath = join(issuesDir, file);

    try {
      const content = await readFile(filePath, "utf8");
      const statusMatch = content.match(/^Status:\s*(\S+)/m);
      const auditMatch = content.match(/^## Audit\s*\n([\s\S]*?)$/m);

      tickets.push({
        nn,
        slug,
        path: `.scratch/${feature}/issues/${file}`,
        status: statusMatch?.[1] ?? "unknown",
        last_audit_timestamp: auditMatch && auditMatch[1] !== undefined
          ? extractLastTimestamp(auditMatch[1])
          : undefined,
      });
    } catch {
      // skip unreadable files
    }
  }

  // Save snapshot
  const snapshotDir = join(repo, ".scratch", "snapshots");
  if (!existsSync(snapshotDir)) {
    await mkdir(snapshotDir, { recursive: true });
  }

  const snapshot: Snapshot = {
    name,
    feature,
    created_at: new Date().toISOString(),
    tickets,
  };

  await writeFile(join(snapshotDir, `${name}.json`), JSON.stringify(snapshot, null, 2));

  process.stdout.write(JSON.stringify({
    kind: "snapshot-saved",
    name,
    ticket_count: tickets.length,
  }, null, 2) + "\n");
  return 0;
}

async function cmdRestore(args: string[]): Promise<number> {
  const { flags } = parseFlags(args);
  const name = flags["--name"] || "";
  const feature = flags["--feature"] || process.env.L3SF_FEATURE;
  const repo = flags["--repo"] || process.env.L3SF_REPO || process.cwd();

  if (!name) {
    process.stderr.write("error: --name is required\n");
    return 1;
  }

  const snapshotDir = join(repo, ".scratch", "snapshots");
  const snapshotPath = join(snapshotDir, `${name}.json`);

  if (!existsSync(snapshotPath)) {
    process.stderr.write(`error: snapshot '${name}' not found\n`);
    return 1;
  }

  const snapshot: Snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));

  // Restore tickets
  let restored = 0;
  for (const ticket of snapshot.tickets) {
    const filePath = join(repo, ticket.path);
    if (!existsSync(filePath)) continue;

    try {
      let content = await readFile(filePath, "utf8");
      // Restore status
      content = content.replace(/^Status:\s*\S+/m, `Status: ${ticket.status}`);
      await writeFile(filePath, content);
      restored++;
    } catch {
      // skip unreadable files
    }
  }

  process.stdout.write(JSON.stringify({
    kind: "snapshot-restored",
    name,
    restored,
    total: snapshot.tickets.length,
  }, null, 2) + "\n");
  return 0;
}

async function cmdList(args: string[]): Promise<number> {
  const { flags } = parseFlags(args);
  const feature = flags["--feature"] || process.env.L3SF_FEATURE;
  const repo = flags["--repo"] || process.env.L3SF_REPO || process.cwd();

  const snapshotDir = join(repo, ".scratch", "snapshots");
  if (!existsSync(snapshotDir)) {
    process.stdout.write(JSON.stringify({ kind: "snapshot-list", snapshots: [], count: 0 }) + "\n");
    return 0;
  }

  const files = await readdir(snapshotDir);
  const snapshots = [];

  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const snapshot: Snapshot = JSON.parse(await readFile(join(snapshotDir, file), "utf8"));
      snapshots.push({
        name: snapshot.name,
        feature: snapshot.feature,
        created_at: snapshot.created_at,
        ticket_count: snapshot.tickets.length,
      });
    } catch {
      // skip invalid files
    }
  }

  process.stdout.write(JSON.stringify({
    kind: "snapshot-list",
    snapshots,
    count: snapshots.length,
  }, null, 2) + "\n");
  return 0;
}

function extractLastTimestamp(auditSection: string): string | undefined {
  const lines = auditSection.trim().split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line === undefined) continue;
    try {
      const event = JSON.parse(line);
      if (event.timestamp) return event.timestamp;
    } catch {
      // skip
    }
  }
  return undefined;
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
    case "save":
      return await cmdSave(rest);
    case "restore":
      return await cmdRestore(rest);
    case "list":
      return await cmdList(rest);
    default:
      process.stderr.write("usage: l3sf snapshot <save|restore|list> [args]\n");
      return 1;
  }
}

main().then(code => process.exit(code)).catch(err => {
  process.stderr.write(`L3SF snapshot crashed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
});
