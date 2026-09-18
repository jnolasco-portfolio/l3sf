import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  parseTicketContent,
  type ParsedTicket,
} from "../ticket-file.ts";
import type { TicketState } from "../state-machine.ts";

export interface TicketFileEntry {
  readonly feature: string;
  readonly nn: string;
  readonly slug: string;
  readonly absolutePath: string;
  readonly relativePath: string;
}

const TICKET_FILE_PATTERN = /^(\d{2,})-(.+)\.md$/;

export async function listFeatures(cwd: string): Promise<string[]> {
  const scratchDir = join(cwd, ".scratch");
  let entries: string[];
  try {
    entries = await readdir(scratchDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw err;
  }
  const features: string[] = [];
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    if (entry === "out-of-scope") continue;
    const fullPath = join(scratchDir, entry);
    const stats = await stat(fullPath);
    if (!stats.isDirectory()) continue;
    features.push(entry);
  }
  features.sort();
  return features;
}

export async function listTicketsInFeature(
  cwd: string,
  feature: string,
): Promise<TicketFileEntry[]> {
  const issuesDir = join(cwd, ".scratch", feature, "issues");
  let entries: string[];
  try {
    entries = await readdir(issuesDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw err;
  }
  const tickets: TicketFileEntry[] = [];
  for (const entry of entries) {
    const match = TICKET_FILE_PATTERN.exec(entry);
    if (match === null) continue;
    const nn = match[1] ?? "";
    const slug = match[2] ?? "";
    if (nn === "" || slug === "") continue;
    tickets.push({
      feature,
      nn,
      slug,
      absolutePath: join(issuesDir, entry),
      relativePath: `.scratch/${feature}/issues/${entry}`,
    });
  }
  tickets.sort((a, b) => a.nn.localeCompare(b.nn));
  return tickets;
}

export async function listAllTickets(cwd: string): Promise<TicketFileEntry[]> {
  const features = await listFeatures(cwd);
  const all: TicketFileEntry[] = [];
  for (const feature of features) {
    const tickets = await listTicketsInFeature(cwd, feature);
    all.push(...tickets);
  }
  return all;
}

export type LookupResult =
  | { kind: "found"; entry: TicketFileEntry }
  | { kind: "missing" }
  | { kind: "ambiguous"; matches: readonly TicketFileEntry[] };

export async function findTicketByNN(
  cwd: string,
  nn: string,
  feature: string | null,
): Promise<LookupResult> {
  if (feature !== null) {
    const tickets = await listTicketsInFeature(cwd, feature);
    const match = tickets.find((t) => t.nn === nn);
    return match !== undefined ? { kind: "found", entry: match } : { kind: "missing" };
  }
  const features = await listFeatures(cwd);
  const matches: TicketFileEntry[] = [];
  for (const f of features) {
    const tickets = await listTicketsInFeature(cwd, f);
    for (const t of tickets) {
      if (t.nn === nn) matches.push(t);
    }
  }
  if (matches.length === 0) return { kind: "missing" };
  if (matches.length === 1) return { kind: "found", entry: matches[0] ?? null as never };
  return { kind: "ambiguous", matches };
}

export async function readTicketFromEntry(
  entry: TicketFileEntry,
): Promise<ParsedTicket> {
  const content = await readFile(entry.absolutePath, "utf8");
  return parseTicketContent(entry.relativePath, content);
}

export const HUMAN_GATE_STATES: readonly TicketState[] = [
  "spec-awaiting-human",
  "ready-to-merge",
  "awaiting-human-decision",
];

export const APPROVAL_GATE_STATES: readonly TicketState[] = [
  "spec-awaiting-human",
  "ready-to-merge",
];

export const QUESTION_GATE_STATES: readonly TicketState[] = [
  "awaiting-human-decision",
];

export interface VerbRefusal {
  readonly kind: "refused";
  readonly refusalCode: string;
  readonly message: string;
}

export function writeRefusal(
  stderr: NodeJS.WritableStream,
  refusal: VerbRefusal,
): void {
  stderr.write(JSON.stringify(refusal) + "\n");
}
