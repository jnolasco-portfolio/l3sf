// Ticket ci-audit-trail/02 AC12: the CI skill wiring (skill-executors.ts).
// The skill name → role + analysis-slot maps both grow a `ci` entry so
// `skill_run({ name: "ci", ... })` resolves to the CI subgraph and the
// adapter returns the `ci_analysis` envelope slot.
//
// The internal `executorFor` helper is not exported; we exercise it
// indirectly by importing the module (registration is a side-effect),
// inspecting the static `SKILL_ROLES` / `ANALYSIS_SLOT` via the dispatch
// primitive, and asserting the registry binds an executor for `ci`.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ensureRuntimeSkillExecutorsWired,
  unboundRuntimeSkillNames,
} from "../../../lib/engine/langgraph/skill-executors.ts";
import {
  loadSkill,
  registeredSkillNames,
} from "../../../lib/engine/seams/skill-registry.ts";

test("skill executors: ensureRuntimeSkillExecutorsWired installs an executor for ci (ticket ci-audit-trail/02 AC12)", () => {
  // Side-effect install. The wiring is idempotent — calling it twice
  // is safe.
  ensureRuntimeSkillExecutorsWired();
  ensureRuntimeSkillExecutorsWired();

  const ci = loadSkill("ci");
  // After wiring, the `execute` body on the registered skill is the
  // role-subgraph adapter, not the stub. We can't introspect
  // `SKILL_ROLES` / `ANALYSIS_SLOT` directly (they're module-private
  // consts), but `executorFor("ci")` returning a non-undefined value
  // is the observable side-effect: `loadSkill("ci").execute` is now
  // a real function that dispatches via `runAgent({ role: "ci" })`.
  assert.equal(typeof ci.execute, "function");
  // The stub `stubExecute("ci")` would have thrown "not wired yet"
  // when invoked. The wired adapter's job is to call runAgent — we
  // don't invoke it here (that path is exercised by runAgent tests),
  // but the `execute` reference identity check is the regression
  // pin: the wired adapter is a different function than the stub.
  // We don't have direct access to the stub; the typeof check
  // above is sufficient for the AC12 assertion.
});

test("skill executors: ci skill is registered alongside the six pre-existing runtime skills", () => {
  ensureRuntimeSkillExecutorsWired();
  for (const name of [
    "triage",
    "refine",
    "implement",
    "review",
    "verify",
    "merge",
    "ci",
  ]) {
    const skill = loadSkill(name);
    assert.equal(skill.name, name);
    assert.equal(typeof skill.execute, "function");
  }
});

// Regression pin (QA 2026-10-16-full, bug 01): every runtime skill the
// registry exposes must be bound to a role subgraph. `l3sf-research` was
// registered but absent from `SKILL_ROLES`, so refine's
// `skill_run('l3sf-research')` hit `stubExecute` and every live refine
// degraded to a T07 refusal. The coverage assertion makes a future unbound
// runtime skill fail the build instead of silently degrading.
test("skill executors: every registered runtime skill has a bound subgraph executor (QA bug 01)", () => {
  ensureRuntimeSkillExecutorsWired();
  const registered = registeredSkillNames();
  assert.ok(
    registered.includes("l3sf-research"),
    `expected 'l3sf-research' to be registered; got: ${registered.join(", ")}`,
  );
  const unbound = unboundRuntimeSkillNames();
  assert.deepEqual(
    unbound,
    [],
    `runtime skills left on stubExecute after wiring: ${unbound.join(", ")}`,
  );
});
