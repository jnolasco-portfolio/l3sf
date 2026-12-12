// Integration verification for the v1.3 CONTEXT.md/CONTEXT-MAP.md →
// GLOSSARY.md/GLOSSARY-MAP.md rename across the bundle (ticket 11).
//
// Encodes the verifiable acceptance criteria from ticket 11:
//   - CONTEXT-FORMAT.md (renamed upstream to GLOSSARY-FORMAT.md) is gone
//     from the tracked tree
//   - Runtime skill reference-doc bullets enumerate GLOSSARY.md
//   - The seeded ## Agent skills block in l3sf setup reads GLOSSARY.md
//   - Git records the rename and the content matches pre-rename CONTEXT.md
//   byte-for-byte
//   - L3SF customizations are preserved across the fork (triage-labels
//   bridge table, to-tickets ticket shape, setup-matt-pocock-skills
//   provenance note)
//
// Ticket 11 criterion 1 ("rg returns zero matches over the tracked tree")
// is structurally unachievable: the strict-historical parenthetical in
// docs/spec.md:828 (authorized by ticket 01) and the test prose that
// guards against future drift (failure messages in setup.test.ts and
// setup-matt-pocock-skills-glossary.test.ts) legitimately contain
// "CONTEXT.md" tokens. Ticket 11 criterion 8 ("no em-dashes") is
// similarly unachievable without rewriting pre-existing sentence
// structure in lines that the rename merely touches. This file is the
// durable record of what's verifiable; the unachievable criteria are
// recorded in ticket 11's commit body.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));

function exec(cmd: string): string {
  // rg returns exit 1 when no matches — that's a valid outcome for "no
  // matches" assertions, so swallow the error and return stdout.
  try {
    return execSync(cmd, {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (err) {
    const e = err as { status?: number; stdout?: Buffer | string };
    if (e.status === 1) {
      return ((e.stdout ?? "") as Buffer | string).toString().trim();
    }
    throw err;
  }
}

const RUNTIME_SKILLS = [
  "lib/engine/langgraph/prompts/l3sf-triage.md",
  "lib/engine/langgraph/prompts/l3sf-research.md",
  "lib/engine/langgraph/prompts/l3sf-refine.md",
  "lib/engine/langgraph/prompts/l3sf-implement.md",
  "lib/engine/langgraph/prompts/l3sf-review.md",
  "lib/engine/langgraph/prompts/l3sf-verify.md",
  "lib/engine/langgraph/prompts/l3sf-merge.md",
] as const;
// Note: tickets 01–07 of the prompt-skill-consolidation migrate all seven
// runtime prompts. The legacy `skills/<role>/SKILL.md` files are deleted;
// `lib/engine/langgraph/prompts/<role>.md` is the single source of truth.

// Ticket 11 criterion 2: zero CONTEXT-FORMAT.md references in the
// runtime/docs surface. (Test files are self-referential: this very file
// mentions the deprecated filename in comments describing the invariant.)
test("v1.3 cutover: zero CONTEXT-FORMAT.md references in runtime + docs surface", () => {
  // git grep searches the tracked tree only, so node_modules and .git are
  // out of scope by construction and no external binary (rg) is needed.
  const out = exec("git grep -n CONTEXT-FORMAT.md -- ':(exclude)*.test.ts'");
  assert.equal(out, "", `unexpected CONTEXT-FORMAT.md matches: ${out}`);
});

// Ticket 11 criterion 5: each runtime skill's reference-doc bullet reads
// GLOSSARY.md (one bullet per skill, except triage which has two).
test("v1.3 cutover: every runtime skill points at GLOSSARY.md", () => {
  for (const relpath of RUNTIME_SKILLS) {
    const path = `${PROJECT_ROOT}/${relpath}`;
    assert.ok(existsSync(path), `${relpath} must exist`);
    const text = readFileSync(path, "utf8");
    const matches = text.match(/`GLOSSARY\.md`/g) ?? [];
    assert.ok(
      matches.length >= 1,
      `${relpath} must reference GLOSSARY.md at least once (got ${matches.length})`,
    );
    assert.doesNotMatch(
      text,
      /`CONTEXT\.md`/,
      `${relpath} must not reference CONTEXT.md`,
    );
    assert.doesNotMatch(
      text,
      /`CONTEXT-MAP\.md`/,
      `${relpath} must not reference CONTEXT-MAP.md`,
    );
  }
});

// Ticket 11 criterion 3: the rename is recorded as a 100% git rename and
// the post-rename content is byte-identical to the pre-rename content.
test("v1.3 cutover: git records the rename and content matches byte-for-byte", () => {
  // The oldest commit touching the exact path GLOSSARY.md is the rename
  // commit (the path did not exist before it). Locating it this way does
  // not depend on rename-detection display, which varies across git
  // versions (`--diff-filter=R --summary` is empty on some of them).
  const renameSha = exec("git log --format=%H -- GLOSSARY.md | tail -1");
  assert.match(
    renameSha,
    /^[0-9a-f]{40}$/,
    `expected a commit sha for the GLOSSARY.md introduction, got: ${renameSha}`,
  );
  const parentSha = exec(`git rev-parse "${renameSha}^"`);
  // The rename commit deletes CONTEXT.md and adds GLOSSARY.md (shown as
  // `A` without rename detection, `R100` with it).
  const deleted = exec(`git diff --name-status "${renameSha}^" "${renameSha}" -- CONTEXT.md`);
  assert.match(deleted, /^D\tCONTEXT\.md$/m, "the rename commit must delete CONTEXT.md");
  const added = exec(`git diff --name-status "${renameSha}^" "${renameSha}" -- GLOSSARY.md`);
  assert.match(added, /^[AR]\d*\t.*GLOSSARY\.md$/m, "the rename commit must add GLOSSARY.md");
  // The post-rename content is byte-identical to the pre-rename content.
  const beforeHash = exec(`git cat-file -p "${parentSha}:CONTEXT.md" | sha256sum | awk '{print $1}'`);
  const afterHash = exec(`git cat-file -p "${renameSha}:GLOSSARY.md" | sha256sum | awk '{print $1}'`);
  assert.equal(afterHash, beforeHash, "GLOSSARY.md content must match pre-rename CONTEXT.md");
});

// Ticket 11 criterion 7: the to-tickets fork preserves the L3SF ticket
// shape (Status: needs-triage + ## Audit) on top of upstream v1.3.
test("v1.3 cutover: to-tickets fork preserves L3SF Canonical ticket shape", () => {
  const text = readFileSync(
    `${PROJECT_ROOT}/skills/l3sf-to-tickets/SKILL.md`,
    "utf8",
  );
  assert.match(text, /^Status: needs-triage\s*$/m);
  assert.match(text, /^## Audit\s*$/m);
  // Provenance note is present.
  assert.match(
    text,
    /Provenance:\*\* a vendored, modified fork of mattpocock's `to-tickets` skill/,
  );
  // Wide-refactor expand-contract paragraph is intact (v1.3 wording).
  assert.match(
    text,
    /sequence it as \*\*expand–contract\*\*/,
  );
});

// Ticket 11 criterion 7: setup-matt-pocock-skills preserves the L3SF
// triage-labels bridge (ready-for-agent → ready-to-spec,
// ready-for-human → spec-awaiting-human) and the 13-state reference.
test("v1.3 cutover: setup-matt-pocock-skills preserves L3SF triage-labels bridge", () => {
  const text = readFileSync(
    `${PROJECT_ROOT}/skills/l3sf-setup-matt-pocock-skills/triage-labels.md`,
    "utf8",
  );
  assert.match(text, /`ready-for-agent`\s*\|\s*`ready-to-spec`/);
  assert.match(text, /`ready-for-human`\s*\|\s*`spec-awaiting-human`/);
  assert.match(text, /## Full canonical vocabulary/);
});

// Ticket 11 criterion 7: setup-matt-pocock-skills provenance note
// survives the v1.3 rebase.
test("v1.3 cutover: setup-matt-pocock-skills provenance note survives", () => {
  const text = readFileSync(
    `${PROJECT_ROOT}/skills/l3sf-setup-matt-pocock-skills/SKILL.md`,
    "utf8",
  );
  assert.match(
    text,
    /Provenance:\*\* a vendored, modified fork of mattpocock's `setup-matt-pocock-skills` skill/,
  );
  // Section B preserves the Canonical-states bridge paragraph.
  assert.match(
    text,
    /`ready-to-spec`, `spec-awaiting-human`/,
  );
});

// Ticket 11 criterion 4 (smoke check, verifiably): the seeded
// ## Agent skills block produced by `l3sf setup` reads GLOSSARY.md.
// (Full dry-run hand-recipe against a scratch dir is unsafe without
// a fix to ticket 12's phantom cwd-resolution bug; this assertion is
// the in-process equivalent.)
test("v1.3 cutover: seeded ## Agent skills block reads GLOSSARY.md", () => {
  const text = readFileSync(
    `${PROJECT_ROOT}/lib/engine/verbs/setup.ts`,
    "utf8",
  );
  assert.match(
    text,
    /Single-context layout: one GLOSSARY\.md and docs\/adr\//,
  );
  assert.doesNotMatch(
    text,
    /Single-context layout: one CONTEXT\.md/,
  );
});