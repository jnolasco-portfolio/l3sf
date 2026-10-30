# The engine owns the ticket's `## Audit` write

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 2)

**Blocked by:** None

**What to build:** The implement role can record its note in the ticket's audit trail through the engine's own writer, instead of editing the ticket file by hand. The engine's writer cannot create a second `## Audit` heading, cannot corrupt the block, and keeps every row in the canonical format.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`, ticket 05):** the implement dispatch's own trace, over four of its thirty-nine steps:

```
[typed-tool-loop] step 34 finish=tool-calls tools=apply_patch
  text="The public files exist. Now I need to append the T11 audit event to the ticket's existing
        single `## Audit` block (no new heading). I'll write the note describing the commit."
[typed-tool-loop] step 35 finish=tool-calls tools=run_tests
  text="The trailing newline is tripping up the patch matcher. Let me just append the line
        directly using a Python one-liner via node."
[typed-tool-loop] step 36 finish=tool-calls tools=write_file
  text="The shell is mangling the quotes. Let me use a temp script file instead."
[typed-tool-loop] step 37 finish=tool-calls tools=run_tests
  text="Let me verify the ticket looks right, then commit."
```

Four steps and a temporary file, to write one line into a structured document. The prompt asks the role to write the note into the ticket's `## Audit` block, and the role's only route to that block is a text editor.

**Root shape:** the `## Audit` block is a structured, engine-owned document. The engine writes rows into it with `appendAuditEventToTicketLocked`, and the role was asked to write one by hand.

That is two writers to one structured document, and the hand-written writer is the weaker one. The implement prompt carries a hard rule because of it — "Never add a second `## Audit` heading to a ticket file: the ticket parser refuses any file with more than one, which bricks the ticket for every later dispatch." A rule the role must not break is a rule the engine should make unbreakable.

**Acceptance criteria:**

1. An `append_audit` tool records the role's note in the ticket's audit trail, through the engine's own writer.
2. The row the tool writes is a canonical audit event: the same shape every other row in the trail has, with the role as the actor and the dispatch's event-id sequence.
3. The tool cannot create a second `## Audit` heading or corrupt the block. The engine's writer is the only thing that touches the block.
4. The tool is bound in the engine's wired catalog, and the implement role declares it.
5. The implement role's prompt names the tool and says to use it instead of editing the ticket file.
6. The tool is not available off-engine. The off-engine bridge has no ticket lock to hold, and the audit trail is the engine's.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The note is written before the commit, so it cannot name the commit's SHA — the role does not know it yet. The engine's own transition event, written after the commit, carries the SHA binding. The two rows together carry the whole story.
- The tool writes to the ticket the dispatch is about. It cannot write to another ticket, and it cannot write to a file that is not a ticket.
- The tool requires the dispatch to hold the ticket lock, which the dispatch verb does for the whole dispatch. A caller outside that discipline would race the engine's own audit writer.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `ba40dd7` (fix(engine): the engine owns the ticket's audit write (implement-tool-surface/04)). The acceptance criteria were verified against the current tree.
