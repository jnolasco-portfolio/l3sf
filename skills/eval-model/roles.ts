// Role metadata for the eval-model tool. The tool imports every role contract
// from L3SF's own source — `RoleTooling` from each `skills/l3sf-<role>/schemas.ts`,
// the bundled prompt files from `lib/engine/langgraph/prompts/`, the tool
// input schemas from `lib/engine/seams/tools.ts`, and the typed envelope
// schemas from `lib/engine/envelope_impl/schemas.ts` — so the probe matrix can
// never drift from what production actually binds. This table only adds the
// eval-specific facets: which prompt file, the forced-tool for grammar
// probing, and (triage) the verbatim-quote slot.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { RoleName } from "./schemas.ts";

import { RoleTooling as TriageTooling } from "../l3sf-triage/schemas.ts";
import { RoleTooling as RefineTooling } from "../l3sf-refine/schemas.ts";
import { RoleTooling as ImplementTooling } from "../l3sf-implement/schemas.ts";
import { RoleTooling as ReviewTooling } from "../l3sf-review/schemas.ts";
import { RoleTooling as VerifyTooling } from "../l3sf-verify/schemas.ts";

import {
  RoleEnvelopeSchema,
} from "../../lib/engine/envelope_impl/schemas.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";
import { parseModelId } from "../../lib/ai/provider.ts";
import type { z } from "../../lib/zod.ts";

export interface RoleMeta {
  readonly role: RoleName;
  // Tool surface the role subgraph binds (imported, never duplicated).
  readonly tools: readonly ToolName[];
  // Bundled role prompt filename under lib/engine/langgraph/prompts/.
  readonly promptFile: string;
  // Flat per-role envelope schema the parse phase of the runtime parses against
  // (ADR-0026) — the terminal shape every role probe checks.
  readonly envelopeSchema: z.ZodType;
  // Name of the tool whose call the grammar probe forces (every role's
  // procedure starts with read_file on the ticket path).
  readonly forcedTool: ToolName;
  // Triage only: the verbatim-quote slot the orchestrator's body_quote guard
  // validates against the read_file output. `null` for every other role.
  readonly quoteSlot: "triage_analysis.body_quote" | null;
}

export const ROLE_META: Readonly<Record<RoleName, RoleMeta>> = {
  triage: {
    role: "triage",
    tools: TriageTooling.tools,
    promptFile: "l3sf-triage.md",
    envelopeSchema: RoleEnvelopeSchema.triage,
    forcedTool: "read_file",
    quoteSlot: "triage_analysis.body_quote",
  },
  refine: {
    role: "refine",
    tools: RefineTooling.tools,
    promptFile: "l3sf-refine.md",
    envelopeSchema: RoleEnvelopeSchema.refine,
    forcedTool: "read_file",
    quoteSlot: null,
  },
  implement: {
    role: "implement",
    tools: ImplementTooling.tools,
    promptFile: "l3sf-implement.md",
    envelopeSchema: RoleEnvelopeSchema.implement,
    forcedTool: "read_file",
    quoteSlot: null,
  },
  review: {
    role: "review",
    tools: ReviewTooling.tools,
    promptFile: "l3sf-review.md",
    envelopeSchema: RoleEnvelopeSchema.review,
    forcedTool: "read_file",
    quoteSlot: null,
  },
  verify: {
    role: "verify",
    tools: VerifyTooling.tools,
    promptFile: "l3sf-verify.md",
    envelopeSchema: RoleEnvelopeSchema.verify,
    forcedTool: "read_file",
    quoteSlot: null,
  },
};

// Splits a L3SF model id (`provider/<id>`) into its provider and the id the
// provider adapter actually sends on the wire. Reuses L3SF's own `parseModelId`
// so the eval tool stays in lockstep with `lib/ai/provider.ts`: a bare id (no
// `/`) resolves to the default provider, and the wire model is everything
// after the first slash. The eval tool speaks the OpenAI-compatible
// chat/completions wire, so `provider` is validated by the caller.
export function toWireModel(l3sfModelId: string): { provider: string; model: string } {
  const { provider, modelId } = parseModelId(l3sfModelId);
  return { provider, model: modelId };
}

// The repo root the eval-model tool ships inside. L3SF_HOME wins when set
// (installed / symlinked layout); otherwise the tool resolves from its own
// file location — `<L3SF_HOME>/skills/eval-model/roles.ts` → `<L3SF_HOME>`.
export function l3sfHomeRoot(): string {
  const envHome = process.env["L3SF_HOME"];
  if (typeof envHome === "string" && envHome.trim().length > 0) {
    return resolve(envHome);
  }
  const thisFile = fileURLToPath(import.meta.url);
  return resolve(dirname(thisFile), "..", "..");
}

// Reads the bundled role prompt exactly as the dispatch primitive does:
// the full file content, YAML frontmatter included (renderPrompt in
// lib/engine/dispatch.ts concatenates the raw file with the context block).
export function readRolePrompt(role: RoleName): string {
  const meta = ROLE_META[role];
  const root = l3sfHomeRoot();
  const candidate = resolve(root, "lib", "engine", "langgraph", "prompts", meta.promptFile);
  try {
    return readFileSync(candidate, "utf8");
  } catch {
    throw new Error(
      `eval-model: role prompt '${meta.promptFile}' not found at '${candidate}' ` +
        `(resolved L3SF home: '${root}')`,
    );
  }
}

// Default ticket body when `--ticket` is not given. Mirrors the real intake
// fixture used during the model assessments (commit 96bc207) so probes are
// reproducible without a target repo.
export const DEFAULT_TICKET_BODY =
  "Status: needs-triage\n\n" +
  "# Add a greeting endpoint\n\n" +
  "Return a canned greeting from GET /greeting.\n";

// The probe's ticket_path. A fictional path when no real ticket is supplied;
// the read_file stub matches on this exact string.
export function probeTicketPath(ticketPath: string | undefined): string {
  return ticketPath ?? "/eval/sample-ticket.md";
}

// Role-parameterized tool-phase user prompt. The triage variant is the exact
// payload that reliably drove read_file → envelope during the Ornith-35B
// assessment; other roles get the same scaffold with their own context lines.
export function buildProbePrompt(role: RoleName, ticketPath: string): string {
  // H3 (not H2) for the same reason `lib/engine/verbs/dispatch.ts`
  // names these dividers — see ticket 03. The eval probe scaffold
  // mirrors the dispatcher shape so a route evaluation probes what
  // production actually sends.
  const base =
    "### Context (rendered by l3sf dispatch)\n\n" +
    `- ticket_path: ${ticketPath}\n` +
    "- feature_slug: eval-model\n" +
    "- current_state: needs-triage\n\n" +
    "### Audit tail (most recent first)\n\n(no prior audit events)\n\n";
  if (role === "triage") {
    return (
      base +
      "Step 1 (precondition): call read_file on the ticket_path from your context. " +
      "You may not classify or quote until you have read the body.\n" +
      "Step 2: classify per the role procedure; fill classification + duplicate_analysis.\n" +
      "Step 3: triage_analysis.body_quote MUST be a verbatim substring (min 16 chars) of " +
      "what read_file returned. Never paraphrase or invent content.\n" +
      "Step 4: return your final typed envelope object.\n\n" +
      'CRITICAL: proposed_state must be exactly one of: "needs-info", "ready-to-spec", ' +
      'or "wontfix". Never return an empty string.'
    );
  }
  return (
    base +
    `Step 1 (precondition): call read_file on the ticket_path from your context. ` +
    `You may not classify or emit until you have read the body.\n` +
    `Step 2: follow the role procedure above for ${role}.\n` +
    `Step 3: return your final typed envelope object (kind: "${role}"), and fill ` +
    `the ${role}_analysis field per the procedure.`
  );
}