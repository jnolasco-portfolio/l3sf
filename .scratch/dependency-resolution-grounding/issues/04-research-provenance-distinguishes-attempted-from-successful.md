# The research provenance stamp distinguishes attempted queries from successful ones

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**Blocked by:** 02

**What to build:** The research phase reports how many context7 queries it attempted and how many succeeded, as two separate numbers. A reader of the spec's research provenance can tell whether the bindings in the spec came from a live lookup or from a fallback, without running anything.

**Live evidence (2026-10-20, L3SF repo `lib/spec-workflow/refine.ts:610-620`):**

```ts
for (const dep of externalDeps) {
  try {
    await params.context7Client.query(dep);
    context7Queries += 1;
  } catch {
    // Per ADR-0017, context7 failures fall through to `context7_id: null`
    // — the bridge counts the attempt regardless so the changelog
    // provenance reflects the work the agent did.
    context7Queries += 1;
  }
}
```

The counter increments in both arms. The stamp `**Research:** context7=3 queries` is printed whether or not any query succeeded. A 2026-10-20 sweep report described three DNS failures as "live network" on the strength of exactly this stamp.

The same stamp is lifted into the spec and into every ticket preamble. `lib/refine-spec.ts` parses the stamp back out with a regex that captures one number, so there is nowhere to put a second number today.

**Root shape:** the counter was designed to record the work the agent attempted, which is defensible, but it was given the only number in the stamp, so a reader has no way to learn whether the work succeeded. The provenance stamp has one slot and two facts to carry.

**Fix (three parts, one home each):**

1. **Two counters.** The research phase counts attempts and successes separately.
2. **Two stamp slots.** The provenance stamp carries both counts, in a form the spec parser can read back.
3. **Honest degradation.** A phase where every query fails is a legitimate outcome. The stamp reports zero successes, and the spec carries every dependency as unresolved. That is not an error and must not be raised as one.

**Acceptance criteria:**

1. The provenance stamp carries both the attempted count and the successful count, and the two are distinguishable in the rendered stamp.
2. The stamp's rendered form is parseable by the spec's provenance parser. The parser recovers both counts. A test asserts the round trip.
3. Given a fixture client where one of two context7 queries fails, the stamp reports one attempt and one success.
4. Given a fixture client where every query fails, the stamp reports the attempt count and zero successes, and the research phase completes without raising an error.
5. Given a fixture client where every query succeeds, the stamp reports attempt and success counts that are equal.
6. The stamp's form is backward-compatible with a spec written before this change, which carries a single count. The parser reads that form as attempts with successes equal to attempts, or reports the count as unknown. The parser's choice is pinned by a test.
7. The spec's research provenance section and the ticket preamble's research provenance line both carry the two counts.
8. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The web search attempt and success counts are unchanged. The web search seam's failure mode is different, and the Brave credential is not provisioned, so there is nothing to distinguish yet.
- The counts describe the research phase's own calls. They do not describe calls made later by the implement role.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `22e42c7` (fix(engine): the research provenance distinguishes attempted queries from successful ones (dependency-resolution-grounding/04)). The acceptance criteria were verified against the current tree.
