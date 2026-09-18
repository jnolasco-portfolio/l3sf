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
