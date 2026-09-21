// Dispatch Envelope — the wire format the Sub-agents emit on stdout inside
// `<agent_result>...</agent_result>` tags (spec ID #16; ticket 02; ADR-0008).
//
// This module is the public barrel over the envelope implementation, split for
// reviewability:
//
//   - ./envelope_impl/schemas.ts      — constants, Zod schemas, types
//   - ./envelope_impl/extractor.ts    — stdout extraction, JSON repair, XML fallback
//   - ./envelope_impl/transformers.ts — the flat `FlattenedEnvelope` projection
//
// Consumers import from `lib/engine/envelope.ts` exclusively; the split is an
// implementation detail. `DispatchEnvelopeSchema` remains the single source of
// truth for what each role block may contain.
export * from "./envelope_impl/schemas.ts";
export * from "./envelope_impl/extractor.ts";
export * from "./envelope_impl/transformers.ts";