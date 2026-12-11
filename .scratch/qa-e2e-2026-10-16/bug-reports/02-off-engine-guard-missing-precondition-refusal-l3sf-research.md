# Bug: off-engine-guard test expects 'Precondition refusal:' in l3sf-research.md Hard rules

**Found during:** qa-e2e-l3sf (Phase E)
**Component:** `lib/engine/langgraph/prompts/l3sf-research.md`
**Severity:** medium
**Environment:** off-engine test suite

## Symptom
`tests/skills/off-engine-guard.test.ts:149-155, 238, 250` expect `/Precondition refusal/` in l3sf-research.md. The prompt's Hard rules do not contain the literal. Also the test requires `/Precondition tool absent/` in `## Preconditions` (line 159) — currently present.

## Root cause
Commit `bdb8f2c` ("refactor(l3sf-research): renumber procedure and dedupe sections") removed the `Precondition refusal:` sentence from the Preconditions section while the test still pins it in Hard rules context. The test asserts both: it wants `/Precondition refusal:/` in the body (line 152) and the "Precondition tool absent" phrasing in Preconditions (line 159).

But looking at how the test is structured: line 152 checks for "Precondition refusal:" in RESEARCH; line 159 checks for "Precondition tool absent" in RESEARCH's Preconditions section. The current prompt has "Precondition tool absent" in Preconditions (good), but missing "Precondition refusal:" as a standalone bullet/phrase in the position the test expects.

Also line 250 requires "Precondition refusal" in all three chain skills. So the test wants the literal present.

## Impact
- Fails `l3sf-research hard rules: precondition refusal documented`
- Fails ADR-0028 regression pin for l3sf-research

## Fix
Add back `Precondition refusal:` phrasing in l3sf-research.md. The test expects it in the body; to satisfy the Hard-rules test (line 152), add a Hard-rules bullet `- **Precondition refusal:** ...` similar to l3sf-to-spec. The Preconditions already have "Precondition tool absent" — that's fine, both can coexist.

Suggested Hard-rules bullet:
```
- **Precondition refusal:** When `context7_query` is absent (or `web_search` is absent while `web_search_enabled` is true), refuse before step 3 with a single sentence naming the missing tool(s) and pointing at `l3sf run --prompt <text>` / `l3sf tui`. Do not hand-research or emit a stub envelope to keep the chain moving. See `docs/agents/off-engine-skill-contract.md`.
```

## Acceptance criteria
- Tests at 149-155 and 238/250 pass.
- Both "Precondition refusal:" and "Precondition tool absent" remain documented.

## Links
- Failing: `tests/skills/off-engine-guard.test.ts:149, 250`
- Commit: bdb8f2c
- Source: `lib/engine/langgraph/prompts/l3sf-research.md`
