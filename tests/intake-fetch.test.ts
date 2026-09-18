import { test } from "node:test";
import assert from "node:assert/strict";

import { fetchBody } from "../lib/intake-fetch.ts";

test("fetchBody for local kind reads the file from disk and returns its content", async () => {
  const readFile = async (p: string) => {
    assert.equal(p, ".scratch/foo/issues/01-foo.md");
    return "Body from disk";
  };
  const result = await fetchBody(
    { kind: "local", identity: ".scratch/foo/issues/01-foo.md" },
    {
      readFile,
      shellOut: async () => ({ stdout: "" }),
      questionTool: async () => "",
    },
  );
  assert.equal(result.body, "Body from disk");
  assert.equal(result.sourceIdentity, ".scratch/foo/issues/01-foo.md");
});

test("fetchBody for github shells out to gh issue view with --repo and parses body from JSON output", async () => {
  let captured: string | undefined;
  const result = await fetchBody(
    {
      kind: "github",
      identity: "owner/repo#42",
      root: "owner/repo",
    },
    {
      readFile: async () => "",
      shellOut: async (cmd) => {
        captured = cmd;
        return {
          stdout: JSON.stringify({
            title: "Add dark mode",
            body: "Body text from gh",
          }),
        };
      },
      questionTool: async () => "",
    },
  );
  assert.match(captured ?? "", /gh issue view/);
  assert.match(captured ?? "", /owner\/repo/);
  assert.match(captured ?? "", /42/);
  assert.equal(result.body, "Body text from gh");
  assert.equal(result.sourceIdentity, "owner/repo#42");
});
