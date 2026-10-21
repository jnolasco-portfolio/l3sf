import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import {
  formatHelp,
  getVerb,
  listVerbs,
  parseArgv,
  route,
} from "../../lib/engine/router.ts";

class CaptureStream extends Writable {
  chunks: string[] = [];
  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    callback();
  }
  text(): string {
    return this.chunks.join("");
  }
}

function captureStreams(): { stdout: CaptureStream; stderr: CaptureStream } {
  return { stdout: new CaptureStream(), stderr: new CaptureStream() };
}

test("parseArgv: positional args preserve order", () => {
  const result = parseArgv(["status", "--feature=foo", "01"]);
  assert.deepEqual(result.positional, ["status", "01"]);
  assert.equal(result.flags["feature"], "foo");
  assert.equal(result.help, false);
});

test("parseArgv: bare flags become boolean true", () => {
  const result = parseArgv(["pending", "--approvals"]);
  assert.deepEqual(result.positional, ["pending"]);
  assert.equal(result.flags["approvals"], true);
});

test("parseArgv: --help and -h set help", () => {
  assert.equal(parseArgv(["--help"]).help, true);
  assert.equal(parseArgv(["-h"]).help, true);
  assert.equal(parseArgv(["foo"]).help, false);
});

test("listVerbs: returns every registered verb", () => {
  const names = listVerbs().map((v) => v.name);
  assert.deepEqual(names.sort(), [
    "answer-gate",
    "audit",
    "boot-check",
    "dispatch",
    "drive",
    "intake",
    "pending",
    "policy",
    "resume",
    "route",
    "run",
    "setup",
    "status",
    "tick",
    "ticket",
    "tickets",
    "tui",
  ]);
});




test("getVerb: returns a registration for known verbs", () => {
  assert.equal(getVerb("status")?.name, "status");
  assert.equal(getVerb("audit")?.name, "audit");
  assert.equal(getVerb("does-not-exist"), null);
});

test("formatHelp: lists every registered verb with its description", () => {
  const help = formatHelp();
  for (const verb of listVerbs()) {
    assert.match(help, new RegExp(verb.name), `help mentions ${verb.name}`);
  }
});

test("route: --help exits 0 and prints the help text to stdout", async () => {
  const { stdout, stderr } = captureStreams();
  const code = await route(["--help"], { stdout, stderr });
  assert.equal(code, 0);
  assert.match(stdout.text(), /Verbs:/);
  assert.equal(stderr.text(), "");
});

test("route: unknown verb exits 2 and writes a structured refusal to stderr", async () => {
  const { stdout, stderr } = captureStreams();
  const code = await route(["does-not-exist"], { stdout, stderr });
  assert.equal(code, 2);
  const parsed = JSON.parse(stderr.text().trim().split("\n")[0] ?? "{}");
  assert.equal(parsed.kind, "refused");
  assert.equal(parsed.refusalCode, "VERB_NOT_FOUND");
  assert.match(parsed.message, /does-not-exist/);
});

test("route: empty argv exits 1 with structured refusal on stderr (no help dump)", async () => {
  const { stdout, stderr } = captureStreams();
  const code = await route([], { stdout, stderr });
  assert.equal(code, 1);
  const parsed = JSON.parse(stderr.text().trim());
  assert.equal(parsed.refusalCode, "VERB_NOT_FOUND");
  assert.match(parsed.message, /status, pending/);
  assert.equal(stdout.text(), "");
});

test("route: known verb dispatches to its handle function", async () => {
  const { stdout, stderr } = captureStreams();
  const code = await route(["status", "--cwd=/nonexistent"], {
    stdout,
    stderr,
  });
  assert.equal(code, 0);
});
