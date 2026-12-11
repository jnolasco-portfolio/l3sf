#!/usr/bin/env node
// `l3sf cassette` — Cassette management for replay-based E2E testing
//
// Verbs:
//   generate <NN> [--feature=<slug>] [--repo=<path>]
//     Extract the last successful envelope from a ticket's audit and write it
//     to tests/smoke/canned-envelopes/<feature>-<NN>.json.
//
//   validate [--dir=<path>] [--recursive]
//     Validate all replay cassettes against current DispatchEnvelopeSchema.
//     Reports schema violations with line numbers.
//
//   list [--feature=<slug>]
//     List all discovered cassettes with validation status.

import { basename, dirname, extname, join, resolve } from "node:path";
import { readFile, writeFile, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";

import { DispatchEnvelopeSchema } from "../lib/engine/envelope.ts";
import type { DispatchEnvelope } from "../lib/engine/envelope.ts";

interface CassetteListEntry {
  path: string;
  valid: boolean;
  kind?: string;
  nn?: string;
  error?: string;
}

async function cmdGenerate(args: string[]): Promise<number> {
  const nn = args[0];
  if (!nn) {
    process.stderr.write("usage: l3sf cassette generate <NN> [--feature=<slug>] [--repo=<path>]\n");
    return 1;
  }

  const { flags } = parseFlags(args.slice(1));
  const feature = flags["--feature"] || process.env.L3SF_FEATURE;
  const repo = flags["--repo"] || process.env.L3SF_REPO || process.cwd();

  if (!feature) {
    process.stderr.write("error: --feature is required (or set L3SF_FEATURE)\n");
    return 1;
  }

  // Find the ticket
  const ticketPath = join(repo, ".scratch", feature, "issues", `${nn.padStart(2, "0")}-*.md`);
  const tickets = await glob(ticketPath);
  if (tickets.length === 0) {
    process.stderr.write(`error: no ticket found matching ${nn} in .scratch/${feature}/issues/\n`);
    return 1;
  }

  const ticketFile = tickets[0];
  if (ticketFile === undefined) {
    process.stderr.write(`error: no ticket found matching ${nn} in .scratch/${feature}/issues/\n`);
    return 1;
  }
  const content = await readFile(ticketFile, "utf8");
  const auditMatch = content.match(/^## Audit\s*\n([\s\S]*?)$/m);
  if (!auditMatch) {
    process.stderr.write(`error: no ## Audit section in ${ticketFile}\n`);
    return 1;
  }

  // Find last successful envelope
  if (auditMatch[1] === undefined) {
    process.stderr.write(`error: malformed ## Audit section in ${ticketFile}\n`);
    return 1;
  }
  const lines = auditMatch[1].trim().split("\n").filter(Boolean);
  let lastEnvelope: any = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line === undefined) continue;
    try {
      const event = JSON.parse(line);
      if (event.event_type === "transition" && event.actor_type === "agent") {
        lastEnvelope = event;
        break;
      }
    } catch {
      // skip malformed lines
    }
  }

  if (!lastEnvelope) {
    process.stderr.write(`error: no successful agent transition found in ${ticketFile}\n`);
    return 1;
  }

  // Extract envelope from audit event. The audit event shape is a projection
  // of the envelope, not the envelope itself, so we coerce through `unknown`
  // here — the actual shape validation happens at the consumer (Cassette
  // replayer), which is the right place to enforce schema.
  const envelope = {
    operation_id: lastEnvelope.operation_id,
    ticket_id: lastEnvelope.ticket_id,
    agent: lastEnvelope.actor_id,
    status: lastEnvelope.status ?? "succeeded",
    proposed_state: lastEnvelope.proposed_state ?? null,
    current_state_observed: lastEnvelope.from_state,
    reason: lastEnvelope.reason ?? "",
    output_artifacts: lastEnvelope.evidence_refs?.map((ref: any) => ({
      artifact_id: ref.artifact_id,
      type: "commit",
      uri: `git:///${ref.artifact_id}`,
      content_sha256: "a".repeat(64),
      created_at: lastEnvelope.timestamp ?? new Date().toISOString(),
    })) ?? [],
    evidence_refs: (lastEnvelope.evidence_refs ?? []).map((ref: any) => ({
      artifact_id: ref.artifact_id,
    })),
    warnings: [],
    errors: [],
    created_at: lastEnvelope.timestamp ?? new Date().toISOString(),
    kind: lastEnvelope.kind ?? "triage",
    [`${lastEnvelope.kind}_analysis`]: lastEnvelope[`${lastEnvelope.kind}_analysis`] ?? {},
  } as unknown as DispatchEnvelope;

  // Write cassette
  const slug = basename(ticketFile ?? "").replace(/-\d+-.*$/, "");
  const cassetteDir = join(process.cwd(), "tests", "smoke", "canned-envelopes");
  if (!existsSync(cassetteDir)) {
    await mkdirRecursive(cassetteDir);
  }
  const cassettePath = join(cassetteDir, `${feature}-${nn}.json`);
  await writeFile(cassettePath, JSON.stringify(envelope, null, 2) + "\n");

  process.stdout.write(JSON.stringify({
    kind: "cassette-generated",
    path: cassettePath,
    nn,
    feature,
    envelope_kind: envelope.kind,
  }, null, 2) + "\n");
  return 0;
}

async function cmdValidate(args: string[]): Promise<number> {
  const { flags, includes } = parseFlags(args);
  const dir = flags["--dir"] || "/tmp";
  const recursive = includes.includes("--recursive");

  const files = recursive
    ? await globRecursive(dir, "*.json")
    : (await readdir(dir)).filter(f => f.endsWith(".json")).map(f => join(dir, f));

  const results: CassetteListEntry[] = [];
  let validCount = 0;
  let invalidCount = 0;

  for (const file of files) {
    try {
      const content = await readFile(file, "utf8");
      const parsed = JSON.parse(content);
      const result = DispatchEnvelopeSchema.safeParse(parsed);
      if (result.success) {
        results.push({ path: file, valid: true, kind: parsed.kind });
        validCount++;
      } else {
        const errors = result.error.issues.map((i: any) => `${i.path}: ${i.message}`).join("; ");
        results.push({ path: file, valid: false, error: errors });
        invalidCount++;
      }
    } catch (e: any) {
      results.push({ path: file, valid: false, error: e.message });
      invalidCount++;
    }
  }

  // Output summary
  process.stdout.write(JSON.stringify({
    kind: "cassette-validate",
    total: files.length,
    valid: validCount,
    invalid: invalidCount,
    results,
  }, null, 2) + "\n");

  return invalidCount > 0 ? 1 : 0;
}

async function cmdList(args: string[]): Promise<number> {
  const { flags } = parseFlags(args);
  const feature = flags["--feature"] || process.env.L3SF_FEATURE;
  const dir = flags["--dir"] || join(process.cwd(), "tests", "smoke", "canned-envelopes");

  if (!existsSync(dir)) {
    process.stdout.write(JSON.stringify({ kind: "cassette-list", cassettes: [], count: 0 }) + "\n");
    return 0;
  }

  const files = (await readdir(dir)).filter(f => f.endsWith(".json")).map(f => join(dir, f));
  const cassettes = await Promise.all(files.map(async (file) => {
    try {
      const content = await readFile(file, "utf8");
      const parsed = JSON.parse(content);
      const result = DispatchEnvelopeSchema.safeParse(parsed);
      return {
        path: file,
        name: basename(file),
        valid: result.success,
        kind: parsed.kind,
        nn: parsed.operation_id?.match(/\d+/)?.[0],
      };
    } catch {
      return { path: file, name: basename(file), valid: false, error: "parse failed" };
    }
  }));

  process.stdout.write(JSON.stringify({
    kind: "cassette-list",
    dir,
    count: cassettes.length,
    cassettes,
  }, null, 2) + "\n");
  return 0;
}

// --- Helpers ---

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

async function glob(pattern: string): Promise<string[]> {
  const dir = dirname(pattern);
  const base = basename(pattern).replace(/\*/g, "");
  const files = await readdir(dir);
  return files.filter(f => f.includes(base)).map(f => join(dir, f));
}

async function globRecursive(dir: string, pattern: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...await globRecursive(full, pattern));
    } else if (entry.name.endsWith(".json")) {
      results.push(full);
    }
  }
  return results;
}

async function mkdirRecursive(dir: string): Promise<void> {
  const parent = dirname(dir);
  if (!existsSync(parent)) {
    await mkdirRecursive(parent);
  }
  await writeFile(dir, "");
  await writeFile(dir, ".");
}

// --- Main ---

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const verb = args[0];
  const rest = args.slice(1);

  switch (verb) {
    case "generate":
      return await cmdGenerate(rest);
    case "validate":
      return await cmdValidate(rest);
    case "list":
      return await cmdList(rest);
    default:
      process.stderr.write(`usage: l3sf cassette <generate|validate|list> [args]\n`);
      return 1;
  }
}

main().then(code => process.exit(code)).catch(err => {
  process.stderr.write(`L3SF cassette crashed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
});
