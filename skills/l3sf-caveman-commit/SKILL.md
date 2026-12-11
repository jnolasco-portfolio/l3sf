---
name: l3sf-caveman-commit
description: >
  Write a Conventional Commits message compressed to intent only. Use for
  "write a commit", "commit message", /commit or /l3sf-caveman-commit.
---

# Caveman Commit

**Provenance:** a vendored, modified fork of the `caveman-commit` skill (upstream https://github.com/mattpocock/skills), customized for the Local LLM Software Factory (L3SF): the no-co-author rule from `AGENTS.md` overrides the upstream's "use Co-authored-by trailer" guidance, and the no-AI-attribution rule from `AGENTS.md` overrides the upstream's conditional AI-attribution allowance. Not kept in sync with upstream; treat local edits as the source of truth.

Write commit messages terse and exact. Conventional Commits format. No fluff. Why over what.

## Rules

**Subject line:**
- `<type>(<scope>): <imperative summary>` — `<scope>` optional
- Types: `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `chore`, `build`, `ci`, `style`, `revert`
- Imperative mood: "add", "fix", "remove" — not "added", "adds", "adding"
- ≤50 chars when possible, hard cap 72
- No trailing period
- Match project convention for capitalization after the colon

**Body (only if needed):**
- Skip entirely when subject is self-explanatory
- Add body only for: non-obvious *why*, breaking changes, migration notes, linked issues
- Wrap at 72 chars
- Bullets `-` not `*`
- Reference issues/PRs at end: `Closes #42`, `Refs #17`

**What NEVER goes in:**
- "This commit does X", "I", "we", "now", "currently" — the diff says what
- "As requested by..." — see L3SF context: L3SF never uses `Co-authored-by`
- "Generated with Claude Code" or any AI attribution — see L3SF context: L3SF never adds AI-attribution trailers
- Emoji (unless project convention requires)
- Restating the file name when scope already says it

## Examples

Diff: new endpoint for user profile with body explaining the why
- ❌ "feat: add a new endpoint to get user profile information from the database"
- ✅
  ```
  feat(api): add GET /users/:id/profile

  Mobile client needs profile data without the full user payload
  to reduce LTE bandwidth on cold-launch screens.

  Closes #128
  ```

Diff: breaking API change
- ✅
  ```
  feat(api)!: rename /v1/orders to /v1/checkout

  BREAKING CHANGE: clients on /v1/orders must migrate to /v1/checkout
  before 2026-06-01. Old route returns 410 after that date.
  ```

## Auto-Clarity

Always include body for: breaking changes, security fixes, data migrations, anything reverting a prior commit. Never compress these into subject-only — future debuggers need the context.

## Boundaries

Only generates the commit message. Does not run `git commit`, does not stage files, does not amend. Output the message as a code block ready to paste. "stop l3sf-caveman-commit" or "normal mode": revert to verbose commit style.

## L3SF context

- **Vocabulary**: use `GLOSSARY.md` terms verbatim in commit bodies (e.g. `Orchestrator`, `Sub-agent`, `Canonical ticket state`).
- **Tickets**: tickets live at `.scratch/<feature>/issues/<NN>-<slug>.md`. Reference them in commit bodies when the commit implements a specific ticket (`Refs #NN` if the tracker supports it, else just name the ticket).
- **No co-author**: per `AGENTS.md`, never add `Co-authored-by`. The upstream's "use Co-authored-by trailer" rule is overridden.
- **No AI attribution**: per `AGENTS.md`, never add `Assisted-by`, `Generated with`, or any AI-attribution trailer. L3SF commits are author-attributed only.

## Reference docs

- `AGENTS.md` — the no-co-author and no-AI-attribution rules.
- `GLOSSARY.md` — vocabulary to use verbatim.
- `.scratch/<feature>/issues/` — ticket locations for `Refs #NN` references.