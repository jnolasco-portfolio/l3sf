---
name: l3sf-vendor-skill
display_name: Vendor Skill
description: "Vendor an upstream skill into `l3sf/skills/l3sf-<name>/` following the patterns from the 2026-10-01 bundle (`l3sf-to-spec`, `l3sf-grilling`, `l3sf-domain-modeling`, `l3sf-grill-with-docs`). Reads the upstream SKILL.md, classifies it as conversational / synthesis / shim, applies the matching L3SF modifications, grills on design decisions, writes the fork + AGENTS.md update, and lands as a direct commit (light scope)."
disable-model-invocation: true
---

# Vendor Skill

**Provenance:** L3SF-authored. Procedural guide for vendoring an upstream skill into the L3SF bundle, written after the 2026-10-01 bundle shipped four vendored forks. Captures the patterns those forks established. Lives at `skills/l3sf-vendor-skill/` — itself a light-scope skill; never runtime-loaded.

The skill is itself a synthesis-style workflow: it takes an upstream artifact, applies a known pattern, and writes a vendored copy. Mirrors `l3sf-to-spec`'s shape (synthesis lane, conversational design decisions, artifact at the end).

## Reference docs

- `plan/bundle-grill-with-docs-et-al.md` — the 2026-10-01 bundle plan; defines the four patterns.
- `skills/l3sf-to-tickets/SKILL.md:12` — Provenance block template (matches all L3SF vendored forks).
- `skills/l3sf-to-spec/SKILL.md` — synthesis pattern (the most modifications of the three categories).
- `skills/l3sf-grilling/SKILL.md` — conversational pattern (minimal mods).
- `skills/l3sf-grill-with-docs/SKILL.md` — shim pattern (trivial).
- `skills/l3sf-domain-modeling/SKILL.md` — drift protocol reference (never writes `GLOSSARY.md`; this skill surfaces findings only).
- `AGENTS.md` — the A1-strict-skills rule that makes this skill's output commit directly.
- `GLOSSARY.md` — domain vocabulary; new terms surface as findings (handled by `l3sf-domain-modeling`, not this skill).

## Process

### 1. Resolve the upstream skill

Inputs (one of):

- `--upstream <name>` — upstream skill name (e.g. `grill-me`, `codebase-design`). Read from `~/.agents/skills/<name>/SKILL.md`. Path: `~/.agents/skills/<name>/SKILL.md`.
- `--path <file>` — direct path to a SKILL.md to vendor (any source).

The chosen skill must be **upstream-shape** (no L3SF audit, no `Status: ready-for-agent`, no L3SF-runtime contract). If the user points at an already-vendored fork, surface a finding and stop.

Resolve supporting files: if the upstream skill ships `agents/openai.yaml`, `GLOSSARY-FORMAT.md`, `ADR-FORMAT.md`, or similar, copy them verbatim into the vendored fork.

### 2. Classify the skill

Three categories, each with a known pattern from the 2026-10-01 bundle:

| Category | Examples (upstream) | L3SF mods |
|---|---|---|
| **Conversational** | `grilling`, `domain-modeling`, `grill-me` | Provenance block + L3SF context section. Keep upstream behavior verbatim. |
| **Synthesis** | `to-spec` | Ticket shape (`Status: needs-triage`), inline spec, supplement block, mode flag, multi-ticket handling. Significant mods. |
| **Shim** | `grill-with-docs` | Change the call targets to L3SF forks. Otherwise verbatim. |

For skills outside the three categories — particularly **runtime skills with typed contracts** (e.g. anything that emits envelopes, transitions state, or reads `lib/` paths) — surface a finding and stop. Those need heavy-scope work (state machine + tests + envelope contracts), not the light-scope pattern this skill captures.

### 3. Grill on the design decisions (synthesis category only)

For synthesis skills, use `l3sf-grilling` to walk the user through the questions the upstream pattern doesn't already lock. Per the 2026-10-01 grill on `l3sf-to-spec`, the canonical questions are:

1. **Lane**: pre-ticket (L3SF-state-machine-aware) or skip-triage?
2. **Spec location**: inline under `## Spec` or sidecar?
3. **Supplement scope**: which always-emit sections + which surfaced extras?
4. **Triage vs refine consumer**: who reads the supplement?
5. **TBD handling**: `TBD` marker vs omit?
6. **Ticket granularity**: per-feature or per-ticket?
7. **Include rule**: explicit conversation mention vs implicit?
8. **Strict mode**: fail fast on missing inputs vs fallback?
9. **Mode split**: TUI vs file-input source?
10. **Multi-ticket**: write all or hand off to `l3sf-to-tickets`?

For conversational skills, skip the grill — the pattern is locked (Provenance + L3SF context). Confirm the category classification with the user; otherwise proceed.

For shim skills, skip the grill entirely. The pattern is locked; just change the call targets.

Optional `--auto` flag: skip the grill for any category and apply the default pattern. Useful for quick conversational forks where the user already knows the result.

### 4. Write the fork

Path: `l3sf/skills/l3sf-<upstream-name>/`

Files:

- `SKILL.md` — frontmatter (`name: l3sf-<upstream-name>`, optional `display_name`, `disable-model-invocation` carried over or flipped per upstream, `description` rewritten for L3SF context); upstream body with L3SF modifications inline; Provenance block after the H1.
- `agents/openai.yaml` — copied from upstream if present; `display_name` and `short_description` rewritten for L3SF fork.
- Format files (`GLOSSARY-FORMAT.md`, `ADR-FORMAT.md`, etc.) — copied verbatim if upstream ships them.

**Universal modifications** (apply to all categories):

- Frontmatter `name` → `l3sf-<upstream-name>`.
- Provenance block after the H1, mirroring `skills/l3sf-to-tickets/SKILL.md:12`:
  ```
  **Provenance:** a vendored, modified fork of <upstream-name> (<upstream URL>), customized for the Local LLM Software Factory (L3SF): <one-line summary of mods>. Not kept in sync with upstream; treat local edits as the source of truth.
  ```
- Replace any upstream ticket wording with L3SF Canonical: `Status: needs-triage` instead of `ready-for-agent`; `## Audit` heading referenced rather than `## Comments`.
- Reference `GLOSSARY.md`, `docs/adr/`, `docs/agents/*` where applicable (frontmatter `description` and Reference docs section).

**Conversational-category modifications**:

- Add a `## L3SF context` section listing: vocabulary (`GLOSSARY.md`), ADR criteria (three-criteria test), any prohibitions (e.g. "never invoked from `l3sf-triage`").
- Mirror `skills/l3sf-grilling/SKILL.md`.

**Synthesis-category modifications**:

- Replace ticket emission with L3SF ticket shape.
- Add the supplement block design (always-3 + surfaced extras; A-explicit inclusion; A-mark-TBD handling).
- Add mode flag (`--non-interactive` + `--conversation <path>` strict).
- Mirror `skills/l3sf-to-spec/SKILL.md`.

**Shim-category modifications**:

- Change the `Call the Skill tool twice, for "..."` targets to L3SF forks.
- Update Provenance to name the L3SF forks.
- Mirror `skills/l3sf-grill-with-docs/SKILL.md`.

### 5. Update AGENTS.md

Add the new vendored skill to the vendored-forks sentence in the `## Development flow` section:

> "The vendored forks (`skills/l3sf-setup-matt-pocock-skills/`, `skills/l3sf-to-tickets/`, plus the new `l3sf-<name>` from the <date> bundle) shape the target-repo experience."

`AGENTS.md` is in light scope per the 2026-10-01 rule update. Direct edit; lands in the same commit.

### 6. Commit

Light-scope work — direct commit. Commit message shape:

```
feat(skills): vendor l3sf-<name> fork

[one-paragraph description of the fork's mods]

Provenance: plan/bundle-grill-with-docs-et-al.md, <date>.
```

If `AGENTS.md` was updated in step 5, mention it in the commit message.

## Hard rules

- **Light scope only**: this skill covers conversational / synthesis / shim forks. Runtime skills (typed contracts, envelopes, state-machine hooks) need heavy-scope work — surface a finding and stop.
- **Never auto-write `GLOSSARY.md` or ADRs**: if the upstream skill introduces new domain concepts, surface them as findings; the user invokes `l3sf-domain-modeling` or `l3sf-refine` to record them. This skill is the meta-skill that produces skill forks, not domain artifacts.
- **Always Provenance**: every vendored fork gets a Provenance block; that's the audit trail.
- **AGENTS.md updated**: every fork adds itself to the vendored-forks sentence.
- **Light-scope commits**: direct commit with descriptive message; no ticket.

## Example invocations

```
# Vendor a conversational upstream skill
/l3sf-vendor-skill --upstream grill-me

# Vendor a synthesis upstream skill with grill
/l3sf-vendor-skill --upstream architect-spec

# Vendor from a local path
/l3sf-vendor-skill --path ./downloads/new-skill/SKILL.md

# Vendor without grill (apply default pattern)
/l3sf-vendor-skill --upstream ask-matt --auto
```
