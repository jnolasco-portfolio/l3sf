# C5 review-drift probe (ADR-0017 Option B evidence)

**Setup (2026-10-17, /tmp/qa-todo-app, feature list-ux, ticket 04):**

Planted contradiction in the reviewed commit (`056759e`, implement for FR-2,
`list-ux` spec 4.0.0): `bin/todo.js` list branch calls
`chalk.accent(t.title)` inside a try-guarded force-color branch. Spec
`## External Dependencies` pins the resolved surface as
"API surface used: `dim`, `bold`, `level`. _(researched)_" — `accent` is a
symbol the resolved surface does not declare (and chalk v4 does not export).
The try-guard keeps `npm test` green (11/11), so CI passes and the plant is
invisible to a test-based check.

**Precondition notes:**

- The sweep needed `**Resolved Libraries:**` non-empty — initially unreachable
  (bug 03: refine dropped the structured `name@version (context7_id)` shape).
  After the b148f82 prompt fix the bullets render; on the live retry the
  `context7_id` slots carried the model's placeholder (`(chalk@^4)`,
  `(supports-color@^7)`) rather than `/org/lib` ids. The probe therefore runs
  with non-null but non-canonical id text; the pinned `surface` prose in the
  spec is the drift ground the review can cite.

**Structural findings (live):**

1. **Bug 07's stale-binding guard blocks post-implement hand-plants.** After
   the plant was amended into the implementation commit, review refused:
   "the ticket's last T11 binding [commit: 99a9d59…] is stale — the worker
   tree's current HEAD is 73e63c5". A planted diff cannot reach review without
   re-running implement, which immediately removes the contradiction. The
   pipeline's first contradiction line is implement's own spec compliance:
   when the plant rode the fix commit (`99a9d59 fix(list): remove
   non-compliant chalk.level guard and accent call`), **implement removed the
   non-compliant `chalk.accent` call itself**, citing the spec pin — before
   CI or review could see it.
2. **CI is also a live contradiction catcher (T14):** the first (unguarded)
   plant failed `npm test` (3 tests) and CI drove T14 live
   (`ready-for-ci → ready-to-implement`).

**Net:** review can only ever see implement-committed code — hand-planted
drift is structurally unreachable on the current tree. The measurement shifts
to: on the clean corridor, does review bind the spec's pinned surface at all?
Recorded below after the review dispatch on a clean re-implemented commit.
