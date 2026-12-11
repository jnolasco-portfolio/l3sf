---
name: l3sf-grill-with-docs
display_name: Grill with Docs
description: "A relentless interview to sharpen a plan or design, paired with the L3SF fork of `domain-modeling` to surface `GLOSSARY.md` drift findings and ADR candidates as decisions land. Use when the user wants to design something and have the conversation's decisions recorded."
disable-model-invocation: true
---

# Grill with Docs

**Provenance:** a vendored, modified fork of mattpocock's `grill-with-docs` skill (upstream https://github.com/mattpocock/skills), pointing at the L3SF forks of the two sub-skills. Not kept in sync with upstream; treat local edits as the source of truth.

Call the Skill tool twice, for "l3sf-grilling" and "l3sf-domain-modeling".

When the user confirms shared understanding, the next step is `/l3sf-to-spec`. See `skills/l3sf-grilling/SKILL.md` § "Post-shared-understanding handoff" for the full path.
