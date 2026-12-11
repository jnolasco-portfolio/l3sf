import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-ticket-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeTicket(
  cwd: string,
  feature: string,
  nn: string,
  slug: string,
  content: string,
): void {
  const dir = join(cwd, ".scratch", feature, "issues");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${nn}-${slug}.md`), content);
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runL3sf(...args: string[]): CliResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

test("ticket: prints the full ticket file content for a single <NN>", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "alpha",
      "01",
      "first",
      "Status: needs-triage\n\n# 01: first\n\nBody text.\n\n## Audit\n",
    );

    const result = runL3sf("ticket", "01", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Status: needs-triage/);
    assert.match(result.stdout, /Body text\./);
    assert.match(result.stdout, /## Audit/);
  } finally {
    cleanup();
  }
});

test("ticket: --feature=<slug> scopes the lookup", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "alpha",
      "01",
      "first",
      "Status: needs-triage\n\n# alpha 01\n",
    );
    writeTicket(
      dir,
      "beta",
      "01",
      "first",
      "Status: needs-triage\n\n# beta 01\n",
    );

    const result = runL3sf("ticket", "01", "--feature=beta", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /# beta 01/);
    assert.doesNotMatch(result.stdout, /# alpha 01/);
  } finally {
    cleanup();
  }
});

test("ticket: missing NN exits 1 with refusal TICKET_NOT_SPECIFIED", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf("ticket", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_SPECIFIED");
  } finally {
    cleanup();
  }
});

test("ticket: missing ticket exits 1 with refusal TICKET_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "alpha",
      "01",
      "first",
      "Status: needs-triage\n\n# 01: first\n",
    );

    const result = runL3sf("ticket", "99", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_FOUND");
  } finally {
    cleanup();
  }
});

test("ticket: ambiguous NN (same number in two features without --feature) is refused with AMBIGUOUS_TICKET", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "alpha",
      "01",
      "first",
      "Status: needs-triage\n\n# alpha 01\n",
    );
    writeTicket(
      dir,
      "beta",
      "01",
      "first",
      "Status: needs-triage\n\n# beta 01\n",
    );

    const result = runL3sf("ticket", "01", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "AMBIGUOUS_TICKET");
    assert.match(parsed.message, /alpha, beta/);
  } finally {
    cleanup();
  }
});

// QA r3 F1: `l3sf ticket` previously ignored `--json` / `--format=json`
// while every other read verb honored it. Both flags now emit the parsed
// ticket as JSON so consumers can join on `status`, `auditEvents`, and
// `body` without re-parsing the markdown.
test("ticket: --format=json emits the parsed ticket as JSON", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "alpha",
      "01",
      "first",
      "Status: needs-triage\n\n# 01: first\n\nBody text.\n\n## Audit\n",
    );
    const result = runL3sf(
      "ticket", "01", "--format=json", `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      body: string;
      auditEvents: unknown[];
    };
    assert.equal(parsed.status, "needs-triage");
    assert.match(parsed.body, /Body text\./);
    assert.ok(Array.isArray(parsed.auditEvents));
  } finally {
    cleanup();
  }
});

test("ticket: --json=true emits the parsed ticket as JSON", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "alpha",
      "01",
      "first",
      "Status: needs-triage\n\n# 01: first\n\nBody text.\n",
    );
    const result = runL3sf(
      "ticket", "01", "--json=true", `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const parsed = JSON.parse(result.stdout) as { status: string };
    assert.equal(parsed.status, "needs-triage");
  } finally {
    cleanup();
  }
});
