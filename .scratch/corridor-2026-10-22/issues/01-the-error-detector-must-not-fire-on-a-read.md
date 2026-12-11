# The error detector must not fire on a read

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/22` — the error detector now counts only write/command failures, not reads.


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, ticket 01)

**Blocked by:** None

**What to build:** The anti-thrash error detector counts consecutive tool failures. It must count failures of the tools that CHANGE or RUN something, and not failures of the tools that only READ.

**Live evidence (2026-10-22, the corridor's T06 refine dispatch):** the refine role's research sub-skill failed twice and the refine role reported both failures honestly in its envelope:

> "Research phase was not completed — l3sf-research failed twice this run (engine tool-loop budget exhausted on repeated read_file failures, then missing tool results), so no context7/web_search grounding is present and no AC is marked (researched)"

The first failure was the detector, and the detector's own message named the cause: "a `read_file` tool failing in 3 consecutive steps".

**Root shape:** the research role's step 2 is a repo survey — "Use `read_file`, `search_files`, `search_content` to map the repo surface the ticket touches". A survey probes paths, and some of them are directories or missing files. Three consecutive unreadable paths in a row is the survey doing its job.

A failed read is also not something the role can fix by trying harder: the path either is or is not readable. A refusal that names a read failure names a cause the role cannot act on. A failed WRITE or COMMAND is different — the role is calling a tool that cannot work for it, and stopping for that is right.

**Acceptance criteria:**

1. The consecutive-error detector counts only the failures of the tools that change or run something. The set is the same one the storm detector uses.
2. A failed read never counts toward the error run, and never produces a refusal.
3. A failed write, command, test, or commit still counts, and the refusal names the tool.
4. The detector's documentation says why reads are exempt, in terms of the survey that motivated it.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **A role that reads the same missing file three times in a row is still caught by the repeated-call detector, not this one.** That is a different diagnosis and a different remedy.
- **The research dispatch's SECOND failure — "missing tool results" — is not this defect and is not fixed here.** It is a separate failure of the research dispatch and needs its own investigation.
