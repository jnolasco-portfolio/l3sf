# The resolved dependency's version comes from a candidate that reports one

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**Blocked by:** None

**What to build:** When the context7 seam resolves a package name, the record it returns names a library that reports a version, so the spec's `name@version (context7_id)` form carries a real version.

**Live evidence (2026-10-20, the live verification against the real context7 service):** resolving `express` for the rationale "serve static assets" matched five candidates. The highest-ranked one, `/websites/expressjs`, is the expressjs.com documentation site: it has the best benchmark score and by far the most snippets, and it is the only candidate whose documentation is the express 3.x/4.x/5.x API reference. But it reports no versions at all, so the resolved record's version was null and the spec rendered `express@unknown version (/websites/expressjs)`.

The versionless candidate that ranks second, `/expressjs/express`, is the library's own repository. It reports `versions: ["v5.1.0", "4_21_2", "v5.2.0", "v4.22.1"]`.

**Root shape:** the seam took the highest-ranked candidate and read its version off it, without asking whether that candidate reports one. The context7 search mixes two kinds of candidate: a library's repository, which carries version tags, and a documentation website, which usually does not. The highest-ranked candidate is often the website.

**Acceptance criteria:**

1. The seam resolves a package name to the highest-ranked candidate that reports at least one version. When no candidate reports a version, the highest-ranked candidate wins and the record's version is null.
2. The record's id, version, and surface all come from the same candidate. The artifact is internally consistent: `name@version (context7_id)` describes one library, not two.
3. The record's `candidate_count` still reports how many candidates matched, so an ambiguous resolution stays visible.
4. A test asserts that a search whose top candidate reports no version resolves to the next candidate that does.
5. A test asserts that a search whose candidates all report no version resolves to the top candidate with a null version.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The reported versions are branch and tag names, not strict semantic versions. Reconciling them against the installed package's version is the implement role's surface-contradiction trigger, not the seam's job.
- Preferring a candidate that reports a version can move the resolution off the highest-ranked candidate, and therefore off the best documentation. The candidate count reports the move, but the spec does not say which candidate was chosen and why.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `52e6272` (fix(engine): the resolved dependency's version comes from a candidate that reports one (dependency-resolution-grounding/08)). The acceptance criteria were verified against the current tree.
