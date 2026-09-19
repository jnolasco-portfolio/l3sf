// Agent-frontmatter audit tests (ticket 05). The dispatch primitive spawns
// opencode with `--auto`, which auto-approves every action not explicitly
// denied. The safety net is the agent permission frontmatter: every DSF role
// agent must use object-syntax granular rules for `bash` and `edit` so that
// `--auto` lets only the named commands through and denies the rest.
//
// These tests assert the audit's contract:
//   - Every DSF role agent carries object-syntax permission frontmatter
//     (no plain-string `allow` for `bash` / `edit`).
//   - Implement and merge carry per-command bash allow-lists (deny-by-default).
//   - Triage, refine, review, verify are read-only (`bash: deny`, `edit: deny`,
//     `write: deny`).
//   - No implicit `ask` left in agent files.
//   - The audit only locks the frontmatter for the upcoming `--auto`
//     enablement in T06; no behaviour change at this stage.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const AGENTS_DIR = join(PROJECT_ROOT, "agents");

// The seven DSF role agent files (the dispatch primitive's `ROLES` set;
// matches the registry in `lib/engine/providers/types.ts`).
const DSF_ROLE_AGENTS = [
  "dsf-triage.md",
  "dsf-refine.md",
  "dsf-implement.md",
  "dsf-review.md",
  "dsf-verify.md",
  "dsf-merge.md",
  "dsf-ci.md",
] as const;

function readAgent(name: (typeof DSF_ROLE_AGENTS)[number]): string {
  return readFileSync(join(AGENTS_DIR, name), "utf8");
}

// Extracts the YAML frontmatter block (between the two leading `---` markers)
// and parses it as a minimal permission record. We do not pull in a YAML
// dependency for the audit; the agent files are simple enough that a few
// targeted regexes pin the contract.
function extractPermissionBlock(content: string): {
  permissionText: string;
  hasBash: boolean;
  hasEdit: boolean;
  hasWrite: boolean;
} {
  const fmMatch = /^---\n([\s\S]*?)\n---/.exec(content);
  assert.ok(fmMatch !== null, `agent file is missing YAML frontmatter: ${content.slice(0, 80)}`);
  const frontmatter = fmMatch[1] ?? "";
  const permMatch = /^permission:\n((?:\s{2,}.*\n?)+)/m.exec(frontmatter);
  assert.ok(permMatch !== null, "agent frontmatter is missing a `permission:` block");
  const permissionText = permMatch[1] ?? "";
  return {
    permissionText,
    hasBash: /\n\s{2,}bash:/m.test(permissionText),
    hasEdit: /\n\s{2,}edit:/m.test(permissionText),
    hasWrite: /\n\s{2,}write:/m.test(permissionText),
  };
}

const READ_ONLY_AGENTS = ["dsf-triage.md", "dsf-refine.md", "dsf-review.md", "dsf-verify.md"] as const;
const WRITE_ALLOWLIST_AGENTS = ["dsf-implement.md", "dsf-merge.md", "dsf-ci.md"] as const;

test("agent frontmatter: every DSF role agent carries a permission block", () => {
  for (const name of DSF_ROLE_AGENTS) {
    const content = readAgent(name);
    const { permissionText } = extractPermissionBlock(content);
    assert.ok(permissionText.length > 0, `${name} has no permission block`);
  }
});

test("agent frontmatter: bash and edit use object syntax (no plain `allow` strings)", () => {
  // The audit's lock-in step: every DSF role agent's bash/edit uses object
  // syntax with per-command allow-lists. A regression that flips any of them
  // back to a plain `bash: allow` makes `--auto` unsafe and breaks the audit.
  for (const name of DSF_ROLE_AGENTS) {
    const content = readAgent(name);
    const { permissionText } = extractPermissionBlock(content);
    // Plain-string bash: deny/allow/ask — every agent must use the
    // object-syntax form instead.
    assert.ok(
      !/^\s{2,}bash:\s+(allow|deny|ask)\s*$/m.test(permissionText),
      `${name} has plain-string bash permission; use object syntax for --auto safety`,
    );
    // Same for edit when the role allows it (read-only roles already use
    // `edit: deny` in plain form per the current audit; the audit requires
    // those converted to object syntax too).
    if (WRITE_ALLOWLIST_AGENTS.includes(name as (typeof WRITE_ALLOWLIST_AGENTS)[number])) {
      assert.ok(
        !/^\s{2,}edit:\s+(allow|deny|ask)\s*$/m.test(permissionText),
        `${name} has plain-string edit permission; use object syntax`,
      );
    }
  }
});

test("agent frontmatter: triage / refine / review / verify are read-only (bash deny, edit deny, write deny)", () => {
  // The four read-only roles keep their surface minimal: `bash: deny` (every
  // command denied), `edit: deny`, `write: deny`. The audit reformat to
  // object syntax is recorded; the read-only contract is unchanged.
  for (const name of READ_ONLY_AGENTS) {
    const content = readAgent(name);
    const { permissionText } = extractPermissionBlock(content);
    // `bash: {"*": "deny"}` — every command denied by default.
    assert.match(permissionText, /bash:[\s\S]*"\*":\s+deny/, `${name} bash is not deny-by-default`);
    assert.match(permissionText, /edit:[\s\S]*"\*":\s+deny/, `${name} edit is not deny-by-default`);
    if (name === "dsf-triage.md" || name === "dsf-review.md") {
      assert.match(permissionText, /write:[\s\S]*"\*":\s+deny/, `${name} write is not deny-by-default`);
    }
  }
});

test("agent frontmatter: refine allows writing only the per-feature spec file", () => {
  // The Refine Sub-agent's hard rule is "you may create or overwrite exactly
  // one file: the spec". The audit records this with a per-pattern write
  // allow-list scoped to `.scratch/*/spec.md`.
  const content = readAgent("dsf-refine.md");
  const { permissionText } = extractPermissionBlock(content);
  assert.match(permissionText, /write:[\s\S]*"\.scratch\/\*\/spec\.md":\s+allow/);
  assert.match(permissionText, /write:[\s\S]*"\*":\s+deny/);
});

test("agent frontmatter: implement carries a per-command bash allow-list (deny-by-default)", () => {
  // The Implement Sub-agent's bash surface is the tool list it actually
  // needs: `git *` (read-only checks + the single implementation commit),
  // `npm test *`, `npm run *`, `npx *`, `tsx *`, `tsc *`, and version probes.
  // Everything else is denied; cross-repo push, force push, branch delete,
  // and switch are explicit denies.
  const content = readAgent("dsf-implement.md");
  const { permissionText } = extractPermissionBlock(content);
  assert.match(permissionText, /"git commit \*":\s+allow/);
  assert.match(permissionText, /"npm test \*":\s+allow/);
  assert.match(permissionText, /"git push \*":\s+deny/);
  assert.match(permissionText, /"git checkout \*":\s+deny/);
  assert.match(permissionText, /"\*":\s+deny/);
});

test("agent frontmatter: merge allows the push / open-PR surface but denies cross-repo push", () => {
  // The Merge Sub-agent's bash surface: `git *` for the merge bookkeeping,
  // `gh pr create *`, `gh pr edit *`, `gh pr view *`, `gh pr list *`,
  // `gh pr checks *`. Cross-repo push, force push, and `gh pr merge` (the
  // human must merge via `gh` themselves — Merge records the merge, never
  // performs it through `gh`) are denied.
  const content = readAgent("dsf-merge.md");
  const { permissionText } = extractPermissionBlock(content);
  assert.match(permissionText, /"git merge \*":\s+allow/);
  assert.match(permissionText, /"gh pr create \*":\s+allow/);
  assert.match(permissionText, /"gh pr edit \*":\s+allow/);
  assert.match(permissionText, /"git push origin \*":\s+deny/);
  assert.match(permissionText, /"git push --force \*":\s+deny/);
  assert.match(permissionText, /"gh pr merge \*":\s+deny/);
  assert.match(permissionText, /"\*":\s+deny/);
});

test("agent frontmatter: ci carries a per-command bash allow-list (deny-by-default)", () => {
  // The CI Sub-agent runs the inline recipe: git read-only + npm/tsc/npx +
  // version probes. The audit mirrors Implement's pattern but with a
  // narrower git surface (no `git commit`, no `git push`, no destructive ops).
  const content = readAgent("dsf-ci.md");
  const { permissionText } = extractPermissionBlock(content);
  assert.match(permissionText, /"git status":\s+allow/);
  assert.match(permissionText, /"git rev-parse \*":\s+allow/);
  assert.match(permissionText, /"npm test \*":\s+allow/);
  assert.match(permissionText, /"\*":\s+deny/);
});

test("agent frontmatter: no implicit `ask` left in any DSF agent", () => {
  // The audit's contract: every --auto-relevant decision is visible in the
  // diff; no implicit `ask` left in agent files. `ask` would prompt on
  // every spawn, defeating --auto's non-interactive contract.
  for (const name of DSF_ROLE_AGENTS) {
    const content = readAgent(name);
    const { permissionText } = extractPermissionBlock(content);
    assert.ok(
      !/:\s+ask\b/.test(permissionText),
      `${name} has an implicit 'ask' in its permission block; the audit forbids --auto-blocking asks`,
    );
  }
});

test("agent frontmatter: every DSF agent denies task, webfetch, websearch", () => {
  // The audit's contract: no spawning other agents (task), no browsing
  // (webfetch), no search (websearch). Even the implement/merge roles that
  // have wide bash surfaces never network out or spawn sub-agents.
  for (const name of DSF_ROLE_AGENTS) {
    const content = readAgent(name);
    const { permissionText } = extractPermissionBlock(content);
    assert.match(permissionText, /task:\s+deny/, `${name} does not deny 'task'`);
    // webfetch / websearch use string form ('deny') because opencode 1.18.31's
    // `PermissionActionConfig` schema rejects the object form `{ "*": deny }`
    // for these two tools (it accepts the object form for `bash` / `edit` /
    // `write` only).
    assert.match(permissionText, /webfetch:\s+deny/, `${name} does not deny webfetch by default`);
    assert.match(permissionText, /websearch:\s+deny/, `${name} does not deny websearch by default`);
  }
});
