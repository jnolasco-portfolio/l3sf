# 04: New `dsf policy apply | remove | show` verb

**What to build:** A new engine verb at `lib/engine/verbs/policy.ts` exposes three subcommands: `apply`, `remove`, `show`. `apply <directive>` and `remove <directive>` take a natural-language directive; the LLM matches tickets in the current repo against it (feature directory, work type, status, urgency, impact, or any combination the directive names) and writes or clears `Policy:` on the matching set. Both are stateful by default: print the matching set, write on `y`. `--yes` skips the confirm. Refuses to overwrite an existing `Policy:` without `--force`. `show` lists the current `Policy:` for every ticket in the repo. From the user's perspective: a single command (`dsf policy apply "auto merge all docs tickets from feature xyz"`) sets the policy on the right tickets; a single command (`dsf policy remove <directive>`) clears it; `dsf policy show` is a sanity check before bulk action.

**Source:** /home/jnolasco/.opencode/plan/auto-merge-and-auto-approve.md
**Research:** context7=0, web_search=0, anchors=lib/engine/verbs/, lib/ticket-file.ts, lib/engine/envelope_impl/schemas.ts, lib/state-machine.ts
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0005, ADR-0018, ADR-0025
**Blocked by:** 01, 03

Status: needs-triage

- [ ] `lib/engine/verbs/policy.ts` exposes `dsf policy apply | remove | show` with the documented subcommand shape and flags (`--yes`, `--force`).
- [ ] `apply` and `remove` scope to the current repo (pwd or the configured target); the LLM does not cross repo boundaries.
- [ ] `apply` matches tickets against the directive using `work_type`, `Status`, `urgency`, `impact`, feature directory, and `## Comments` / body text (the LLM picks the matchers from the directive's wording).
- [ ] `apply` writes the new `Policy:` field per ticket, emits one `policy_write` audit event per ticket, and refuses to overwrite an existing `Policy:` without `--force`.
- [ ] `remove` clears the flags per ticket, emits one `policy_write` audit event per ticket, and refuses to clear a `Policy:` that was set manually (no `Policy-Set-By:` audit field) without `--force`. Open item: the manual/auto distinction is a new audit field; if simpler, the first cut refuses every overwrite with `--force` to override.
- [ ] `show` prints a table (markdown or JSON; open item) of every ticket in the repo and its current `Policy:` value (or `<unset>`).
- [ ] The verb is registered in the existing verb dispatch table so `dsf policy <subcommand>` resolves from the CLI.
- [ ] Tests cover: matching by feature dir, matching by work type, matching by status, stateful confirm path, `--yes` path, `--force` overwrite, `remove` clear, `show` output, no-cross-repo-scope refusal, audit event per write.

## Audit
