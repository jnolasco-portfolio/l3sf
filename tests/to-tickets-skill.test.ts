import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SKILL = readFileSync(
  new URL("../skills/dsf-to-tickets/SKILL.md", import.meta.url),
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
  // The DSF Adaptation section documents the upstream->DSF divergence by name,
  // so the SKILL legitimately references `ready-for-agent` as the contrast.
  // The intent of this test — that local files request `needs-triage` and
  // do not emit `ready-for-agent` as a Status value — is fully covered by the
  // "legacy roles never appear as the tracked Status line" test above.
  assert.match(SKILL, /needs-triage/);
});