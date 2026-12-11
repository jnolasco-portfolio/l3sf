// Partial read-only MCP bridge — opencode.json registration tests
// (ticket 03, AC-7 + AC-8). The bridge is wired into both
// `<L3SF_HOME>/.opencode/opencode.json` (via `ensureL3sfSkillRegistration`)
// and `<target>/.opencode/opencode.json` (via
// `ensureTargetSkillRegistration`). Both helpers must:
//
//   - write an `mcp.l3sf` entry with the correct command (`tsx` + bin path)
//   - preserve pre-existing `mcp.<other>` keys (e.g. `mcp.github`)
//   - preserve `model`, `provider`, and `theme` keys (the existing
//     contract pinned by `tests/setup.test.ts:1469` and `tests/tui.test.ts:348`)
//   - no-op when the file already matches the desired content
//   - be idempotent on hot paths
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ensureL3sfSkillRegistration,
  ensureTargetSkillRegistration,
} from "../../lib/engine/verbs/opencode-skill-config.ts";
import { MCP_SERVER_NAME } from "../../lib/mcp/server.ts";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "l3sf-mcp-config-"));
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

// --- L3SF_HOME opencode.json ----------------------------------------------

test("mcp: ensureL3sfSkillRegistration writes mcp.<serverName> with the bin command (AC-7)", () => {
  const dir = makeTempDir();
  const fakeHome = dir; // <L3SF_HOME>
  try {
    // The L3SF_HOME helper assumes .opencode/ already exists (the
    // package.json postinstall script creates it on `npm install`).
    mkdirSync(join(fakeHome, ".opencode"), { recursive: true });
    const wrote = ensureL3sfSkillRegistration(fakeHome);
    assert.equal(wrote, true, "first call must write the file");
    const parsed = JSON.parse(
      readFileSync(join(fakeHome, ".opencode", "opencode.json"), "utf8"),
    ) as {
      $schema: string;
      skills: string[];
      mcp: Record<string, { type: string; command: string[] }>;
    };
    const mcpEntry = parsed.mcp[MCP_SERVER_NAME];
    assert.ok(mcpEntry, "mcp entry must be written");
    assert.equal(mcpEntry.type, "local");
    assert.deepEqual(mcpEntry.command, [
      join(fakeHome, "node_modules", ".bin", "tsx"),
      join(fakeHome, "bin", "l3sf-mcp.ts"),
    ]);
  } finally {
    cleanup(dir);
  }
});

test("mcp: ensureL3sfSkillRegistration is a no-op when content already matches (AC-7)", () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    ensureL3sfSkillRegistration(dir);
    const second = ensureL3sfSkillRegistration(dir);
    assert.equal(second, false, "second call with matching content must be a no-op");
  } finally {
    cleanup(dir);
  }
});

test("mcp: ensureL3sfSkillRegistration preserves pre-existing mcp entries (AC-7)", () => {
  const dir = makeTempDir();
  try {
    // Seed a file with `mcp.github` plus stale skills.
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    const target = join(dir, ".opencode", "opencode.json");
    writeFileSync(
      target,
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        mcp: { github: { type: "local", command: ["gh"] } },
        skills: ["/some/old/skills"],
      }, null, 2),
    );
    ensureL3sfSkillRegistration(dir);
    const parsed = JSON.parse(readFileSync(target, "utf8")) as {
      mcp: Record<string, { type: string; command: string[] }>;
      skills: string[];
    };
    assert.deepEqual(parsed.mcp["github"], { type: "local", command: ["gh"] }, "mcp.github must survive");
    assert.ok(parsed.mcp[MCP_SERVER_NAME], "mcp.<serverName> must be added");
    assert.deepEqual(parsed.skills, [`${dir}/skills`], "skills must be replaced");
  } finally {
    cleanup(dir);
  }
});

test("mcp: ensureL3sfSkillRegistration preserves model/provider/theme keys (AC-7)", () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    const target = join(dir, ".opencode", "opencode.json");
    writeFileSync(
      target,
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        model: "anthropic/claude-sonnet-4.5",
        provider: { anthropic: { options: { apiKey: "REDACTED" } } },
        theme: "system",
        mcp: {},
        skills: [],
      }, null, 2),
    );
    ensureL3sfSkillRegistration(dir);
    const parsed = JSON.parse(readFileSync(target, "utf8")) as {
      model: string;
      provider: unknown;
      theme: string;
      mcp: Record<string, unknown>;
      skills: string[];
    };
    assert.equal(parsed.model, "anthropic/claude-sonnet-4.5");
    assert.deepEqual(parsed.provider, { anthropic: { options: { apiKey: "REDACTED" } } });
    assert.equal(parsed.theme, "system");
    assert.ok(parsed.mcp[MCP_SERVER_NAME]);
    assert.deepEqual(parsed.skills, [`${dir}/skills`]);
  } finally {
    cleanup(dir);
  }
});

// --- per-target opencode.json -------------------------------------------

test("mcp: ensureTargetSkillRegistration writes mcp.<serverName> on the target (AC-7)", () => {
  const home = makeTempDir();
  const target = makeTempDir();
  try {
    const wrote = ensureTargetSkillRegistration(home, target);
    assert.equal(wrote, true);
    const parsed = JSON.parse(
      readFileSync(join(target, ".opencode", "opencode.json"), "utf8"),
    ) as {
      mcp: Record<string, { type: string; command: string[] }>;
      skills: string[];
    };
    const mcpEntry = parsed.mcp[MCP_SERVER_NAME];
    assert.ok(mcpEntry, "mcp entry must be written");
    assert.deepEqual(mcpEntry.command, [
      join(home, "node_modules", ".bin", "tsx"),
      join(home, "bin", "l3sf-mcp.ts"),
    ]);
    assert.deepEqual(parsed.skills, [`${home}/skills`]);
  } finally {
    cleanup(home);
    cleanup(target);
  }
});

test("mcp: ensureTargetSkillRegistration is a no-op when content already matches (AC-7)", () => {
  const home = makeTempDir();
  const target = makeTempDir();
  try {
    ensureTargetSkillRegistration(home, target);
    const second = ensureTargetSkillRegistration(home, target);
    assert.equal(second, false, "second call must be a no-op");
  } finally {
    cleanup(home);
    cleanup(target);
  }
});

test("mcp: ensureTargetSkillRegistration preserves pre-existing mcp keys (AC-7)", () => {
  const home = makeTempDir();
  const target = makeTempDir();
  try {
    mkdirSync(join(target, ".opencode"), { recursive: true });
    const targetFile = join(target, ".opencode", "opencode.json");
    writeFileSync(
      targetFile,
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        mcp: { github: { type: "local", command: ["gh"] } },
        skills: ["/some/old/skills"],
      }, null, 2),
    );
    ensureTargetSkillRegistration(home, target);
    const parsed = JSON.parse(readFileSync(targetFile, "utf8")) as {
      mcp: Record<string, { type: string; command: string[] }>;
      skills: string[];
    };
    assert.deepEqual(parsed.mcp["github"], { type: "local", command: ["gh"] });
    assert.ok(parsed.mcp[MCP_SERVER_NAME]);
    assert.deepEqual(parsed.skills, [`${home}/skills`]);
  } finally {
    cleanup(home);
    cleanup(target);
  }
});

// --- harness fails open (AC: registration must not crash) ---------------

test("mcp: ensureL3sfSkillRegistration is safe when the file is malformed JSON", () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    writeFileSync(join(dir, ".opencode", "opencode.json"), "{not valid json");
    // Should not throw; should fall through to a rewrite.
    const wrote = ensureL3sfSkillRegistration(dir);
    assert.equal(wrote, true);
    const parsed = JSON.parse(
      readFileSync(join(dir, ".opencode", "opencode.json"), "utf8"),
    ) as { mcp: Record<string, unknown>; skills: string[] };
    assert.ok(parsed.mcp[MCP_SERVER_NAME]);
  } finally {
    cleanup(dir);
  }
});

test("mcp: ensureTargetSkillRegistration is safe when the file is malformed JSON", () => {
  const home = makeTempDir();
  const target = makeTempDir();
  try {
    mkdirSync(join(target, ".opencode"), { recursive: true });
    writeFileSync(join(target, ".opencode", "opencode.json"), "{not valid json");
    const wrote = ensureTargetSkillRegistration(home, target);
    assert.equal(wrote, true);
    const parsed = JSON.parse(
      readFileSync(join(target, ".opencode", "opencode.json"), "utf8"),
    ) as { mcp: Record<string, unknown>; skills: string[] };
    assert.ok(parsed.mcp[MCP_SERVER_NAME]);
  } finally {
    cleanup(home);
    cleanup(target);
  }
});
