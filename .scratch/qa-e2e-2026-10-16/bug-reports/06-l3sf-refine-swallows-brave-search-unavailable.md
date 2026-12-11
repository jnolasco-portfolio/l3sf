# Bug: `l3sf_refine` silently degrades when brave search cannot authenticate

**Found during:** qa-e2e-l3sf (Phase G, scenario G3d), 2026-10-16
**Component:** `lib/spec-workflow/refine.ts` (`runRefine`, line ~616)
**Severity:** high
**Environment:** off-engine bridge (`bin/l3sf-mcp.ts`), `L3SF_POLICY='{"webSearch":true}'`, `BRAVE_SEARCH_API_KEY` unset

## Symptom

With the policy gate allowing `web_search` and no Brave credentials configured, a
`l3sf_refine` call over the MCP bridge returns a success result and writes
`spec.md`:

```
{"result":{"content":[{"type":"text","text":"{\n  \"spec_path\": \".scratch/brave-probe/spec.md\",\n  ... \"web_searches\": 0 ...}"}]}}
```

`web_searches` is `0` but there is no error. The written spec claims a research
pass ran when the web-search half of it never did.

## Root cause

`runRefine` wraps the brave seam call in a `try/catch` that swallows
`BraveSearchUnavailableError`:

```ts
} catch (err) {
  if (!(err instanceof BraveSearchUnavailableError)) throw err;
  // comment claims it surfaces a typed error ...
}
```

The comment says the error is surfaced "so the MCP bridge can map it," but the
catch never re-throws. Control falls through to `renderSpec` / `writeSpecToWorkspace`
and a degraded `spec.md` lands on disk.

`lib/mcp/server.ts:callErrorToResult` already maps `BraveSearchUnavailableError`
to a `{ error: "BraveSearchUnavailable" }` envelope (the same seam backs the
`web_search` tool, tested at `tests/mcp/server.test.ts:354`). The mapping exists;
`runRefine` never lets the error reach it.

## Impact

- ADR-0028 §5 is violated: "The bridge does not silently degrade; it returns the
  typed error and the model can fall back to a context7-only provenance."
- An off-engine caller cannot distinguish "research ran" from "web search was
  skipped because the seam could not authenticate." The spec's `**Research:**`
  stamp asserts provenance that was not gathered.
- The in-engine T06 fast-forward path (`lib/refine-spec.ts:parseRefineSpec`) will
  consume the degraded spec with no signal.

## Fix

Remove the swallow. Let `BraveSearchUnavailableError` propagate out of
`runRefine`; the existing `callErrorToResult` mapping produces the typed
`BraveSearchUnavailable` envelope and no `spec.md` is written.

## Acceptance criteria

- `runRefine` with an allow-`web_search` gate and a brave client that throws
  `BraveSearchUnavailableError` rejects with that error and writes no `spec.md`.
- The MCP `l3sf_refine` handler returns `{ "error": "BraveSearchUnavailable" }`
  with `isError: true` and writes no `spec.md`.
- The non-`BraveSearchUnavailable` error path is unchanged (still re-thrown).
- Full suite and `tsc --noEmit` stay green.

## Links

- `lib/spec-workflow/refine.ts:616`, `lib/mcp/server.ts:337`
- `docs/adr/0028-off-engine-spec-workflow-bridge.md` §5
- `tests/spec-workflow/refine.test.ts`, `tests/mcp/server.test.ts`
