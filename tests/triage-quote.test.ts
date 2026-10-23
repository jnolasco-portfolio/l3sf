// The `body_quote` verbatim check (corridor-2026-10-22/26).
//
// The engine checks the quote after a dispatch returns; the bridge checks it at
// `submit_envelope` on the opencode carrier. Both must agree on the region and
// the normalization, which is why the check lives in one module.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  isVerbatimQuote,
  normalizeQuoteText,
  ticketNarrativeText,
} from "../lib/triage-quote.ts";

const TICKET = {
  preamble: "# 01: Static assets\n\n**What to build:** serve the todo app's static UI.",
  body: "## Body\n\nThe server serves `public/` at the site root.",
};

test("triage-quote: the narrative region is preamble plus body", () => {
  const narrative = ticketNarrativeText(TICKET);
  assert.match(narrative, /^# 01: Static assets/);
  assert.match(narrative, /The server serves/);
});

test("triage-quote: whitespace differences do not fail a quote", () => {
  const narrative = ticketNarrativeText(TICKET);
  assert.equal(isVerbatimQuote("The server serves\n`public/`  at the site root.", narrative), true);
  assert.equal(normalizeQuoteText("a\n\n b\tc "), "a b c");
});

test("triage-quote: a quote wrapped in quotation marks is not verbatim", () => {
  const narrative = ticketNarrativeText(TICKET);
  assert.equal(
    isVerbatimQuote('"The server serves `public/` at the site root."', narrative),
    false,
  );
});

test("triage-quote: an invented sentence is not verbatim", () => {
  const narrative = ticketNarrativeText(TICKET);
  assert.equal(isVerbatimQuote("The server compiles the assets at build time.", narrative), false);
});

test("triage-quote: an empty quote is never verbatim", () => {
  assert.equal(isVerbatimQuote("   ", ticketNarrativeText(TICKET)), false);
});
