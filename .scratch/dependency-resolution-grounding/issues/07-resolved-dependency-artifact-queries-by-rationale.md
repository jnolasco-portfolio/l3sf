# The resolved dependency artifact queries by the dependency's rationale and stores a one-line surface

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**Blocked by:** None

**What to build:** The durable dependency artifact the research phase writes is useful: a lookup asks context7 for the dependency's rationale rather than for its bare name, and the surface excerpt it stores occupies exactly one line so the spec's line-oriented dependency section round-trips.

**Live evidence (2026-10-20, the 2026-10-20 live verification against the real context7 service):** with the query text set to the package name alone, resolving `express` for the rationale "serve static assets" returned the service's generic "Create a basic Express web server" excerpt, with the static-file middleware appearing only in the fourth excerpt. The stored surface therefore did not cover the symbols the acceptance criteria depended on, which is the whole point of pinning it.

The stored surface was also multi-line. The spec's dependency section is line-oriented — the ticket preamble's `**Resolved Libraries:**` line, the section's own parser, and the diff that compares two spec rounds all read one entry per line — so a multi-line excerpt broke the round trip: the parser recovered only the excerpt's first line, and the rest of the pinned surface was silently lost.

**Root shape:** the research phase asked context7 for the dependency's name and stored the excerpt verbatim. The context7 search ranks by query text, so a bare package name ranks the library's entry points rather than the surface the dependency is needed for. And the excerpt was written without regard to the section's line-oriented format.

**Acceptance criteria:**

1. The research phase's context7 lookup uses the dependency's rationale as the query text when the intent states one, and the package name when it does not. The lookup's `library` argument is always the package name.
2. A test asserts the lookup's query argument is the rationale for a dependency the intent states a rationale for, and the package name for one it does not.
3. The stored surface excerpt occupies exactly one line. Newlines and runs of whitespace inside the excerpt collapse to single spaces.
4. The renderer and the parser round-trip the excerpt: what the renderer writes, the parser reads back in full.
5. A test asserts that a multi-line excerpt renders as one line and that the parser recovers the whole excerpt.
6. The rendered surface stays within the spec-level bound.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The excerpt is a flattened text, so its code blocks lose their line breaks. That is the price of a line-oriented section format, and the implement role reads the excerpt for coverage, not for copy-paste.
- The service's own ranking decides which excerpts come back. A better query yields a better excerpt, but the service may still return a general entry point first.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `9fedff6` (fix(engine): the resolved dependency artifact queries by the dependency's rationale and stores a one-line surface (dependency-resolution-grounding/07)). The acceptance criteria were verified against the current tree.
