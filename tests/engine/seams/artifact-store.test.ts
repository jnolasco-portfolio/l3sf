// Ticket 01 seam tests: `ArtifactStore`. The store is typed by the
// `ArtifactType` union already defined in `lib/engine/envelope_impl/schemas.ts`
// (spec ID #16). These tests pin the type schema, the config schema, the
// interface shape (via the hand-written fake), and the concrete
// `LocalArtifactStore` the dispatch primitive roots at `<L3SF_HOME>/.artifacts/`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { ARTIFACT_TYPES } from "../../../lib/engine/envelope_impl/schemas.ts";
import {
  ArtifactStoreConfigSchema,
  ArtifactTypeSchema,
  type ArtifactRecord,
  type ArtifactStore,
} from "../../../lib/engine/seams/artifact-store.ts";
import {
  ArtifactNotFoundError,
  LocalArtifactStore,
} from "../../../lib/engine/seams/artifact-store/local.ts";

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
    async list(filter) {
      return [{ id: "art-1", type: filter?.type ?? "diff", bytes: new Uint8Array([1]), created_at: "", sha256: "" }];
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

test("artifact-store: LocalArtifactStore put/get/list round-trips bytes, digest, and ticketId", async () => {
  const root = mkdtempSync(join(tmpdir(), "l3sf-artifacts-"));
  try {
    const store = new LocalArtifactStore({ root });
    const bytes = new TextEncoder().encode("--- a/x\n+++ b/x\n");
    const record = await store.put({ type: "diff", bytes, ticketId: "01-fix" });
    assert.equal(record.type, "diff");
    assert.equal(record.ticketId, "01-fix");
    assert.equal(
      record.sha256,
      createHash("sha256").update(bytes).digest("hex"),
      "sha256 is the digest of the stored bytes",
    );
    assert.match(record.sha256, /^[0-9a-f]{64}$/);

    const fetched = await store.get(record.id);
    assert.deepEqual(Array.from(fetched.bytes), Array.from(bytes));
    assert.equal(fetched.ticketId, "01-fix");

    const all = await store.list();
    assert.equal(all.length, 1);
    const byTicket = await store.list({ ticketId: "01-fix" });
    assert.equal(byTicket.length, 1);
    const byOtherTicket = await store.list({ ticketId: "02-other" });
    assert.equal(byOtherTicket.length, 0);
    const byType = await store.list({ type: "test-report" });
    assert.equal(byType.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("artifact-store: LocalArtifactStore put is idempotent by default (overwrite: false)", async () => {
  const root = mkdtempSync(join(tmpdir(), "l3sf-artifacts-"));
  try {
    const store = new LocalArtifactStore({ root });
    const first = await store.put({
      type: "test-report",
      bytes: new TextEncoder().encode("first"),
      id: "same-id",
      ticketId: "01-fix",
    });
    const second = await store.put({
      type: "test-report",
      bytes: new TextEncoder().encode("second"),
      id: "same-id",
    });
    assert.equal(second.sha256, first.sha256, "second put must not clobber bytes");
    assert.equal(second.ticketId, "01-fix", "idempotent put keeps the original record");

    const overwriting = new LocalArtifactStore({ root, overwrite: true });
    const third = await overwriting.put({
      type: "test-report",
      bytes: new TextEncoder().encode("third"),
      id: "same-id",
    });
    assert.notEqual(third.sha256, first.sha256, "overwrite: true replaces bytes");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("artifact-store: LocalArtifactStore.get throws ArtifactNotFoundError for a missing id", async () => {
  const root = mkdtempSync(join(tmpdir(), "l3sf-artifacts-"));
  try {
    const store = new LocalArtifactStore(root);
    await assert.rejects(
      () => store.get("nope"),
      (err: unknown) => err instanceof ArtifactNotFoundError && err.artifactId === "nope",
    );
    // Listing before any put (or before the root exists) is an empty list, not a throw.
    assert.deepEqual(await store.list(), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});