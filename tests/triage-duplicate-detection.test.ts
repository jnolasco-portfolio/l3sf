import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_SIMILARITY_THRESHOLD,
  detectDuplicates,
  tokenize,
  jaccardSimilarity,
  type ExistingTicket,
} from "../lib/triage-duplicate-detection.ts";

function ticket(
  id: string,
  body: string,
  overrides: Partial<ExistingTicket> = {},
): ExistingTicket {
  return { id, body, ...overrides };
}

test("tokenize: lowercases, strips punctuation, drops short tokens", () => {
  const tokens = tokenize("Hello, World! The Quick-Brown Fox.");
  assert.deepEqual(tokens, ["hello", "world", "quick", "brown", "fox"]);
});

test("tokenize: collapses whitespace and drops empty tokens", () => {
  const tokens = tokenize("   foo    bar\t\nbaz   ");
  assert.deepEqual(tokens, ["foo", "bar", "baz"]);
});

test("tokenize: returns an empty array for whitespace-only input", () => {
  assert.deepEqual(tokenize("   \t\n  "), []);
});

test("tokenize: drops single-character tokens", () => {
  const tokens = tokenize("a I am here");
  assert.deepEqual(tokens, ["am", "here"]);
});

test("jaccardSimilarity: identical inputs have similarity 1", () => {
  const a = new Set(["foo", "bar", "baz"]);
  const b = new Set(["foo", "bar", "baz"]);
  assert.equal(jaccardSimilarity(a, b), 1);
});

test("jaccardSimilarity: disjoint inputs have similarity 0", () => {
  const a = new Set(["foo", "bar"]);
  const b = new Set(["baz", "qux"]);
  assert.equal(jaccardSimilarity(a, b), 0);
});

test("jaccardSimilarity: partial overlap matches |A ∩ B| / |A ∪ B|", () => {
  const a = new Set(["foo", "bar", "baz"]);
  const b = new Set(["foo", "bar", "qux"]);
  // intersection = {foo, bar} (size 2); union = {foo, bar, baz, qux} (size 4)
  assert.equal(jaccardSimilarity(a, b), 0.5);
});

test("jaccardSimilarity: two empty sets have similarity 0", () => {
  assert.equal(jaccardSimilarity(new Set(), new Set()), 0);
});

test("DEFAULT_SIMILARITY_THRESHOLD is in [0, 1]", () => {
  assert.ok(
    DEFAULT_SIMILARITY_THRESHOLD >= 0 && DEFAULT_SIMILARITY_THRESHOLD <= 1,
    `expected threshold to be a probability, got ${DEFAULT_SIMILARITY_THRESHOLD}`,
  );
});

test("detectDuplicates: empty candidate list returns a non-duplicate analysis", () => {
  const result = detectDuplicates("any request body", []);
  assert.equal(result.is_duplicate, false);
  assert.deepEqual(result.candidate_ticket_ids, []);
  assert.equal(result.recommended_action, "continue_investigation");
  assert.match(result.similarity_reason, /no/i);
});

test("detectDuplicates: a clearly different request returns non-duplicate", () => {
  const existing = [
    ticket(
      "01-foo.md",
      "Add a CI step that runs pytest on every push and uploads coverage.",
    ),
    ticket(
      "02-bar.md",
      "Refactor the billing module to use a strategy pattern for taxes.",
    ),
  ];
  const result = detectDuplicates(
    "Document the onboarding flow for new engineers joining the team.",
    existing,
  );
  assert.equal(result.is_duplicate, false);
  assert.deepEqual(result.candidate_ticket_ids, []);
  assert.equal(result.recommended_action, "continue_investigation");
});

test("detectDuplicates: a near-identical request is flagged as a duplicate with the candidate id", () => {
  const existing = [
    ticket(
      "01-foo.md",
      "Add a CI step that runs pytest on every push and uploads coverage.",
    ),
    ticket(
      "02-bar.md",
      "Refactor the billing module to use a strategy pattern for taxes.",
    ),
  ];
  const result = detectDuplicates(
    "Add a CI step that runs pytest on every push and uploads coverage.",
    existing,
  );
  assert.equal(result.is_duplicate, true);
  assert.deepEqual(result.candidate_ticket_ids, ["01-foo.md"]);
  assert.equal(result.recommended_action, "close_as_duplicate");
  assert.match(result.similarity_reason, /01-foo\.md/);
});

test("detectDuplicates: weak overlap below threshold is not a duplicate", () => {
  const existing = [
    ticket(
      "01-foo.md",
      "Add a CI step that runs pytest on every push and uploads coverage.",
    ),
  ];
  // Overlap is just the words "Add", "CI", "step", "that" (low signal).
  const result = detectDuplicates(
    "Add a CI step that explains the deployment topology for the platform team.",
    existing,
  );
  assert.equal(result.is_duplicate, false);
  assert.equal(result.recommended_action, "continue_investigation");
});

test("detectDuplicates: returns candidates sorted by similarity (best first)", () => {
  const existing = [
    ticket(
      "01-weak.md",
      "Document the deployment topology for the new engineering team.",
    ),
    ticket(
      "02-strong.md",
      "Add a CI step that runs pytest on every push and uploads coverage.",
    ),
  ];
  const result = detectDuplicates(
    "Add a CI step that runs pytest on every push and uploads coverage.",
    existing,
  );
  assert.equal(result.is_duplicate, true);
  assert.deepEqual(result.candidate_ticket_ids, ["02-strong.md"]);
});

test("detectDuplicates: respects a custom similarity threshold", () => {
  const existing = [
    ticket(
      "01-foo.md",
      "Add a CI step that runs pytest on every push and uploads coverage.",
    ),
  ];
  // Threshold of 1.0 means nothing short of identical counts as a duplicate.
  const strict = detectDuplicates(
    "Add a CI step that runs pytest on every push.",
    existing,
    { similarityThreshold: 1 },
  );
  assert.equal(strict.is_duplicate, false);

  const lax = detectDuplicates(
    "Add a CI step that runs pytest on every push.",
    existing,
    { similarityThreshold: 0.1 },
  );
  assert.equal(lax.is_duplicate, true);
  assert.deepEqual(lax.candidate_ticket_ids, ["01-foo.md"]);
});

test("detectDuplicates: respects topK by limiting candidate count", () => {
  const existing = [
    ticket("01-a.md", "Add CI step to run pytest on push and upload coverage."),
    ticket("02-b.md", "Add CI step to run pytest on push and upload coverage."),
    ticket("03-c.md", "Add CI step to run pytest on push and upload coverage."),
    ticket("04-d.md", "Refactor the billing module to use a strategy pattern."),
  ];
  const result = detectDuplicates(
    "Add CI step to run pytest on push and upload coverage.",
    existing,
    { topK: 2 },
  );
  assert.equal(result.candidate_ticket_ids.length, 2);
});

test("detectDuplicates: similarity_reason names every candidate above threshold", () => {
  const existing = [
    ticket("01-foo.md", "Add CI step that runs pytest on every push."),
    ticket("02-bar.md", "Refactor billing module to use strategy pattern."),
  ];
  const result = detectDuplicates(
    "Add CI step that runs pytest on every push.",
    existing,
  );
  assert.equal(result.is_duplicate, true);
  assert.match(result.similarity_reason, /01-foo\.md/);
  assert.ok(!/02-bar\.md/.test(result.similarity_reason));
});

test("detectDuplicates: ignores candidates with empty bodies", () => {
  const existing = [ticket("01-foo.md", ""), ticket("02-bar.md", "Add CI step that runs pytest on every push.")];
  const result = detectDuplicates(
    "Add CI step that runs pytest on every push.",
    existing,
  );
  assert.equal(result.is_duplicate, true);
  assert.deepEqual(result.candidate_ticket_ids, ["02-bar.md"]);
});

test("detectDuplicates: returns a valid TriageDuplicateAnalysis shape", () => {
  const result = detectDuplicates(
    "Add CI step that runs pytest on every push.",
    [ticket("01-foo.md", "Add CI step that runs pytest on every push.")],
  );
  assert.equal(typeof result.similarity_reason, "string");
  assert.ok(result.similarity_reason.length > 0);
  for (const id of result.candidate_ticket_ids) {
    assert.equal(typeof id, "string");
  }
  assert.ok(
    result.is_duplicate === true ||
      result.is_duplicate === false ||
      result.is_duplicate === "uncertain",
  );
  assert.ok(
    result.recommended_action === "link" ||
      result.recommended_action === "close_as_duplicate" ||
      result.recommended_action === "continue_investigation",
  );
});