# The refine prompt writes a dependency shape the reader cannot parse

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/15` — the refine prompt now emits the dependency shape the reader expects (bare name + installed version), not the doc URL shape.


**Source:** the corridor run of 2026-10-22, run 4 — the fresh spec's `## External Dependencies` section, read back through `lib/resolved-dependencies.ts`

**Blocked by:** None

**What to build:** Make the refine prompt prescribe the shape `parseResolvedDependencies` actually reads, and add a test that round-trips the prompt's own example through the parser so the two cannot drift again.

**Live evidence (2026-10-22):** run 4's spec carries five `## External Dependencies` rows for one library:

```
- `express@5.3.0` (/expressjs/express) — static serving, path normalization,
  traversal containment, dotfile handling.
```

`parseResolvedDependencies` on that section returns **0 entries**. The reader's shape is three lines per dependency:

```
- express@5.3.0 (/expressjs/express)
    surface: app.use(express.static(root))
    source: https://expressjs.com/en/4x/api.html#express.static
```

`RESOLVED_ENTRY_PATTERN` is `/^-\s+(.+?)@(\S+)\s*\(([^)]*)\)(?:\s*:\s*(.*))?$/` — it accepts a trailing `: why` clause, never a `— <surface>`. The surface is read only from an indented `surface:` sub-line. The prompt's instruction tells the role the inline dash form is "the exact shape the Orchestrator's resolved-library reader parses", which is false — the same class as `/05` and `/12`.

**What that costs.** Everything downstream of the artifact sees no resolved dependency: the `**Resolved Libraries:**` preamble (`lib/spec-workflow/to-tickets.ts`) is written empty, and run 4's implement dispatch made **0 `context7_query` calls and 3 `node_modules` reads** — it took the installed-package fallback because the spec pinned nothing. The durable artifact has therefore never been exercised on the on-engine path, which is plan item 8. The off-engine path (`lib/spec-workflow/refine.ts`) renders the section from `renderResolvedDependencies` and is correct; only the on-engine prompt is wrong.

**Acceptance criteria:**

1. The refine prompt's research step prescribes the three-line reader shape, with a literal example: the bullet `- <name>@<version> (<context7_id>)`, then indented `surface:` and `source:` sub-lines.
2. The prompt states the two unresolved forms: resolved-without-documentation (`surface: unresolved - …` sub-line) and lookup-failed (`- <name> - unresolved: …`), instead of "notes that did not resolve stay as prose that the reader ignores".
3. The prompt says why the surface cannot go inline after a dash: the reader does not parse it there, so an inline surface parses as no dependency at all.
4. The verbatim-surface rules survive: the `surface` field is carried VERBATIM, no symbol is re-named.
5. A new test extracts the prompt's indented example and round-trips it through `parseResolvedDependencies`, asserting one entry with a non-null `surface` and a non-null `source_url`. A second assertion rejects the old inline form (`(<context7_id>) — <surface>`) in the prompt.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The section is still model-authored on the on-engine path.** The durable fix is to let the engine render the section from the research artifact, as the off-engine path does; that changes who owns the spec body and is not this ticket. Until then the prompt is the only thing keeping the artifact parseable, and the new test is what keeps the prompt honest.
- **The five-rows-for-one-dependency duplication is a research-phase symptom, not this defect.** Run 4's research emitted one `external_dependencies` entry per context7 query. A parseable section will make that visible as five resolved records for one library rather than silently as zero.
