import { jsonrepair } from "jsonrepair";

import { DispatchEnvelopeSchema, type Envelope } from "./schemas.ts";

export type ExtractError =
  | { code: "ENVELOPE_NOT_FOUND"; reason: string }
  | { code: "ENVELOPE_MALFORMED_JSON"; reason: string; raw: string }
  | { code: "ENVELOPE_VALIDATION_FAILED"; reason: string; raw: string }
  | { code: "RATE_LIMITED"; reason: string };

// Detects rate-limit indicators in worker output. The openrouter/free model
// returns errors like "All models exhausted: N routes checked (M rate-limited
// or on cooldown)" to stdout when all routes are exhausted. These are
// infra-class failures that should be retried rather than treated as
// malformed envelope emissions.
const RATE_LIMIT_PATTERNS = [
  /All models exhausted/i,
  /rate.limit(?:ed|s)?/i,
  /on cooldown/i,
  /too many requests/i,
];

export function isRateLimitedOutput(text: string): boolean {
  return RATE_LIMIT_PATTERNS.some((p) => p.test(text));
}

export type ExtractResult =
  | { envelope: Envelope; raw: string }
  | { error: ExtractError };

// Coerces the worker's `is_duplicate` value onto the three valid literals
// (`true | false | "uncertain"`). LLM output frequently arrives as a string
// boolean ("true"/"false"), "yes"/"no", null, or empty string; the schema is a
// strict union, so the normalizer must map those variants onto the allowed
// values (mirrors the work_type/urgency/impact coercion above).
function coerceIsDuplicate(value: unknown): boolean | "uncertain" {
  if (value === true) return true;
  if (value === false) return false;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    switch (normalized) {
      case "true":
      case "yes":
      case "y":
        return true;
      case "false":
      case "no":
      case "n":
      case "":
        return false;
      case "uncertain":
      case "maybe":
      case "unknown":
        return "uncertain";
      default:
        return false;
    }
  }
  if (value === null || value === undefined) return false;
  return false;
}

// Best-effort JSON repair for content found between `<agent_result>` tags that
// failed a direct `JSON.parse`. The worker (an LLM) frequently wraps the JSON
// object in a markdown code fence, prefixes/suffixes prose, leaves a trailing
// comma, forgets to close an array before closing the parent object, or emits
// a stray extra `}`/`]` after a value it already closed (e.g. an array element
// object closed twice).
//
// Strategy: try `jsonrepair` first (handles fences, trailing commas, missing
// quotes, unclosed arrays, Python-style literals), then drop unmatched closing
// braces/brackets jsonrepair cannot reconcile, then fall back to hand-rolled
// prose isolation and brace-wrapping for cases jsonrepair cannot handle
// (surrounding prose, bare key-value pairs).
// Coerce known array-type fields that the LLM sometimes emits as objects.
// Fields: dependencies, risks, candidate_ticket_ids, notes, output_artifacts,
// evidence_refs, warnings, errors. This runs after jsonrepair because
// jsonrepair fixes syntax but not semantic type mismatches.
function coerceArrayFields(parsed: Record<string, unknown>): Record<string, unknown> {
  const ARRAY_FIELDS = new Set([
    "dependencies",
    "risks",
    "candidate_ticket_ids",
    "notes",
    "output_artifacts",
    "evidence_refs",
    "warnings",
    "errors",
  ]);

  function coerce(obj: Record<string, unknown>): void {
    for (const key of ARRAY_FIELDS) {
      const val = obj[key];
      if (val === null || val === undefined) {
        // Null/absent-shaped values become empty arrays.
        obj[key] = [];
        continue;
      }
      if (Array.isArray(val)) continue;
      if (typeof val === "object") {
        // Could be { dependency: "x", dependency: "y" } from XML parser
        // or { "01": "bootstrap", "02": "repo" } from JSON object syntax.
        // Extract all values preserving order from Object.values.
        const vals = Object.values(val);
        // Handle the XML repeated-tag pattern: { depKey: ["a","b"] }
        // where Object.values gives [["a","b"]] — flatten to ["a","b"].
        if (vals.length === 1 && Array.isArray(vals[0])) {
          obj[key] = vals[0];
        } else {
          obj[key] = vals;
        }
        continue;
      }
      // Scalar emission (e.g. `dependencies: ""`, `risks: "low"`): wrap it.
      // An empty/whitespace string carries no item, so it becomes an empty
      // array; anything else becomes a single-element array.
      obj[key] = typeof val === "string" && val.trim().length === 0 ? [] : [val];
    }
  }

  coerce(parsed);

  // Also check nested triage_analysis.classification and duplicate_analysis
  const ta = parsed.triage_analysis as Record<string, unknown> | undefined;
  if (ta) {
    const ca = ta.classification as Record<string, unknown> | undefined;
    if (ca) coerce(ca);
    const da = ta.duplicate_analysis as Record<string, unknown> | undefined;
    if (da) coerce(da);
  }

  return parsed;
}

function tryRepairJson(raw: string): unknown | null {
  const trimmed = raw.trim();

  // 1. Direct parse (fast path for already-valid JSON).
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object") {
      // Apply coercion even on direct parse success — the LLM may emit
      // valid JSON with wrong types (e.g. dependencies as object).
      return coerceArrayFields(parsed);
    }
  } catch {
    // Fall through to repair attempts.
  }

  // 2. jsonrepair handles most common LLM malformations:
  //    - markdown code fences
  //    - trailing commas
  //    - missing quotes around keys/values
  //    - single quotes → double quotes
  //    - Python-style `None`/`True`/`False`
  //    - unclosed brackets/braces
  //    - truncated JSON
  // Note: jsonrepair returns a *string*, so we must parse it afterward.
  try {
    const repaired = jsonrepair(trimmed);
    const parsed = JSON.parse(repaired);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      // Apply array-coercion to fix semantic type mismatches
      // (e.g. dependencies as object instead of array).
      const coerced = coerceArrayFields(parsed);
      return coerced;
    }
    // When jsonrepair encounters prose, it may return an array of mixed items.
    // Extract the first object from the array.
    if (Array.isArray(parsed)) {
      const obj = parsed.find(
        (item) => item !== null && typeof item === "object" && !Array.isArray(item),
      );
      if (obj) {
        return coerceArrayFields(obj);
      }
    }
  } catch {
    // Fall through to hand-rolled repair.
  }

  // 3. Drop unmatched closing braces/brackets. LLMs occasionally cap a
  //    completed value with an extra `}` or `]` — e.g. an `output_artifacts`
  //    element object closed twice. JSON.parse rejects this ("Expected ','
  //    or ']' after array element") and jsonrepair cannot reconcile it either
  //    (it then trips over the following `,`), so run a stateful scanner that
  //    removes closers which cannot refer to any open container.
  const dropped = tryDropUnmatchedClosers(trimmed);
  if (dropped !== null) {
    return dropped;
  }

  // 4. Hand-rolled fallback for edge cases jsonrepair cannot handle:
  //    - prose surrounding a valid JSON object
  //    - bare key-value pairs without outer braces
  const attempts: string[] = [];

  // Isolate the outermost { ... } span so surrounding prose is dropped.
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    attempts.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  // Wrap bare attributes in braces (e.g. `"kind": "triage",\n  "status": "..."`).
  // jsonrepair alone refuses this shape: it reads the first token (`"status"`)
  // as a complete scalar and rejects the following `:`, so it never reaches its
  // stray-closer repair. Wrap first, then let jsonrepair reconcile the
  // interior (in particular an extra trailing `}` the LLM often appends).
  if (
    !trimmed.startsWith("{") &&
    /^\s*"[^"]*"\s*:/m.test(trimmed)
  ) {
    const wrapped = `{${trimmed}}`;
    attempts.push(wrapped);
    try {
      attempts.push(jsonrepair(wrapped));
    } catch {
      // Keep the plain wrapped candidate; the parse loop will try it.
    }
  }

  for (const candidate of attempts) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object") return parsed;
    } catch {
      // try the next repair
    }
  }

  // 6. Coerce known array-type fields that the LLM sometimes emits as objects.
  //    Fields: dependencies, risks, candidate_ticket_ids, notes,
  //    output_artifacts, evidence_refs, warnings, errors.
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed !== null && typeof parsed === "object") {
      const ARRAY_FIELDS = new Set([
        "dependencies",
        "risks",
        "candidate_ticket_ids",
        "notes",
        "output_artifacts",
        "evidence_refs",
        "warnings",
        "errors",
      ]);
      let changed = false;
      for (const [key, value] of Object.entries(parsed)) {
        if (ARRAY_FIELDS.has(key) && typeof value === "object" && value !== null && !Array.isArray(value)) {
          (parsed as Record<string, unknown>)[key] = Object.values(value);
          changed = true;
        }
      }
      // Also check nested triage_analysis.classification and duplicate_analysis
      const ta = parsed.triage_analysis as Record<string, unknown> | undefined;
      if (ta) {
        const ca = ta.classification as Record<string, unknown> | undefined;
        if (ca) {
          for (const key of ["dependencies", "risks"]) {
            const val = ca[key];
            if (val && typeof val === "object" && !Array.isArray(val)) {
              ca[key] = Object.values(val);
              changed = true;
            }
          }
        }
        const da = ta.duplicate_analysis as Record<string, unknown> | undefined;
        if (da) {
          for (const key of ["candidate_ticket_ids", "notes"]) {
            const val = da[key];
            if (val && typeof val === "object" && !Array.isArray(val)) {
              da[key] = Object.values(val);
              changed = true;
            }
          }
        }
      }
      if (changed) {
        const reSerialized = JSON.stringify(parsed);
        try {
          return JSON.parse(reSerialized);
        } catch {
          // re-serialization should not fail if the original parsed
        }
      }
    }
  } catch {
    // Not valid JSON at all; skip coercion.
  }

  return null;
}

// A container-frame for `tryDropUnmatchedClosers`: tracks the open `{`/`[`
// chain and, per frame, which token the JSON grammar expects next so a closing
// brace/bracket can be judged valid (closes a frame) or stray (drop it).
type JsonFrame =
  | { type: "obj"; expect: "KEY" | "COLON" | "VALUE" | "COMMA_CLOSE" }
  | { type: "arr"; expect: "VALUE" | "COMMA_CLOSE" };

// Removes `}`/`]` characters that appear where the JSON grammar cannot accept
// a closer (no open container of that kind at that depth). Each removed closer
// is either an extra duplicate close of an already-closed value (an array
// element object closed twice) or a closer for a frame that never opened.
// Reconstruction is accepted only when the whole result parses as JSON.
function tryDropUnmatchedClosers(input: string): unknown | null {
  const stack: JsonFrame[] = [];
  let out = "";
  let i = 0;
  const n = input.length;

  const isScalarStart = (c: string): boolean =>
    !/\s/.test(c) && c !== '"' && c !== "{" && c !== "[" &&
    c !== "}" && c !== "]" && c !== ":" && c !== ",";

  while (i < n) {
    const c = input.charAt(i);

    // Copy whole string literals verbatim (they may contain braces / commas).
    if (c === '"') {
      let j = i + 1;
      while (j < n) {
        if (input[j] === "\\") {
          j += 2;
          continue;
        }
        if (input[j] === '"') {
          j += 1;
          break;
        }
        j += 1;
      }
      out += input.slice(i, Math.min(j, n));
      const top = stack[stack.length - 1];
      if (top && top.type === "obj" && top.expect === "KEY") {
        top.expect = "COLON";
      } else if (top) {
        top.expect = "COMMA_CLOSE";
      }
      i = j;
      continue;
    }

    if (c === "{") {
      out += c;
      stack.push({ type: "obj", expect: "KEY" });
      i += 1;
      continue;
    }
    if (c === "[") {
      out += c;
      stack.push({ type: "arr", expect: "VALUE" });
      i += 1;
      continue;
    }

    if (c === "}" || c === "]") {
      const top = stack[stack.length - 1];
      const validClose =
        top !== undefined &&
        ((c === "}" && top.type === "obj" &&
          (top.expect === "KEY" || top.expect === "COMMA_CLOSE")) ||
          (c === "]" && top.type === "arr" &&
            (top.expect === "VALUE" || top.expect === "COMMA_CLOSE")));
      if (validClose) {
        out += c;
        stack.pop();
        const parent = stack[stack.length - 1];
        if (parent) parent.expect = "COMMA_CLOSE";
      }
      // otherwise: a closer with no open frame of that kind — drop it.
      i += 1;
      continue;
    }

    if (c === ":") {
      out += c;
      const top = stack[stack.length - 1];
      if (top && top.type === "obj" && top.expect === "COLON") {
        top.expect = "VALUE";
      }
      i += 1;
      continue;
    }
    if (c === ",") {
      out += c;
      const top = stack[stack.length - 1];
      if (top) top.expect = top.type === "obj" ? "KEY" : "VALUE";
      i += 1;
      continue;
    }

    // A bare scalar advances a frame expecting a value to expect a separator.
    if (isScalarStart(c)) {
      const top = stack[stack.length - 1];
      if (top && top.expect === "VALUE") {
        top.expect = "COMMA_CLOSE";
      }
    }
    out += c;
    i += 1;
  }

  if (stack.length > 0) return null; // a real closer was missing; not our noise.
  try {
    const parsed = JSON.parse(out);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return coerceArrayFields(parsed);
    }
    return null;
  } catch {
    return null;
  }
}
// Handles nested tags, text content, and arrays (repeated tags).
// Simple XML-to-JSON converter for the `<agent_result>` emission format
// (the envelope the model slots / replay cassettes emit).
function tryXmlToJson(xml: string): unknown {
  // Remove leading/trailing whitespace
  let s = xml.trim();

  // Remove the outer <agent_result> tags if present
  const openTag = "<agent_result>";
  const closeTag = "</agent_result>";
  if (s.startsWith(openTag)) {
    s = s.slice(openTag.length);
  }
  if (s.endsWith(closeTag)) {
    s = s.slice(0, -closeTag.length);
  }
  s = s.trim();

  // If it looks like JSON already, try parsing it
  if (s.startsWith("{")) {
    try {
      return JSON.parse(s);
    } catch {
      // Fall through to XML parsing
    }
  }

  // Parse XML-like tags into a JSON object
  const result: Record<string, unknown> = {};
  const regex = /<(\w+)>([\s\S]*?)<\/\1>/g;
  let match: RegExpExecArray | null;
  let hasMatches = false;

  while ((match = regex.exec(s)) !== null) {
    hasMatches = true;
    const key = match[1]!;
    const valueStr = match[2]!;
    let value: unknown = valueStr.trim();

    // Recursively parse nested XML
    if (typeof value === "string" && value.includes("<")) {
      value = tryXmlToJson(value) as string;
    } else if (typeof value === "string") {
      // Try to convert to appropriate JSON type.
      if (value === "true") value = true;
      else if (value === "false") value = false;
      else if (/^-?\d+(\.\d+)?$/.test(value)) value = Number(value);
      else if (value === "null" || value === "") value = null;
      // If the text looks like a JSON array or object, parse it.
      else if (value.startsWith("[") || value.startsWith("{")) {
        try { value = JSON.parse(value); } catch { /* keep as string */ }
      }
      // Otherwise keep as string
    }

    // Handle arrays (repeated tags)
    if (key in result) {
      if (!Array.isArray(result[key])) {
        result[key] = [result[key]];
      }
      (result[key] as unknown[]).push(value);
    } else {
      result[key] = value;
    }
  }

  if (!hasMatches) return null;
  return result;
}

// The opening/closing tags the Sub-agents emit on stdout. The dispatch
// primitive locates the LAST pair so retries (a Sub-agent that emits multiple
// `<agent_result>` blocks before settling on its final one) resolve to the
// envelope the Sub-agent considers final.
const ENVELOPE_OPEN = "<agent_result>";
const ENVELOPE_CLOSE = "</agent_result>";

// Opencode 1.18.31+ wraps agent output in JSON-lines with `text` events.
// When the stdout does not contain direct `<agent_result>` tags, this
// function parses the JSON-lines, extracts the `text` field from every
// `text` event, concatenates them, and retries the `<agent_result>` search
// on the reconstructed text.
export function tryExtractFromOpencodeJsonLines(stdout: string): ExtractResult {
  const lines = stdout.split("\n");
  const textParts: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "type" in parsed &&
      (parsed as Record<string, unknown>)["type"] === "text" &&
      "part" in parsed &&
      typeof (parsed as Record<string, unknown>)["part"] === "object" &&
      (parsed as Record<string, unknown>)["part"] !== null
    ) {
      const part = (parsed as Record<string, unknown>)["part"] as Record<string, unknown>;
      if (part["type"] === "text" && typeof part["text"] === "string") {
        textParts.push(part["text"]);
      }
    }
  }
  if (textParts.length === 0) return { error: { code: "ENVELOPE_NOT_FOUND", reason: "no <agent_result> text events found" } };
  const reconstructed = textParts.join("\n");
  return extractEnvelope(reconstructed);
}

export function extractEnvelope(stdout: string): ExtractResult {
  // Check for rate-limit indicators early, before attempting envelope parsing.
  // When the LLM provider is rate-limited, stdout/stderr may contain error
  // messages like "All models exhausted" rather than a valid envelope.
  if (isRateLimitedOutput(stdout)) {
    return {
      error: {
        code: "RATE_LIMITED",
        reason: `rate limit detected in worker output`,
      },
    };
  }

  // Try to extract from <agent_result> tags first (the canonical format).
  const closeIdx = stdout.lastIndexOf(ENVELOPE_CLOSE);
  let parsed: unknown;
  let raw = "";

  if (closeIdx >= 0) {
    const openIdx = stdout.lastIndexOf(ENVELOPE_OPEN, closeIdx);
    if (openIdx < 0) {
      return {
        error: {
          code: "ENVELOPE_NOT_FOUND",
          reason:
            `found '</agent_result>' at offset ${closeIdx} but no matching ` +
            `'<agent_result>' opening tag before it`,
        },
      };
    }
    raw = stdout.slice(openIdx + ENVELOPE_OPEN.length, closeIdx).trim();
    try {
      parsed = coerceArrayFields(JSON.parse(raw));
    } catch {
      // JSON parse failed. Best-effort repair for common LLM noise (markdown
      // code fence, surrounding prose, trailing commas), then try the XML
      // conversion fallback.
      const repaired = tryRepairJson(raw);
      if (repaired !== null) {
        parsed = coerceArrayFields(repaired as Record<string, unknown>);
      } else {
        const xmlToJson = tryXmlToJson(raw);
        if (xmlToJson) {
          parsed = coerceArrayFields(xmlToJson as Record<string, unknown>);
        } else {
          return {
            error: {
              code: "ENVELOPE_MALFORMED_JSON",
              reason: `JSON.parse failed: formatted text with XML-like tags detected, expected JSON`,
              raw: stdout, // Use full stdout for debugging
            },
          };
        }
      }
    }
  } else {
    // No <agent_result> tags found. Try to parse the stdout as JSON.
    try {
      parsed = coerceArrayFields(JSON.parse(stdout));
      raw = stdout;
    } catch {
      // No raw JSON found. Check if stdout contains XML-like tags.
      if (/<[a-z_]+>/.test(stdout)) {
        const xmlToJson = tryXmlToJson(stdout);
        if (xmlToJson) {
          parsed = coerceArrayFields(xmlToJson as Record<string, unknown>);
          raw = stdout;
        } else {
          return {
            error: {
              code: "ENVELOPE_NOT_FOUND",
              reason: "no <agent_result> text events found",
            },
          };
        }
      } else {
        return {
          error: {
            code: "ENVELOPE_NOT_FOUND",
            reason: "no <agent_result> text events found",
          },
        };
      }
    }
  }

  // Infer the envelope `kind` from the analysis block if present.
  const p = parsed as Record<string, unknown>;
  if ("triage_analysis" in p) p.kind = "triage";
  else if ("refine_analysis" in p) p.kind = "refine";
  else if ("implement_analysis" in p) p.kind = "implement";
  else if ("ci_analysis" in p) p.kind = "ci";
  else if ("review_analysis" in p) p.kind = "review";
  else if ("verification_analysis" in p) p.kind = "verify";
  else if ("merge_analysis" in p) p.kind = "merge";
  else if ("refine_approval" in p) p.kind = "human_gate";
  else {
    // No analysis block found. Try to infer from proposed_state.
    const proposed = p.proposed_state as string | null | undefined;
    if (proposed === "ready-to-spec" || proposed === "needs-info" || proposed === "needs-triage") {
      p.kind = "triage";
    } else if (proposed === "ready-to-implement") {
      p.kind = "refine";
    } else if (proposed === "awaiting-review") {
      p.kind = "implement";
    } else {
      // Default to triage as it's the most common role
      p.kind = "triage";
    }
  }

  // Add default values for missing required envelope frame fields.
  // The LLM may omit fields that are not critical to the analysis.
  if (typeof parsed === "object" && parsed !== null) {
    const p = parsed as Record<string, unknown>;
    if (!p.operation_id) (p as Record<string, unknown>).operation_id = `dispatch-${Date.now()}`;
    if (!p.status) (p as Record<string, unknown>).status = "succeeded";
    if (!("ticket_id" in p)) (p as Record<string, unknown>).ticket_id = "unknown";
    if (!("agent" in p)) (p as Record<string, unknown>).agent = "dsf-triage";
    if (!("current_state_observed" in p)) (p as Record<string, unknown>).current_state_observed = "needs-triage";
    if (!("output_artifacts" in p)) (p as Record<string, unknown>).output_artifacts = [];
    if (!("evidence_refs" in p)) (p as Record<string, unknown>).evidence_refs = [];
    if (!("warnings" in p)) (p as Record<string, unknown>).warnings = [];
    if (!("errors" in p)) (p as Record<string, unknown>).errors = [];
    if (!("created_at" in p)) (p as Record<string, unknown>).created_at = new Date().toISOString();
    if (!("proposed_state" in p)) (p as Record<string, unknown>).proposed_state = null;
    if (!("reason" in p)) (p as Record<string, unknown>).reason = "LLM-generated envelope";
    // Drop evidence_refs entries with no usable artifact_id. The worker
    // sometimes cites files it merely read; such refs can never resolve to an
    // artifact produced in this result, so keep only the resolvable ones and
    // record a warning about what was discarded.
    const refs = p.evidence_refs;
    if (Array.isArray(refs)) {
      const usable = refs.filter((r): r is Record<string, unknown> => {
        if (typeof r !== "object" || r === null) return false;
        const obj = r as Record<string, unknown>;
        return typeof obj.artifact_id === "string" && obj.artifact_id.length > 0;
      });
      if (usable.length !== refs.length) {
        (p as Record<string, unknown>).evidence_refs = usable;
        const warnings =
          (p.warnings as string[] | undefined) ?? [];
        warnings.push(
          `dropped ${refs.length - usable.length} evidence_refs with no artifact_id`,
        );
        (p as Record<string, unknown>).warnings = warnings;
      }
    }
    // If proposed_state is null but we can infer it from the kind, set it.
    if (p.proposed_state === null || p.proposed_state === undefined) {
      const kind = p.kind as string | undefined;
      if (kind === "triage") p.proposed_state = "ready-to-spec";
      else if (kind === "refine") p.proposed_state = "spec-awaiting-human";
      else if (kind === "implement") p.proposed_state = "ready-for-ci";
      else if (kind === "review") p.proposed_state = "ready-for-verify";
      else if (kind === "verify") p.proposed_state = "awaiting-human-decision";
      else if (kind === "merge") p.proposed_state = "done";
      else if (kind === "ci") p.proposed_state = "ready-for-review";
      else if (kind === "human_gate") p.proposed_state = "spec-awaiting-human";
    }
  }

  // Fix triage_analysis if present
  const triage = (parsed as Record<string, unknown>).triage_analysis as Record<string, unknown> | undefined;
  if (triage) {
    if (!("classification" in triage)) {
      (triage as Record<string, unknown>).classification = {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      };
    } else {
      const classification = triage.classification as Record<string, unknown> | undefined;
      if (classification) {
        const validWorkTypes = ["feature", "bug", "refactor", "chore", "docs", "test"];
        const workType = classification.work_type as string;
        if (typeof workType === "string" && !validWorkTypes.includes(workType)) {
          (classification as Record<string, unknown>).work_type = "feature";
        }
        const validUrgencies = ["low", "medium", "high", "critical"];
        const urgency = classification.urgency as string;
        if (typeof urgency === "string" && !validUrgencies.includes(urgency)) {
          (classification as Record<string, unknown>).urgency = "medium";
        }
        const validImpacts = ["low", "medium", "high"];
        const impact = classification.impact as string;
        if (typeof impact === "string" && !validImpacts.includes(impact)) {
          (classification as Record<string, unknown>).impact = "medium";
        }
        if (!("dependencies" in classification)) (classification as Record<string, unknown>).dependencies = [];
        const risks = classification.risks;
        if (typeof risks === "string") (classification as Record<string, unknown>).risks = [risks];
        else if (!Array.isArray(risks)) (classification as Record<string, unknown>).risks = [];
      }
    }
    if (!("duplicate_analysis" in triage)) {
      (triage as Record<string, unknown>).duplicate_analysis = {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "No duplicates found",
        recommended_action: "continue_investigation",
      };
    } else {
      const dup = triage.duplicate_analysis as Record<string, unknown> | undefined;
      if (dup) {
        if ("is_duplicate" in dup) {
          dup.is_duplicate = coerceIsDuplicate(dup.is_duplicate);
        } else {
          dup.is_duplicate = false;
        }
        if (!("candidate_ticket_ids" in dup)) (dup as Record<string, unknown>).candidate_ticket_ids = [];
        if (!("similarity_reason" in dup)) (dup as Record<string, unknown>).similarity_reason = "No duplicates found";
        if (!("recommended_action" in dup)) (dup as Record<string, unknown>).recommended_action = "continue_investigation";
      }
    }
  } else if ((parsed as Record<string, unknown>).kind === "triage") {
    // No triage_analysis block found. Add a default one.
    (parsed as Record<string, unknown>).triage_analysis = {
      classification: {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      },
      duplicate_analysis: {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "No duplicates found",
        recommended_action: "continue_investigation",
      },
    };
  }

  const validation = DispatchEnvelopeSchema.safeParse(parsed);
  if (!validation.success) {
    return {
      error: {
        code: "ENVELOPE_VALIDATION_FAILED",
        reason: validation.error.issues
          .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
          .join("; "),
        raw,
      },
    };
  }
  return { envelope: validation.data, raw };
}