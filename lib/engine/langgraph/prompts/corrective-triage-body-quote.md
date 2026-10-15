Your previous triage_analysis.body_quote ({{PREVIOUS_QUOTE_LENGTH}} chars) was not present in the ticket content at {{TICKET_PATH}}. Re-emit body_quote as a verbatim substring (min 16 chars) of the ticket content shown below. You may call read_file on {{TICKET_PATH}} for verification, but the ticket content is provided inline here so quoting does not depend on a tool call.

----- BEGIN TICKET CONTENT (verbatim, from {{TICKET_PATH}}) -----
{{BODY_INLINE}}
----- END TICKET CONTENT -----

Never paraphrase, summarize, or invent content. Pick at least one full sentence from the content above — the title, the metadata block, or the body — and copy it character-for-character into body_quote. A quote that does not appear in the ticket content will refuse the dispatch on the next attempt (this is the only retry).
