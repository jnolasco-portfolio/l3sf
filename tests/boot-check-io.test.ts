import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readIssueTrackerMdContent } from "../lib/boot-check-io.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-boot-io-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("readIssueTrackerMdContent: returns null when docs/agents/issue-tracker.md does not exist", async () => {
  const toplevel = makeTempDir();
  try {
    const result = await readIssueTrackerMdContent(toplevel);
    assert.equal(result, null);
  } finally {
    cleanup();
  }
});

test("readIssueTrackerMdContent: returns file content when docs/agents/issue-tracker.md exists", async () => {
  const toplevel = makeTempDir();
  try {
    mkdirSync(join(toplevel, "docs", "agents"), { recursive: true });
    writeFileSync(
      join(toplevel, "docs", "agents", "issue-tracker.md"),
      "# Issue tracker: Local Markdown\n\n",
      "utf8",
    );
    const result = await readIssueTrackerMdContent(toplevel);
    assert.equal(result, "# Issue tracker: Local Markdown\n\n");
  } finally {
    cleanup();
  }
});
