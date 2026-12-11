import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { TICKET_STATES } from "../lib/state-machine.ts";

const SKILL = readFileSync(
  new URL("../lib/engine/langgraph/prompts/l3sf-triage.md", import.meta.url),
  "utf8",
);

interface RoleTableRow {
  outcome: string;
  transition: string;
  meaning: string;
}

function firstRoleTable(markdown: string): RoleTableRow[] {
  const rows: RoleTableRow[] = [];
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
      .map((cell) => cell.trim());
    if (cells.every((cell) => cell === "" || /^-+$/.test(cell))) continue;
    if (!headerSeen) {
      headerSeen = true;
      continue;
    }
    const match = (cells[0] ?? "").match(/`([^`]+)`/);
    rows.push({
      outcome: match ? match[1]! : (cells[0] ?? "").trim(),
      transition: (cells[1] ?? "").trim(),
      meaning: (cells[2] ?? "").trim(),
    });
  }
  return rows;
}

test("triage-dev-skill: every proposed outcome is a canonical ticket state", () => {
  const valid = new Set<string>(TICKET_STATES);
  for (const row of firstRoleTable(SKILL)) {
    assert.ok(
      valid.has(row.outcome),
      `'${row.outcome}' is not a canonical ticket state`,
    );
  }
});

test("triage-dev-skill: legacy matt-pocock labels do not appear as applied outcomes", () => {
  const outcomes = new Set(firstRoleTable(SKILL).map((row) => row.outcome));
  assert.ok(
    !outcomes.has("ready-for-agent"),
    "ready-for-agent must not be an applied outcome",
  );
  assert.ok(
    !outcomes.has("ready-for-human"),
    "ready-for-human must not be an applied outcome",
  );
});

// Returns the first sentence (split on terminal punctuation followed by an
// upper-case line break) that positively invokes grilling or domain-modeling:
// the sentence mentions one of those tokens AND an invocation verb (call,
// invoke, use, load, run, trigger, or the literal "Skill tool") AND is not
// itself negated. Negation cues are "never", "not", "must not", "do not",
// "don't", "cannot", "can't", "won't", "will not", or the meta-directive
// "skip" — all of which the contract permits because they describe non-use.
function findPositiveInvocation(markdown: string): string | null {
  const sentences = markdown.split(/(?<=[.!?])\s+(?=[A-Z`*-])/);
  const forbidden = /\b(grilling|domain-modeling)\b/i;
  const imperativeVerb =
    /\b(Skill tool|invoke|invokes|call|calls|use|uses|load|loads|run|runs|trigger|triggers)\b/i;
  const negation =
    /\b(never|not\b|must not|do not|don't|cannot|can't|won't|will not|skip)\b/i;
  for (const sentence of sentences) {
    if (!forbidden.test(sentence)) continue;
    if (!imperativeVerb.test(sentence)) continue;
    if (negation.test(sentence)) continue;
    return sentence.trim();
  }
  return null;
}

test("triage-dev-skill: skill does not reference invoking grilling or domain-modeling", () => {
  const violation = findPositiveInvocation(SKILL);
  assert.equal(
    violation,
    null,
    `found positive invocation of grilling/domain-modeling: ${violation ?? ""}`,
  );
});

test("triage-dev-skill: mentions the .scratch/out-of-scope/ knowledge base location", () => {
  assert.match(SKILL, /\.scratch\/out-of-scope\//);
});
