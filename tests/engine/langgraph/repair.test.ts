// Ticket 02: `lib/engine/langgraph/repair.ts` — the bounded generate→validate
// repair loop (spec US 8-9). Unit-tested in isolation here: first-try success,
// issue-feedback across retries, exhaustion, and non-zod error propagation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z, type ZodIssue } from "zod";

import {
  formatZodIssues,
  RepairExhaustedError,
  repairLoop,
} from "../../../lib/engine/langgraph/repair.ts";

const sampleSchema = z.object({
  ok: z.boolean(),
  note: z.string().min(3),
});

function issuesFromInvalid(value: unknown): readonly ZodIssue[] {
  try {
    sampleSchema.parse(value);
  } catch (err) {
    if (err instanceof z.ZodError) return err.issues;
  }
  throw new Error("fixture value unexpectedly validated");
}

test("repairLoop: first attempt validates → returns the value with attempts=1", async () => {
  const { value, attempts } = await repairLoop({
    generate: () => ({ ok: true, note: "fine" }),
    validate: (candidate) => sampleSchema.parse(candidate),
  });

  assert.deepEqual(value, { ok: true, note: "fine" });
  assert.equal(attempts, 1);
});

test("repairLoop: feeds formatted issues back to generate across retries", async () => {
  const feedbacks: Array<string | null> = [];
  const { value, attempts } = await repairLoop({
    retryBudget: 2,
    generate: (feedback) => {
      feedbacks.push(feedback);
      if (feedbacks.length === 1) return { ok: "not-a-bool" }; // fails `ok`
      if (feedbacks.length === 2) return { ok: true, note: "ab" }; // fails `note`
      return { ok: true, note: "good enough" };
    },
    validate: (candidate) => sampleSchema.parse(candidate),
  });

  assert.deepEqual(value, { ok: true, note: "good enough" });
  assert.equal(attempts, 3);
  assert.equal(feedbacks[0], null, "first attempt gets no feedback");
  assert.match(feedbacks[1] ?? "", /ok/, "second attempt sees the `ok` issue");
  assert.match(feedbacks[2] ?? "", /note/, "third attempt sees the `note` issue");
});

test("repairLoop: throws RepairExhaustedError when the budget is spent", async () => {
  await assert.rejects(
    repairLoop({
      retryBudget: 1, // 2 attempts total
      generate: () => ({ ok: "always wrong" }),
      validate: (candidate) => sampleSchema.parse(candidate),
    }),
    (err: unknown) => {
      assert.ok(err instanceof RepairExhaustedError, "expected RepairExhaustedError");
      assert.equal(err.attempts, 2);
      assert.ok(
        err.issues.some((issue) => issue.path[0] === "ok"),
        "carries the last validation issues",
      );
      assert.match(err.message, /repair budget exhausted/);
      return true;
    },
  );
});

test("repairLoop: non-zod errors propagate immediately (a crash is not a repair target)", async () => {
  await assert.rejects(
    repairLoop({
      generate: () => {
        throw new Error("provider exploded");
      },
      validate: (candidate) => sampleSchema.parse(candidate),
    }),
    /provider exploded/,
  );
});

test("formatZodIssues: renders dotted paths and messages", () => {
  const text = formatZodIssues(issuesFromInvalid({ ok: "x", note: 1 }));

  assert.match(text, /ok/);
  assert.match(text, /note/);
  // One bullet per issue.
  assert.equal(text.split("\n").length, 2);
});

test("formatZodIssues: empty issues fall back to a generic message", () => {
  assert.equal(formatZodIssues([]), "the emitted value failed validation");
});