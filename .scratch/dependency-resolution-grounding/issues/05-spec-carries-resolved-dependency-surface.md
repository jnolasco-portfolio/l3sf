# The spec carries the resolved dependency surface as a durable artifact

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**Blocked by:** 02, 03

**What to build:** A reader of the spec can see, for every external dependency, which library version was resolved, which context7 id it resolved to, what the library's canonical documentation says about the surface the acceptance criteria depend on, and where that documentation came from. A dependency the research phase could not resolve is marked unresolved, and names the installed-package read as the implement role's documented fallback for it. The implement role reads these facts from the committed spec instead of querying the network.

**Live evidence (2026-10-20, L3SF repo `skills/l3sf-research/schemas.ts:23-29`):**

```ts
export const ExternalDependencySchema = z.object({
  name: z.string().min(1),
  context7_id: z.string().nullable(),
  version: z.string().nullable(),
  why: z.string().min(1),
  surface: z.string().nullable(),
});
```

The schema already has the fields this feature needs. The problem is that nothing populates them. The research phase's context7 call fails at the transport, so `context7_id` is null, `version` is null, and `surface` is null, for every dependency, on every run. The spec's external dependencies section therefore renders three nulls per dependency, and the implement role has nothing to ground against.

**Root shape:** the field shape was designed correctly and the data path was never connected. The research phase calls the context7 client for a count and discards the result; the durable artifact that was supposed to carry the result was never populated from it.

**Fix (three parts, one home each):**

1. **Carry the resolved record.** The research phase's dependency entries carry the resolved context7 id, the resolved version, the bounded surface excerpt, and the source URL. The dependency schema gains the source URL field.
2. **Render the artifact.** The spec's external dependencies section renders each resolved dependency with its version, context7 id, surface excerpt, and source URL. An unresolved dependency renders as unresolved and names the installed-package read as the implement role's fallback for it.
3. **Distinguish unresolved from resolved-without-surface.** A dependency whose library resolved but whose documentation came back empty is rendered as resolved-without-surface, distinct from a dependency the research phase could not resolve at all. The implement role's fallback applies to both, but the reader learns which happened.

**Acceptance criteria:**

1. The external dependency schema carries the source URL. The field is nullable so a record that never resolved a source still validates.
2. Given a resolved dependency, the spec's external dependencies entry carries the version, the context7 id, the surface excerpt, and the source URL.
3. Given a dependency the research phase could not resolve, the spec's entry marks it unresolved and names the installed-package read as the implement role's documented fallback for it.
4. Given a dependency whose library resolved but whose documentation came back empty, the spec's entry marks it resolved-without-surface, distinct from unresolved.
5. The surface excerpt in the rendered spec is bounded. A test asserts the rendered entry does not exceed the bound.
6. The rendered external dependencies section is parseable back into dependency records. A test asserts the round trip for a resolved dependency and for an unresolved one.
7. The ticket preamble's resolved libraries field carries the same bindings the spec carries, so a dispatch that reads only the ticket still sees the version and the context7 id.
8. The research phase populates the dependency entries from the context7 client's resolved record. A test with a stubbed client asserts the rendered spec carries the stub's values.
9. The research phase's per-array output caps are unchanged.
10. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The surface excerpt is bounded by characters, not tokens. A token-based bound is deferred.
- The resolved version is the service's reported version, which is a branch or tag name rather than a strict semantic version. Reconciling it against the installed package's version is the surface-contradiction trigger's job, in the follow-on ticket.
- The spec's external dependencies section grows. No size budget is enforced on the spec as a whole.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `558736a` (fix(engine): the spec carries the resolved dependency surface as a durable artifact (dependency-resolution-grounding/05)). The acceptance criteria were verified against the current tree.
