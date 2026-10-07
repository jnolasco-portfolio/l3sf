import { test } from "node:test";
import assert from "node:assert/strict";

import {
  canAutoFire,
  type AutoFireContext,
} from "../lib/policy-guard.ts";
import {
  isCleanSelfAssessment,
  type RefineSelfAssessment,
} from "../lib/refine-analysis.ts";
import type { TicketPolicy } from "../lib/ticket-frontmatter.ts";

// State-machine conditional gates (ADR-0025, ticket 03). The orchestrator
// calls `canAutoFire` when evaluating T08 and T26. The function returns
// true when the ticket's Policy: and the gate's other conditions are met
// (clean self-assessment for T08, verify-passed for T26). Tickets without
// a Policy: never auto-fire; tickets with malformed context refuse to
// auto-fire (the function returns false, the orchestrator surfaces the
// refusal, and the human gate stays in place).

const cleanSelfAssessment: RefineSelfAssessment = {
  scope: "in_scope",
  ac_coverage: "complete",
  adr_refs: ["ADR-0025"],
  glossary_terms: ["TicketState"],
  risks: [],
  risk_count: 0,
};

const dirtySelfAssessment: RefineSelfAssessment = {
  ...cleanSelfAssessment,
  scope: "out_of_scope",
};

test("canAutoFire: returns false for transitions other than T08/T26", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: true, auto_approve_spec: true },
    selfAssessment: cleanSelfAssessment,
    verifyPassed: true,
  };
  assert.equal(canAutoFire("T11", ctx), false);
  assert.equal(canAutoFire("T13", ctx), false);
  assert.equal(canAutoFire("T18", ctx), false);
});

test("canAutoFire: T08 auto-fires when policy on and self-assessment clean", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: false, auto_approve_spec: true },
    selfAssessment: cleanSelfAssessment,
    verifyPassed: false,
  };
  assert.equal(canAutoFire("T08", ctx), true);
});

test("canAutoFire: T08 does NOT auto-fire when policy flag is off", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: false, auto_approve_spec: false },
    selfAssessment: cleanSelfAssessment,
    verifyPassed: false,
  };
  assert.equal(canAutoFire("T08", ctx), false);
});

test("canAutoFire: T08 does NOT auto-fire when self-assessment is dirty", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: false, auto_approve_spec: true },
    selfAssessment: dirtySelfAssessment,
    verifyPassed: false,
  };
  assert.equal(canAutoFire("T08", ctx), false);
});

test("canAutoFire: T08 does NOT auto-fire when self-assessment is missing", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: false, auto_approve_spec: true },
    selfAssessment: null,
    verifyPassed: false,
  };
  assert.equal(canAutoFire("T08", ctx), false);
});

test("canAutoFire: T26 auto-fires when policy on and verify passed", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: true, auto_approve_spec: false },
    selfAssessment: null,
    verifyPassed: true,
  };
  assert.equal(canAutoFire("T26", ctx), true);
});

test("canAutoFire: T26 does NOT auto-fire when policy flag is off", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: false, auto_approve_spec: false },
    selfAssessment: null,
    verifyPassed: true,
  };
  assert.equal(canAutoFire("T26", ctx), false);
});

test("canAutoFire: T26 does NOT auto-fire when verify did not pass", () => {
  const ctx: AutoFireContext = {
    policy: { auto_merge: true, auto_approve_spec: false },
    selfAssessment: null,
    verifyPassed: false,
  };
  assert.equal(canAutoFire("T26", ctx), false);
});

test("canAutoFire: respects an explicit self-assessment clean threshold", () => {
  // risk_count=2 is below the default threshold of 3 (clean), and the
  // override pushes the line up or down to verify the call-site propagates
  // the option.
  const moderateRisk: RefineSelfAssessment = {
    ...cleanSelfAssessment,
    risks: ["a", "b"],
    risk_count: 2,
  };
  const ctx: AutoFireContext = {
    policy: { auto_merge: false, auto_approve_spec: true },
    selfAssessment: moderateRisk,
    verifyPassed: false,
  };
  assert.equal(canAutoFire("T08", ctx), true); // default threshold = 3, 2 < 3
  assert.equal(canAutoFire("T08", ctx, { maxRiskCount: 1 }), false);
  assert.equal(canAutoFire("T08", ctx, { maxRiskCount: 2 }), false); // 2 < 2 is false
  assert.equal(canAutoFire("T08", ctx, { maxRiskCount: 3 }), true);
});

test("canAutoFire: never auto-fires when policy is null (legacy ticket)", () => {
  const ctx: AutoFireContext = {
    policy: null,
    selfAssessment: cleanSelfAssessment,
    verifyPassed: true,
  };
  assert.equal(canAutoFire("T08", ctx), false);
  assert.equal(canAutoFire("T26", ctx), false);
});
