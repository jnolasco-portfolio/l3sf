# The verify prompt named criterion ids the spec does not have

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/22` — the verify prompt now reads criterion ids from the spec directly instead of inventing its own.


**Source:** the corridor run of 2026-10-22, ticket 01 (static assets), verify dispatch

**Blocked by:** None

**What to build:** The verify prompt's anti-fabrication rule (landed as `corridor-2026-10-22/09`) must describe the spec the engine actually produces.

**Live evidence (2026-10-22):** the rule landed as

> "Your criteria are the ones in the spec's `## Testable Acceptance Criteria` section, named by their own ids (`AC-1`, `AC-2`, …)."

but the spec template's criteria are plain `- [ ] <text>` lines with **no ids**. The verify role handled it correctly on the run — it numbered them by position and recorded `AC-1..AC-8`, all passed — so this is not a behavioural defect. It is a prompt that describes a state the spec does not have, which is the same class as `corridor-2026-10-22/05`: prose asserting something about the codebase that is not true there.

**Acceptance criteria:**

1. The rule says every criterion in the spec's `## Testable Acceptance Criteria` section, and nothing else.
2. It names the id form the spec gives, and says that when the spec's criteria carry no ids they are numbered by position (`AC-1` first) and that order stays stable.
3. The "a requirement with no criterion is a gap in the SPEC, not a criterion for you to write" sentence is unchanged.
4. The prompt pin for `Never invent a criterion` still passes.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.
