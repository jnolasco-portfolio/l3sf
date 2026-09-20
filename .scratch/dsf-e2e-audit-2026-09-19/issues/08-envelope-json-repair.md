# 08: Best-effort JSON repair inside <agent_result> before failing with ENVELOPE_MALFORMED_JSON

The Triage worker intermittently wraps its envelope in a markdown code fence or prose inside the `<agent_result>` tags, producing content that `JSON.parse` rejects and `tryXmlToJson` cannot convert. `extractEnvelope` then returns `ENVELOPE_MALFORMED_JSON` and intake dies. Same-prompt re-runs confirm the model emits valid JSON most of the time, so a repair pass should recover the common noise patterns.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B, intake 03). Bug report: `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/08-envelope-json-repair.md`.

**What to build:**

1. In `lib/engine/envelope.ts`, when direct `JSON.parse(raw)` fails in the `<agent_result>` branch (~line 773-788), attempt a `tryRepairJson(raw)` before falling back to `tryXmlToJson`:
   - Strip a surrounding markdown fence (```` ```json ```` / ```` ``` ```` / ```` ```JSON ````).
   - Isolate the outermost `{ ... }` span (first `{` to last `}`) and re-parse.
   - Remove trailing commas before `}` / `]` and re-parse.
   - Return the first parse that succeeds.
2. Only return `ENVELOPE_MALFORMED_JSON` when direct parse, repair, and XML conversion all fail.
3. Add regression tests in `tests/engine/envelope.test.ts`:
   - envelope wrapped in a ` ```json ... ``` ` fence inside the tags,
   - valid object plus noise/prose before it inside the tags,
   - trailing comma before the closing brace.
4. Valid envelopes must be unchanged.

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] `tryRepairJson` handles fence-wrapped, prose-prefixed, and trailing-comma raws.
- [ ] Repair is attempted before `tryXmlToJson`, `ENVELOPE_MALFORMED_JSON` only when all fail.
- [ ] Regression tests added.
- [ ] Valid envelopes pass unchanged.
- [ ] Bug report referenced from PR description.