Your previous triage envelope did not include a valid `proposed_state` field (it was null, empty, or not a recognised ticket state). The dispatch refused on this contract failure.

The Triage Sub-agent has exactly three legal next states from `needs-triage`:

- `ready-to-spec` (T02) — the request is valid, understood, and in scope.
- `needs-info` (T01) — essential context is absent.
- `wontfix` (T03) — the request is a duplicate, invalid, or out of scope.

Re-emit the envelope with a populated, valid `proposed_state` (one of the three above, matching the legal `T01`/`T02`/`T03` from the current `needs-triage` state). Do not invent a different state. If the model genuinely cannot classify, emit `proposed_state: "needs-info"` and set `triage_analysis.missing_information` to the specific context required.

This is the only retry — a second failure becomes a terminal rejection.
