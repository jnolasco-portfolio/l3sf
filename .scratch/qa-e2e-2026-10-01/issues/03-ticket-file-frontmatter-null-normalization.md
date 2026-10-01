# 03: Normalize `lib/ticket-file.ts` frontmatter fields to `string | null`

**What to build:** `lib/ticket-file.ts` does not leak `string | undefined`
into a `string | null` slot. The frontmatter parser returns `string | null`
consistently for missing string fields.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Acceptance criterion 1: `npm run typecheck` no longer reports `lib/ticket-file.ts(153,5)` or `(154,5)`.
- [ ] Acceptance criterion 2: A test asserts that `parseFrontmatter("---")` returns `null` (not `undefined`) for missing string fields.
- [ ] Acceptance criterion 3: `npm test` exits 0.
