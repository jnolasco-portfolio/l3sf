import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, symlinkSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  expectedOrchestratorFilePath,
  isSelfHostingViaSymlink,
  readAgentsMdContent,
} from "../lib/boot-check-io.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-boot-io-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("readAgentsMdContent: returns null when AGENTS.md does not exist", async () => {
  const toplevel = makeTempDir();
  try {
    const result = await readAgentsMdContent(toplevel);
    assert.equal(result, null);
  } finally {
    cleanup();
  }
});

test("readAgentsMdContent: returns file content when AGENTS.md exists", async () => {
  const toplevel = makeTempDir();
  try {
    writeFileSync(
      join(toplevel, "AGENTS.md"),
      "## Agent skills\n\nstuff\n",
      "utf8",
    );
    const result = await readAgentsMdContent(toplevel);
    assert.equal(result, "## Agent skills\n\nstuff\n");
  } finally {
    cleanup();
  }
});

test("isSelfHostingViaSymlink: false when .opencode/agents/dsf-orchestrator.md does not exist", async () => {
  const toplevel = makeTempDir();
  try {
    const result = await isSelfHostingViaSymlink(toplevel);
    assert.equal(result, false);
  } finally {
    cleanup();
  }
});

test("isSelfHostingViaSymlink: false when the orchestrator file is a regular file (copy-pasted)", async () => {
  const toplevel = makeTempDir();
  try {
    mkdirSync(join(toplevel, ".opencode", "agents"), { recursive: true });
    mkdirSync(join(toplevel, "agents"), { recursive: true });
    writeFileSync(
      join(toplevel, ".opencode", "agents", "dsf-orchestrator.md"),
      "# DSF Orchestrator\n",
      "utf8",
    );
    const result = await isSelfHostingViaSymlink(toplevel);
    assert.equal(result, false);
  } finally {
    cleanup();
  }
});

test("isSelfHostingViaSymlink: false when symlink resolves outside the toplevel", async () => {
  const toplevel = makeTempDir();
  const outside = makeTempDir();
  try {
    mkdirSync(join(toplevel, ".opencode", "agents"), { recursive: true });
    writeFileSync(join(outside, "orchestrator.md"), "# DSF Orchestrator\n", "utf8");
    symlinkSync(
      join(outside, "orchestrator.md"),
      join(toplevel, ".opencode", "agents", "dsf-orchestrator.md"),
    );
    const result = await isSelfHostingViaSymlink(toplevel);
    assert.equal(result, false);
  } finally {
    cleanup();
  }
});

test("isSelfHostingViaSymlink: true when .opencode/agents/dsf-orchestrator.md is a symlink resolving to <toplevel>/agents/dsf-orchestrator.md", async () => {
  const toplevel = makeTempDir();
  try {
    mkdirSync(join(toplevel, ".opencode", "agents"), { recursive: true });
    mkdirSync(join(toplevel, "agents"), { recursive: true });
    writeFileSync(
      join(toplevel, "agents", "dsf-orchestrator.md"),
      "# DSF Orchestrator\n",
      "utf8",
    );
    symlinkSync(
      join("..", "..", "agents", "dsf-orchestrator.md"),
      join(toplevel, ".opencode", "agents", "dsf-orchestrator.md"),
    );
    const result = await isSelfHostingViaSymlink(toplevel);
    assert.equal(result, true);
  } finally {
    cleanup();
  }
});

test("expectedOrchestratorFilePath: returns <toplevel>/agents/dsf-orchestrator.md", () => {
  const toplevel = makeTempDir();
  try {
    const expected = expectedOrchestratorFilePath(toplevel);
    assert.equal(expected, join(toplevel, "agents", "dsf-orchestrator.md"));
  } finally {
    cleanup();
  }
});