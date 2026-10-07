# 01: Add `Policy:` field to ticket envelope + audit event schema

**What to build:** A ticket can carry a `Policy:` line in its front matter with two booleans, `auto_merge` and `auto_approve_spec`. The ticket envelope Zod schema in `lib/engine/envelope_impl/schemas.ts` accepts and validates the field. A new audit event `kind` (`policy_write`) is added to the audit event schema so the bulk verb can stamp a typed event per write. The ticket format doc at `docs/agents/issue-tracker.md` describes the new `Policy:` line so humans writing tickets by hand know the schema. From the user's perspective: a ticket that has `Policy: { auto_merge: true }` is recognized by every state-machine guard as opt-in to auto-merge; the rest of DSF still treats a missing `Policy:` as `{ auto_merge: false, auto_approve_spec: false }` with no behavior change.

**Source:** /home/jnolasco/.opencode/plan/auto-merge-and-auto-approve.md
**Research:** context7=0, web_search=0, anchors=lib/engine/envelope_impl/schemas.ts, lib/ticket-file.ts, docs/agents/issue-tracker.md
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0005, ADR-0013, ADR-0014, ADR-0018, ADR-0025
**Blocked by:** None (can start immediately)

Status: needs-triage

- [ ] The ticket envelope Zod schema in `lib/engine/envelope_impl/schemas.ts` accepts an optional `Policy` object with `auto_merge: boolean` and `auto_approve_spec: boolean`.
- [ ] A missing `Policy` field parses to `{ auto_merge: false, auto_approve_spec: false }`; a malformed value (non-boolean, unknown key) is a contract violation the validator rejects.
- [ ] A new audit event `kind` `policy_write` is added to the audit event schema with a typed payload (ticket id, directive, scope, matching ticket ids, timestamp).
- [ ] `docs/agents/issue-tracker.md` documents the `Policy:` line in the ticket format section, with both booleans and the equivalence to all-flags-false on omission.
- [ ] Tests cover: ticket with both flags true, ticket with one flag true, ticket with no `Policy:` (legacy), malformed value (rejected), audit event stamps correctly.

## Audit
