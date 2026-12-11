// Tests that the L3SF fork of `setup-matt-pocock-skills` ships the v1.3
// consumer-repo convention (`GLOSSARY.md` / `GLOSSARY-MAP.md`) — see
// ticket 03. Upstream v1.3 renames CONTEXT.md/CONTEXT-MAP.md across the
// skill body and the seed `domain.md` template; the L3SF fork must apply
// the same rename while preserving the L3SF customizations (provenance
// note, Section B bridge, single-context default).
//
// Scoped to `skills/l3sf-setup-matt-pocock-skills/` — the vendored skill
// folder the runtime copies into target repos. The test is a thin grep
// guard so a future fork drift toward CONTEXT.md fails CI loudly.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = fileURLToPath(
  new URL("../skills/l3sf-setup-matt-pocock-skills", import.meta.url),
);

// Recursively collect every text file under the skill folder, excluding
// anything under `agents/` (the openai.yaml agent descriptor, which
// doesn't reference domain-glossary filenames).
function collectMarkdown(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (name === "agents") continue;
      out.push(...collectMarkdown(full));
      continue;
    }
    if (!name.endsWith(".md")) continue;
    out.push(full);
  }
  return out;
}

const FILES = collectMarkdown(SKILL_DIR);

const LEGACY_PATTERN = /CONTEXT(-MAP)?\.md/g;

test("setup-matt-pocock-skills: skill folder contains zero legacy CONTEXT/CONTEXT-MAP.md references (ticket 03)", () => {
  const offenders: Array<{ file: string; line: number; text: string }> = [];
  for (const file of FILES) {
    const lines = readFileSync(file, "utf8").split("\n");
    for (const [i, line] of lines.entries()) {
      const match = LEGACY_PATTERN.exec(line);
      if (match) {
        offenders.push({ file, line: i + 1, text: line.trim() });
        LEGACY_PATTERN.lastIndex = 0;
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `legacy CONTEXT.md references must be renamed to GLOSSARY.md:\n${offenders
      .map((o) => `  ${o.file}:${o.line} — ${o.text}`)
      .join("\n")}`,
  );
});

test("setup-matt-pocock-skills: SKILL.md ships the v1.3 Domain docs header wording", () => {
  const skill = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  // v1.3 bullet wording.
  assert.match(
    skill,
    /- \*\*Domain docs\*\*: where `GLOSSARY\.md` and ADRs live/,
  );
});

test("setup-matt-pocock-skills: SKILL.md preserves the L3SF provenance note", () => {
  const skill = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  assert.match(
    skill,
    /\*\*Provenance:\*\* a vendored, modified fork of mattpocock's `setup-matt-pocock-skills` skill/,
  );
});

test("setup-matt-pocock-skills: SKILL.md Section B preserves the L3SF Canonical-states bridge", () => {
  const skill = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  assert.match(
    skill,
    /`ready-to-spec`, `spec-awaiting-human`/,
    "Section B must still describe the L3SF Canonical-states mapping",
  );
});

test("setup-matt-pocock-skills: domain.md ASCII tree uses GLOSSARY.md (v1.3 convention)", () => {
  const domain = readFileSync(join(SKILL_DIR, "domain.md"), "utf8");
  assert.match(domain, /├── GLOSSARY\.md/);
  assert.match(domain, /├── GLOSSARY-MAP\.md/);
});