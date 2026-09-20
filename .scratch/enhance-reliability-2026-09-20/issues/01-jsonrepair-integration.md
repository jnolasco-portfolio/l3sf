# 01: Integrate jsonrepair for robust envelope extraction

**What to build:** The system will robustly parse and repair LLM-generated JSON envelopes, handling common malformations like markdown fences, prose, trailing commas, missing braces, unclosed arrays, and string boolean variations. This ensures successful envelope extraction for all roles without prematurely failing on minor LLM output variations.

**Blocked by:** None (can start immediately)

Status: done

- [x] Replace hand-rolled `tryRepairJson` and `tryXmlToJson` with `jsonrepair` npm library
- [x] Missing `status` field defaults to `"succeeded"` in envelope normalizer
- [x] Empty string `operation_id` defaults to `dispatch-${Date.now()}`
- [x] `is_duplicate` correctly coerces string booleans (`"true"`, `"false"`, `"yes"`, `"no"`, `null`) onto valid literals
- [x] All existing envelope tests remain passing
- [x] New regression tests for markdown fence, prose-wrapped, trailing comma, missing braces repairs

**Commit:** `5307978` feat(envelope): integrate jsonrepair for robust envelope extraction

## Audit
