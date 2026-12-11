// Typed contract for the l3sf-research sub-skill (ADR-0017).
// Mirrors tests/skills/l3sf-refine/schemas.test.ts; covers
// ResearchInputSchema, ResearchArtifactSchema, the per-array caps,
// and the RoleTooling / roleToolNames exports.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ExternalDependencySchema,
  CodebaseAnchorSchema,
  RecommendationSchema,
  AdrComplianceSchema,
  ResearchArtifactSchema,
  ResearchInputSchema,
  RoleTooling,
  researchSkill,
} from "../../../skills/l3sf-research/schemas.ts";
import { roleToolNames } from "../../../skills/l3sf-research/tools-bind.ts";
import { TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

test("research contract: ResearchInputSchema accepts the four required fields", () => {
  const result = ResearchInputSchema.safeParse({
    ticket_id: "ticket-01",
    feature: "auth-redesign",
    sections: [
      "problem_statement",
      "proposed_solution",
      "out_of_scope",
      "user_stories",
    ],
  });
  assert.equal(result.success, true);
});

test("research contract: ResearchInputSchema rejects empty sections", () => {
  const result = ResearchInputSchema.safeParse({
    ticket_id: "ticket-01",
    feature: "auth-redesign",
    sections: [],
  });
  assert.equal(result.success, false);
});

test("research contract: ResearchInputSchema accepts the optional web_search_enabled flag", () => {
  const result = ResearchInputSchema.safeParse({
    ticket_id: "ticket-01",
    feature: "auth-redesign",
    sections: ["problem_statement"],
    web_search_enabled: true,
    research_max_results: 5,
  });
  assert.equal(result.success, true);
});

test("research contract: ExternalDependencySchema allows null context7_id and surface", () => {
  const result = ExternalDependencySchema.safeParse({
    name: "acme-lib",
    context7_id: null,
    version: null,
    why: "auth provider",
    surface: null,
    source_url: null,
  });
  assert.equal(result.success, true);
});

test("research contract: CodebaseAnchorSchema requires path and role", () => {
  const result = CodebaseAnchorSchema.safeParse({
    path: "src/auth/login.tsx",
    role: "Hosts the new OAuth button",
    lines: null,
  });
  assert.equal(result.success, true);
});

test("research contract: RecommendationSchema requires source_url to be a URL when present", () => {
  const ok = RecommendationSchema.safeParse({
    topic: "Breaking change in v3",
    advice: "Method Y is deprecated since v3.2; use Z instead.",
    rationale: "Confirmed via web search of the official changelog.",
    source_url: "https://example.com/changelog",
  });
  assert.equal(ok.success, true);

  const bad = RecommendationSchema.safeParse({
    topic: "Breaking change in v3",
    advice: "Method Y is deprecated since v3.2; use Z instead.",
    rationale: "Confirmed via web search of the official changelog.",
    source_url: "not-a-url",
  });
  assert.equal(bad.success, false);
});

test("research contract: AdrComplianceSchema accepts all three statuses", () => {
  for (const status of ["compliant", "violation", "ambiguous"] as const) {
    const result = AdrComplianceSchema.safeParse({
      adr_id: "ADR-0017",
      status,
      detail: "test",
    });
    assert.equal(result.success, true);
  }
});

test("research contract: ResearchArtifactSchema accepts the four arrays", () => {
  const result = ResearchArtifactSchema.safeParse({
    ticket_id: "ticket-01",
    feature: "auth-redesign",
    external_dependencies: [
      {
        name: "acme-lib",
        context7_id: "acme",
        version: "1.2.0",
        why: "auth provider",
        surface: "OAuthClient",
    source_url: null,
      },
    ],
    codebase_anchors: [
      {
        path: "src/auth/login.tsx",
        role: "Hosts the new OAuth button",
        lines: null,
      },
    ],
    recommendations: [],
    adr_compliance: [
      { adr_id: "ADR-0017", status: "compliant", detail: "research ran" },
    ],
  });
  assert.equal(result.success, true);
});

test("research contract: each array is capped at 5 entries", () => {
  const fiveDeps = Array.from({ length: 5 }, (_, i) => ({
    name: `lib-${i}`,
    context7_id: `lib-${i}`,
    version: "1.0.0",
    why: "test",
    surface: null,
    source_url: null,
  }));
  const sixDeps = Array.from({ length: 6 }, (_, i) => ({
    name: `lib-${i}`,
    context7_id: `lib-${i}`,
    version: "1.0.0",
    why: "test",
    surface: null,
    source_url: null,
  }));

  const fiveOk = ResearchArtifactSchema.safeParse({
    ticket_id: "ticket-01",
    feature: "auth-redesign",
    external_dependencies: fiveDeps,
    codebase_anchors: [],
    recommendations: [],
    adr_compliance: [],
  });
  assert.equal(fiveOk.success, true);

  const sixFail = ResearchArtifactSchema.safeParse({
    ticket_id: "ticket-01",
    feature: "auth-redesign",
    external_dependencies: sixDeps,
    codebase_anchors: [],
    recommendations: [],
    adr_compliance: [],
  });
  assert.equal(sixFail.success, false);
});

test("research contract: RoleTooling lists only canonical tool names", () => {
  assert.deepEqual(RoleTooling.tools, [
    "read_file",
    "search_files",
    "search_content",
    "context7_query",
    "web_search",
    "write_todo",
  ]);
  assert.ok(RoleTooling.tools.every((name) => TOOL_NAMES.includes(name)));
});

test("research contract: roleToolNames mirrors RoleTooling.tools", () => {
  assert.deepEqual(roleToolNames, RoleTooling.tools);
});

test("research contract: researchSkill is registered under the 'l3sf-research' name", () => {
  assert.equal(researchSkill.name, "l3sf-research");
});