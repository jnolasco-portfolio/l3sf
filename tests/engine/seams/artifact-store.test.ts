// Ticket 01 seam tests: `ArtifactStore`. The store is typed by the
// `ArtifactType` union already defined in `lib/engine/envelope_impl/schemas.ts`
// (spec ID #16); the concrete store lands with the per-role subgraphs. These
// tests pin the type schema, the config schema, and the interface shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import { ARTIFACT_TYPES } from "../../../lib/engine/envelope_impl/schemas.ts";
import {
  ArtifactStoreConfigSchema,
  ArtifactTypeSchema,
  type ArtifactRecord,
  type ArtifactStore,
} from "../../../lib/engine/seams/artifact-store.ts";

test("artifact-store seam: ArtifactTypeSchema accepts every exported ArtifactType", () => {
  for (const t of ARTIFACT_TYPES) {
    assert.equal(ArtifactTypeSchema.parse(t), t, `expected ${t} to parse`);
  }
  assert.throws(() => ArtifactTypeSchema.parse("bogus"), z.ZodError);
});

test("artifact-store seam: config schema defaults overwrite to false and requires root", () => {
  const parsed = ArtifactStoreConfigSchema.parse({ root: "/tmp/artifacts" });
  assert.equal(parsed.root, "/tmp/artifacts");
  assert.equal(parsed.overwrite, false);
  const overwrite = ArtifactStoreConfigSchema.parse({ root: "/tmp/artifacts", overwrite: true });
  assert.equal(overwrite.overwrite, true);
  assert.throws(() => ArtifactStoreConfigSchema.parse({}), z.ZodError);
});

test("artifact-store seam: a store implementation compiles and round-trips a record", async () => {
  const store: ArtifactStore = {
    async put(input) {
      const record: ArtifactRecord = {
        id: input.id ?? "art-1",
        type: input.type,
        bytes: input.bytes,
        created_at: input.created_at ?? "2025-01-01T00:00:00Z",
        sha256: "deadbeef",
      };
      return record;
    },
    async get(id) {
      if (id !== "art-1") throw new Error(`missing artifact ${id}`);
      return {
        id,
        type: "diff",
        bytes: new Uint8Array([1, 2, 3]),
        created_at: "2025-01-01T00:00:00Z",
        sha256: "deadbeef",
      };
    },
    async list(type) {
      return [{ id: "art-1", type: type ?? "diff", bytes: new Uint8Array([1]), created_at: "", sha256: "" }];
    },
  };
  const record = await store.put({
    type: "diff",
    bytes: new TextEncoder().encode("--- a/x\n+++ b/x\n"),
  });
  assert.equal(record.type, "diff");
  const fetched = await store.get(record.id);
  assert.equal(fetched.sha256, "deadbeef");
  const all = await store.list();
  assert.equal(all.length, 1);
});