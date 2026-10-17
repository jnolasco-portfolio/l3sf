// Ticket 01 seam tests: `Repository`. Current scope declares the minimal surface
// (`createBranch`, `merge`); `push`/`fetch`/`clone` are deferred. The config
// schema is the only concrete piece today, so these tests pin it plus the
// interface/result shapes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import {
  RepositoryConfigSchema,
  type CreateBranchResult,
  type MergeResult,
  type Repository,
} from "../../../lib/engine/seams/repository.ts";

test("repository seam: RepositoryConfigSchema defaults", () => {
  const parsed = RepositoryConfigSchema.parse({});
  assert.deepEqual(parsed, {});
});

test("repository seam: RepositoryConfigSchema validates baseBranch", () => {
  const parsed = RepositoryConfigSchema.parse({ baseBranch: "main" });
  assert.equal(parsed.baseBranch, "main");
});

test("repository seam: RepositoryConfigSchema rejects unknown keys (strict)", () => {
  assert.throws(() => RepositoryConfigSchema.parse({ remote: "origin" }), z.ZodError);
});

test("repository seam: a Repository implementation compiles and reports merge shape", async () => {
  const repo: Repository = {
    path: "/repo",
    async createBranch(name, baseBranch?) {
      return { name, baseSha: "a".repeat(40) } satisfies CreateBranchResult;
    },
    async branchExists(_branch): Promise<boolean> {
      return false;
    },
    async isAncestor(_sha, _ref): Promise<boolean> {
      return false;
    },
    async merge(branch): Promise<MergeResult> {
      return { merged: false, conflict: true, reason: `${branch} conflicts with main` };
    },
  };
  const created = await repo.createBranch("feat/x", "main");
  assert.equal(created.name, "feat/x");
  assert.match(created.baseSha, /^[0-9a-f]{40}$/);
  const merged = await repo.merge("feat/x");
  assert.equal(merged.merged, false);
  assert.equal(merged.conflict, true);
  assert.match(merged.reason ?? "", /conflicts/);
});