import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { TICKET_STATES } from "../lib/state-machine.ts";

const CONSUMED = readFileSync(
  new URL("../docs/agents/triage-labels.md", import.meta.url),
  "utf8",
);
const TEMPLATE = readFileSync(
  new URL("../.opencode/skills/setup-matt-pocock-skills/triage-labels.md", import.meta.url),
  "utf8",
);

const EXPECTED_ROLES = [
  "needs-triage",
  "needs-info",
  "ready-for-agent",
  "ready-for-human",
  "wontfix",
];

interface TriageRoleRow {
  role: string;
  state: string;
  meaning: string;
}

// Parses the first markdown table in a triage-labels doc into role->state
// rows. Rows are (role, state, meaning) cells with surrounding backticks
// stripped. Only the first table is parsed; the 13-state reference block is
// appended as a bulleted list, never another table, so it cannot leak in.
function firstMappingTable(markdown: string): TriageRoleRow[] {
  const rows: Array<[string, string, string]> = [];
  let headerSeen = false;
  for (const line of markdown.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) {
      if (rows.length > 0) break;
      continue;
    }
    const cells = trimmed
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim().replace(/^`|`$/g, ""));
    if (cells.every((cell) => cell === "" || /^-+$/.test(cell))) continue;
    if (!headerSeen) {
      headerSeen = true;
      continue;
    }
    if (cells.length >= 3) {
      rows.push([cells[0]!, cells[1]!, cells[2]!]);
    }
  }
  return rows.map(([role, state, meaning]) => ({ role, state, meaning }));
}

// Parses the 13-state reference block (the bulleted list under the
// "## Full canonical vocabulary" heading) into ordered state strings.
function referenceStates(markdown: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) =>
    line.trim().startsWith("## Full canonical vocabulary"),
  );
  assert.ok(start >= 0, "reference block heading missing");
  const states: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const match = /^-\s+`([^`]+)`$/.exec(line.trim());
    if (match) {
      states.push(match[1]!);
    } else if (states.length > 0) {
      break;
    }
  }
  return states;
}

test("triage-labels: consumed doc maps exactly the five matt-pocock roles, in order", () => {
  assert.deepEqual(
    firstMappingTable(CONSUMED).map((row) => row.role),
    EXPECTED_ROLES,
  );
});

test("triage-labels: every mapping value is a canonical ticket state", () => {
  const valid = new Set<string>(TICKET_STATES);
  for (const row of firstMappingTable(CONSUMED)) {
    assert.ok(
      valid.has(row.state),
      `'${row.state}' is not a canonical ticket state`,
    );
  }
});

test("triage-labels: legacy AFK/human roles map to non-identity DSF states", () => {
  const byRole = new Map(
    firstMappingTable(CONSUMED).map((row) => [row.role, row.state]),
  );
  assert.equal(byRole.get("ready-for-agent"), "ready-to-implement");
  assert.equal(byRole.get("ready-for-human"), "awaiting-human-decision");
  assert.notEqual(byRole.get("ready-for-agent"), "ready-for-agent");
  assert.notEqual(byRole.get("ready-for-human"), "ready-for-human");
});

test("triage-labels: reference block lists exactly the canonical TICKET_STATES", () => {
  assert.deepEqual(referenceStates(CONSUMED), [...TICKET_STATES]);
});

test("triage-labels: vendored template is byte-identical to the consumed doc", () => {
  assert.equal(TEMPLATE, CONSUMED);
});