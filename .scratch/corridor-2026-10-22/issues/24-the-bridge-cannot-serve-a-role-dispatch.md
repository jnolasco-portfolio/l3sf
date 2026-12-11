# The MCP bridge cannot serve a role dispatch: no envelope sink, no role scope, no todo store

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/24` — the bridge gained an envelope sink, role-scoped tool advertising, and a todo store.


**Source:** ADR-0030 (`docs/adr/0030-opencode-agent-runtime-for-role-loops.md`), slice 1 of the migration

**Blocked by:** None

**What to build:** Give `bin/l3sf-mcp.ts` / `lib/mcp/server.ts` the three capabilities a role dispatch needs from a tool server: a per-dispatch role scope, an envelope sink that validates the role's own schema, and `write_todo`.

**Why.** The bridge was built for off-engine skill invocation, where the engine is not in the loop. It advertises the read-only subset and two spec-workflow tools, and nothing else. A role dispatch on the opencode carrier has the engine in the loop and needs the opposite: exactly the role's declared tools, and a place to submit the envelope that is a schema-checked tool call instead of parsed text.

**Acceptance criteria:**

1. When `L3SF_DISPATCH_ROLE=<role>` is set, `tools/list` advertises exactly that role's `RoleTooling.tools` from `skills/l3sf-<role>/schemas.ts` plus `submit_envelope`. A tool outside the set is not advertised and its `tools/call` returns the existing typed "tool not available" error. With the variable unset, the current three sets behave exactly as they do today.
2. `submit_envelope` validates its arguments against `RoleEnvelopeSchema[<role>]` (`lib/engine/envelope_impl/schemas.ts`), writes the validated JSON to `L3SF_ENVELOPE_OUT`, and returns the file path. An invalid envelope is an `isError` result whose text names the failing path from the Zod issue list, so the model corrects in its own loop.
3. `submit_envelope` is callable only when both `L3SF_DISPATCH_ROLE` and `L3SF_ENVELOPE_OUT` are set. Without them it is not advertised.
4. `write_todo` is callable through the bridge, backed by the existing `TodoStore` seam (`lib/engine/seams/todo-store.ts`), and mutates no workspace file. Its result shape matches the engine's `write_todo` so the role prompt's guidance stays true.
5. A role whose schema file does not exist, or a role name outside the role set, is a typed error naming the role — not a silent empty tool list.
6. Tests cover: role-scoped `tools/list`, a refused out-of-scope call, a valid `submit_envelope` round trip to a temp file, an invalid envelope naming its path, `submit_envelope` absent without its env, and `write_todo` leaving the workspace untouched.
7. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** spawning opencode, generating the per-dispatch config, and the engine carrier. Those are `corridor-2026-10-22/25`. The read-only and spec-workflow sets are not changed.
