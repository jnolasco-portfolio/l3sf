// The `body_quote` verbatim check, in one place.
//
// Triage must return `body_quote`: text copied from the ticket. The envelope
// schema can only enforce a minimum length; whether the text is actually in the
// ticket is a content check. Two callers need it:
//
//   - the engine, after a dispatch returns (`lib/orchestrator-decide.ts`), which
//     re-dispatches once with the ticket inlined when the quote misses;
//   - the MCP bridge, at `submit_envelope` on the opencode carrier, where the
//     rejection lands inside the model's own loop and costs one tool result
//     instead of a whole dispatch.
//
// They must agree on the region and the normalization, so they share this file.
import type { ParsedTicket } from "./ticket-file.ts";

/**
 * The region the check validates against: the ticket's narrative content
 * (preamble plus body), excluding the `Status:` line and the `## Audit`
 * section, both of which the parser strips.
 *
 * The canonical ticket layout puts the payload — the H1 title, `**What to
 * build:**`, `**Source:**` — in `preamble`, above `Status:`. Reading `body`
 * alone made the check unsatisfiable for any canonical ticket with no
 * post-`Status:` content.
 */
export function ticketNarrativeText(
  ticket: Pick<ParsedTicket, "preamble" | "body">,
): string {
  const parts = [ticket.preamble, ticket.body].filter(
    (part) => part.trim().length > 0,
  );
  return parts.join("\n\n");
}

/** Collapse every whitespace run to one space, so wrapping never fails a quote. */
export function normalizeQuoteText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Whether `quote` appears verbatim in `narrative` after whitespace
 * normalization. A quote wrapped in characters the ticket does not contain
 * (for example a model that puts quotation marks around a real sentence) is
 * not verbatim and must fail.
 */
export function isVerbatimQuote(quote: string, narrative: string): boolean {
  const normalizedQuote = normalizeQuoteText(quote);
  if (normalizedQuote.length === 0) return false;
  return normalizeQuoteText(narrative).includes(normalizedQuote);
}
