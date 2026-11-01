// Dispatch Envelope — the wire format the Sub-agents return as typed objects
// (ADR-0012's typed envelope; since ADR-0030 it is a `submit_envelope` tool
// input validated at the call boundary, not text parsed from the model's
// final turn) (spec ID #16; ticket 02; ADR-0008).
//
// This module is the public barrel over the envelope implementation, split for
// reviewability:
//
//   - ./envelope_impl/schemas.ts      — constants, Zod schemas, types
//   - ./envelope_impl/transformers.ts — the flat `FlattenedEnvelope` projection
//
// Consumers import from `lib/engine/envelope.ts` exclusively; the split is an
// implementation detail. `DispatchEnvelopeSchema` remains the single source of
// truth for what each role block may contain.
export * from "./envelope_impl/schemas.ts";
export * from "./envelope_impl/transformers.ts";