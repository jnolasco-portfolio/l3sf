import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  expectedRetiredOrchestratorFilePath,
  isSelfHostingViaRetiredAgent,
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

test("isSelfHostingViaRetiredAgent: false when agents/.retired/dsf-orchestrator.md does not exist", async () => {
  const toplevel = makeTempDir();
  try {
    const result = await isSelfHostingViaRetiredAgent(toplevel);
    assert.equal(result, false);
  } finally {
    cleanup();
  }
});

test("isSelfHostingViaRetiredAgent: false when the orchestrator prompt is a live file (not retired)", async () => {
  const toplevel = makeTempDir();
  try {
    mkdirSync(join(toplevel, "agents"), { recursive: true });
    writeFileSync(
      join(toplevel, "agents", "dsf-orchestrator.md"),
      "# DSF Orchestrator\n",
      "utf8",
    );
    const result = await isSelfHostingViaRetiredAgent(toplevel);
    assert.equal(result, false);
  } finally {
    cleanup();
  }
});

test("isSelfHostingViaRetiredAgent: false when the retired path is a directory", async () => {
  const toplevel = makeTempDir();
  try {
    mkdirSync(join(toplevel, "agents", ".retired", "dsf-orchestrator.md"), {
      recursive: true,
    });
    const result = await isSelfHostingViaRetiredAgent(toplevel);
    assert.equal(result, false);
  } finally {
    cleanup();
  }
});

test("isSelfHostingViaRetiredAgent: true when agents/.retired/dsf-orchestrator.md is a regular file", async () => {
  const toplevel = makeTempDir();
  try {
    mkdirSync(join(toplevel, "agents", ".retired"), { recursive: true });
    writeFileSync(
      join(toplevel, "agents", ".retired", "dsf-orchestrator.md"),
      "# DSF Orchestrator\n",
      "utf8",
    );
    const result = await isSelfHostingViaRetiredAgent(toplevel);
    assert.equal(result, true);
  } finally {
    cleanup();
  }
});

test("expectedRetiredOrchestratorFilePath: returns <toplevel>/agents/.retired/dsf-orchestrator.md", () => {
  const toplevel = makeTempDir();
  try {
    const expected = expectedRetiredOrchestratorFilePath(toplevel);
    assert.equal(expected, join(toplevel, "agents", ".retired", "dsf-orchestrator.md"));
  } finally {
    cleanup();
  }
});