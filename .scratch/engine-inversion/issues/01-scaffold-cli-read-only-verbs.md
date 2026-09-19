# 01: Scaffold + CLI + read-only verbs

**What to build:** The TypeScript workflow engine's boot surface and its full read-only verb layer. After this ticket, a developer can open a terminal in any project with the DSF bundle copied in and run `dsf --help` to see every verb, then `dsf status`, `dsf pending --approvals`, `dsf pending --questions`, `dsf tickets`, `dsf ticket <NN>`, `dsf audit <NN>`, and `dsf boot-check` against fixture tickets and get useful, structured output. This is the first vertical slice: CLI → Router → Verb → state-machine reads.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `bin/dsf.ts` exists and is wired into `package.json` as the `dsf` bin entry, executed via `tsx`
- [ ] `lib/engine/router.ts` exists with `route(verb, args) → Promise<number>`; unknown verbs exit 2 with `{ kind: "refused", refusalCode: "VERB_NOT_FOUND", message: "..." }`
- [ ] `dsf --help` prints a one-line description per registered verb and exits 0
- [ ] Read-only verbs (`status`, `pending`, `tickets`, `ticket`, `audit`, `boot-check`) each export `handle(args) → Promise<number>` and produce structured output (line-delimited JSON with `--format=json`, human-readable table otherwise)
- [ ] `dsf status [--feature=<slug>]` lists every ticket under `.scratch/<feature>/` with `Status:` + last audit event timestamp
- [ ] `dsf pending [--approvals | --questions]` lists tickets at human-gate states (`spec-awaiting-human`, `ready-to-merge`, `awaiting-human-decision`); `--approvals` filters to approval gates, `--questions` filters to `awaiting-human-decision`, default is both
- [ ] `dsf tickets [--feature=<slug>]` lists every ticket with path, slug, status
- [ ] `dsf ticket <NN> [--feature=<slug>]` prints the full ticket file body; exits 1 if not found
- [ ] `dsf audit <NN> [--feature=<slug>] [--event-type=<type>]` prints `## Audit` as line-delimited JSON
- [ ] `dsf boot-check` is wired from `lib/boot-check.ts` (existing); same refusal codes, same behavior, just routed through the verb layer
- [ ] Read-only verbs acquire no `flock`; they exit 0 on success, 1 on a malformed ticket (with a clear refusal), and never mutate state
- [ ] `zod` added to `package.json` devDependencies (no other new deps)
- [ ] `npm run typecheck` passes; existing `lib/boot-check.test.ts` and `lib/boot-check-cli.test.ts` pass unchanged when invoked via `dsf boot-check`
