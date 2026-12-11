import { test } from "node:test";
import assert from "node:assert/strict";

import {
  hasValidTrackerTitle,
  parsePRsFlag,
  parseTrackerKind,
} from "../lib/tracker-config.ts";

test("parseTrackerKind returns 'local' for the repo's actual docs/agents/issue-tracker.md", () => {
  const doc = [
    "# Issue tracker: Local Markdown",
    "",
    "Issues and specs for this repo live as markdown files in `.scratch/`.",
    "",
  ].join("\n");
  assert.equal(parseTrackerKind(doc), "local");
});

test("parseTrackerKind returns 'other' for an unrecognised tracker kind", () => {
  const doc = [
    "# Issue tracker: Jira",
    "",
    "We use Jira for this project.",
    "",
  ].join("\n");
  assert.equal(parseTrackerKind(doc), "other");
});

test("parseTrackerKind returns 'github' for a docs/agents/issue-tracker.md that declares GitHub", () => {
  // Mirrors skills/l3sf-setup-matt-pocock-skills/issue-tracker-github.md:1
  // (`# Issue tracker: GitHub`). The verb's GH-path branch consumes
  // this; without it the runtime wiring (ticket 22) cannot decide
  // whether to dispatch to runProductionAnswerGate or the local
  // answerGateUnderLock path.
  const doc = [
    "# Issue tracker: GitHub",
    "",
    "Issues live as GitHub Issues; the GH tracker polls them.",
    "",
  ].join("\n");
  assert.equal(parseTrackerKind(doc), "github");
});

test("parsePRsFlag returns true when the doc contains 'PRs as a request surface: yes'", () => {
  const doc = [
    "# Issue tracker: Local Markdown",
    "",
    "**PRs as a request surface: yes.** Treat PRs as feature requests; `/triage` reads this flag.",
    "",
  ].join("\n");
  assert.equal(parsePRsFlag(doc), true);
});

test("parsePRsFlag returns false when the doc contains 'PRs as a request surface: no'", () => {
  const doc = [
    "# Issue tracker: Local Markdown",
    "",
    "**PRs as a request surface: no.** External PRs do not enter the triage queue.",
    "",
  ].join("\n");
  assert.equal(parsePRsFlag(doc), false);
});

test("parsePRsFlag returns null when the doc has no 'PRs as a request surface' flag", () => {
  const doc = [
    "# Issue tracker: Local Markdown",
    "",
    "Issues and specs for this repo live as markdown files in `.scratch/`.",
    "",
  ].join("\n");
  assert.equal(parsePRsFlag(doc), null);
});

test("hasValidTrackerTitle accepts a well-formed title", () => {
  const content = [
    "# Issue tracker: Local Markdown",
    "",
    "Issues live in `.scratch/`.",
    "",
  ].join("\n");
  assert.equal(hasValidTrackerTitle(content), true);
});

test("hasValidTrackerTitle rejects a file with no '# Issue tracker:' title", () => {
  const content = [
    "# Some other heading",
    "",
    "This file has no tracker declaration.",
    "",
  ].join("\n");
  assert.equal(hasValidTrackerTitle(content), false);
});

test("hasValidTrackerTitle rejects a file with only an H2 'Issue tracker' heading", () => {
  const content = [
    "## Issue tracker: Local Markdown",
    "",
    "Wrong heading level.",
    "",
  ].join("\n");
  assert.equal(hasValidTrackerTitle(content), false);
});
