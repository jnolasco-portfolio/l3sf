// Ticket 12: `readL3sfConfig` — the `workspace` + `policy` sections of the
// nearest `l3sf.config.json`, mirroring the `model` config walk in
// `lib/ai/provider.ts`. The gate + workspace factory consume this so a
// `l3sf.config.json` can enable worktree isolation and command/path allowlists
// without touching code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readL3sfConfig } from "../../lib/engine/l3sf-config.ts";

test("l3sf-config: reads workspace.kind + policy sections from the nearest config", () => {
  const root = mkdtempSync(join(tmpdir(), "l3sf-config-test-"));
  try {
    const nested = join(root, "a", "b");
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      join(root, "l3sf.config.json"),
      JSON.stringify({
        model: "anthropic/claude-sonnet-4-5",
        workspace: { kind: "worktree", baseBranch: "main" },
        policy: {
          allowCommands: ["npm test", "npm run typecheck", "node", "tsx"],
          allowPaths: [".scratch"],
          maxOutputBytes: 1_000_000,
        },
      }),
      "utf8",
    );
    const cfg = readL3sfConfig(nested);
    assert.ok(cfg !== null);
    // `model` is not this reader's concern — only workspace + policy.
    assert.equal(cfg.workspace?.kind, "worktree");
    assert.equal(cfg.workspace?.baseBranch, "main");
    assert.deepEqual(cfg.policy?.allowCommands, ["npm test", "npm run typecheck", "node", "tsx"]);
    assert.deepEqual(cfg.policy?.allowPaths, [".scratch"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("l3sf-config: returns null when no config exists up the tree", () => {
  const root = mkdtempSync(join(tmpdir(), "l3sf-config-none-"));
  try {
    assert.equal(readL3sfConfig(root), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("l3sf-config: a config without a policy section leaves policy undefined", () => {
  const root = mkdtempSync(join(tmpdir(), "l3sf-config-ws-"));
  try {
    writeFileSync(
      join(root, "l3sf.config.json"),
      JSON.stringify({ workspace: { kind: "local" } }),
      "utf8",
    );
    const cfg = readL3sfConfig(root);
    assert.ok(cfg !== null);
    assert.equal(cfg.workspace?.kind, "local");
    assert.equal(cfg.policy, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});