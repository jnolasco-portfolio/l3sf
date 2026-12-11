// Role-card reference audit.
//
// `agents/l3sf-<role>.md` is the doc-only audit surface for each role: the
// place a reviewer who does not read the source goes to learn which module
// enforces what. That only works if the paths it names resolve.
//
// The drift this pins: the engine's cut-over deleted the six model-loop
// LangGraph subgraphs (`lib/engine/langgraph/subgraphs/{triage,refine,
// implement,review,verify,research}.ts`) and the prompt-skill consolidation
// deleted every runtime role's `skills/l3sf-<role>/SKILL.md`. The role cards
// kept pointing at all of them. A reviewer following a card landed on a
// missing file with no signal that the card was stale.
//
// The rule: every repo-relative path a card names must exist on disk.
// Runtime ticket paths (`.scratch/...`) and upstream reference documents are
// not repo files and are excluded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// A repo-relative path: two or more `/`-separated segments ending in a
// known file extension. The extension set keeps prose like "T11/T12" out.
const PATH_PATTERN = /\b[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.(?:ts|md|json|ya?ml)\b/g;

// Not repo files:
//   - `.scratch/...` — a runtime ticket path, a template, not a file.
//   - `agents/factory/...` — the upstream reference document, not vendored here.
const NON_REPO_PREFIXES = [".scratch/", "agents/factory/"];

function roleCards(): string[] {
  return readdirSync(join(ROOT, "agents"))
    .filter((e) => e.startsWith("l3sf-") && e.endsWith(".md"))
    .sort();
}

function referencedPaths(card: string): string[] {
  const src = readFileSync(join(ROOT, "agents", card), "utf8");
  const found = new Set<string>();
  for (const m of src.matchAll(PATH_PATTERN)) {
    const p = m[0];
    if (NON_REPO_PREFIXES.some((prefix) => p.startsWith(prefix))) continue;
    found.add(p);
  }
  return [...found].sort();
}

test("role cards: every repo path a card names exists on disk", () => {
  const cards = roleCards();
  assert.ok(cards.length >= 9, "the role-card set must not shrink silently");
  const broken: string[] = [];
  for (const card of cards) {
    for (const p of referencedPaths(card)) {
      if (!existsSync(join(ROOT, p))) broken.push(`${card} -> ${p}`);
    }
  }
  assert.deepEqual(
    broken,
    [],
    "role cards name paths that no longer exist; a reviewer following one lands on a missing file",
  );
});

test("role cards: each card names the role's bundled prompt", () => {
  // The bundled prompt is the role's single source of truth. A card that
  // does not name it cannot tell a reviewer where the contract lives.
  for (const card of roleCards()) {
    const role = card.replace(/^l3sf-/, "").replace(/\.md$/, "");
    if (role === "orchestrator") continue; // the router doc names no role prompt
    const src = readFileSync(join(ROOT, "agents", card), "utf8");
    assert.match(
      src,
      new RegExp(`lib/engine/langgraph/prompts/l3sf-${role}\\.md`),
      `agents/${card} must reference the bundled prompt lib/engine/langgraph/prompts/l3sf-${role}.md`,
    );
  }
});
