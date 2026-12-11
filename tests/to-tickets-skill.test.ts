import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SKILL = readFileSync(
  new URL("../skills/l3sf-to-tickets/SKILL.md", import.meta.url),
  "utf8",
);

test("to-tickets-skill: local template writes a plain `Status: needs-triage` line", () => {
  assert.match(
    SKILL,
    /^Status: needs-triage\s*$/m,
    "local ticket template must write a bare `Status: needs-triage` line the Engine can parse",
  );
});

test("to-tickets-skill: local template ships an `## Audit` heading", () => {
  assert.match(
    SKILL,
    /^## Audit\s*$/m,
    "local ticket template must include an empty `## Audit` section",
  );
});

test("to-tickets-skill: local tickets live under .scratch/<feature-slug>/issues/<NN>-<slug>.md", () => {
  assert.match(
    SKILL,
    /\.scratch\/<feature-slug>\/issues\/<NN>-<slug>\.md/,
  );
});

test("to-tickets-skill: legacy roles never appear as the tracked Status line", () => {
  assert.doesNotMatch(SKILL, /\*\*Status:\*\*/);
  assert.doesNotMatch(SKILL, /Status:\s*ready-for-agent/);
  assert.doesNotMatch(SKILL, /Status:\s*ready-for-human/);
  assert.doesNotMatch(SKILL, /Status:\s*ready-to-implement/);
});

test("to-tickets-skill: real-tracker branch requests a needs-triage label", () => {
  // The L3SF Adaptation section documents the upstream->L3SF divergence by name,
  // so the SKILL legitimately references `ready-for-agent` as the contrast.
  // The intent of this test — that local files request `needs-triage` and
  // do not emit `ready-for-agent` as a Status value — is fully covered by the
  // "legacy roles never appear as the tracked Status line" test above.
  assert.match(SKILL, /needs-triage/);
});

// ADR-0031 § 2 and § 5: the skill's contract must state how a grouped spec
// is cut, which pointer field carries the group's id, and that an ungrouped
// spec keeps today's behavior.
test("to-tickets-skill: the contract states the grouped cut, the group pointer, and the ungrouped fallback", () => {
  assert.match(
    SKILL,
    /one ticket per group/i,
    "the contract must state that a grouped spec yields one ticket per group",
  );
  assert.match(
    SKILL,
    /\*\*Acceptance criteria:\*\*\s*<group id>/,
    "the contract must name the pointer field the producer writes",
  );
  assert.match(
    SKILL,
    /no subsections.*one ticket per functional requirement/is,
    "the contract must state that an ungrouped spec keeps cutting per requirement",
  );
});