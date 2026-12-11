// Helper for `l3sf run --prompt` (ticket 12). Reads a ticket file from disk
// and returns its status, or null when the file does not exist (e.g. an
// intake refusal wiped the staged mirror).

import { readFileSync, existsSync } from "node:fs";

export interface TicketContent {
  status: string;
  body: string;
}

export function readTicketContent(filePath: string): TicketContent | null {
  if (!existsSync(filePath)) return null;
  const content = readFileSync(filePath, "utf8");
  const statusMatch = /^Status:\s*(\S+)/m.exec(content);
  const status = statusMatch !== null && statusMatch[1] !== undefined
    ? statusMatch[1]
    : "unknown";
  return { status, body: content };
}
