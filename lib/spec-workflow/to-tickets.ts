// `dsf_to_tickets` bridge implementation (ticket 02 of the off-engine spec
// workflow bridge; see
// `/home/jnolasco/.opencode/plan/off-engine-spec-workflow-bridge.md`).
//
// Reads `.scratch/<feature>/spec.md`, parses the `## Functional Requirements`
// and `## User Stories` sections (each FR or story becomes a candidate
// ticket), and writes one upstream-shape ticket per item at
// `.scratch/<feature>/issues/NN-<slug>.md`, numbered from `01`, with
// `**Status:** needs-triage`, `**Source:** <spec.md>`, a body excerpt from
// the parent spec, and `## Audit` empty. The slicing heuristic mirrors the
// upstream `dsf-to-tickets` shape (ADR-0018 thin-ticket-source-pointer).
//
// Why this lives in the bridge and not in the engine: the engine's
// `dsf-to-tickets` skill (`skills/dsf-to-tickets/`) runs in `dsf tui` or
// `dsf run --prompt`; the off-engine path (opencode against a target repo,
// no `skill_run`) needs a parallel surface. The bridge mirrors the engine's
// slicing shape so the resulting tickets parse under `dsf intake` on the
// next `dsf run --prompt` and re-enter the canonical pipeline.
import { writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";

import type { Workspace } from "../engine/seams/workspace.ts";
import { WorkspaceEscapeError } from "../engine/seams/workspace/local.ts";
import { parseRefineSpec } from "../refine-spec.ts";
import type { SpecElement } from "../refine-analysis.ts";
import {
  extractResolvedLibrariesFromSpec,
  formatResolvedLibrariesValue,
  parseAcceptanceCriteriaFromSpec,
  researchProvenanceFromSpec,
} from "../ticket-file.ts";
import type { ParsedAcceptanceCriterion } from "../ticket-file.ts";

export interface RunToTicketsParams {
  readonly feature: string;
  readonly workspace: Workspace;
}

export interface ToTicketsResult {
  readonly issue_paths: readonly string[];
  readonly count: number;
}

// Typed errors the MCP bridge's `callTool` switch maps to JSON-RPC codes.

export class SpecNotFoundError extends Error {
  readonly specPath: string;
  constructor(specPath: string) {
    super(
      `spec.md not found at '${specPath}'. Run dsf_refine first to produce ` +
        `the durable spec, then re-run dsf_to_tickets.`,
    );
    this.name = "SpecNotFoundError";
    this.specPath = specPath;
  }
}

// One candidate ticket — extracted from a single bullet / item in either the
// `## Functional Requirements` or `## User Stories` section.
export interface CandidateItem {
  readonly element: SpecElement;
  readonly ordinal: number; // ordinal within the section
  readonly title: string;
  readonly body: string; // the parent section body for context / excerpt
}

// Walks the bullet items under `## Functional Requirements` and
// `## User Stories` in document order. The engine's `dsf-to-tickets`
// skill uses the same two-section heuristic (FRs first, then stories).
function extractCandidateItems(specContent: string): CandidateItem[] {
  const parsed = parseRefineSpec(specContent);
  if (!parsed.ok) {
    throw new Error(`spec.md failed to parse: ${parsed.issues.map((i) => i.message).join("; ")}`);
  }
  // The parser gives us back `sections: SpecElement[]` in document order;
  // for each one we want only the FRs and User Stories.
  const headingPattern = /^##\s+(.+?)\s*$/gm;
  const headings: Array<{ element: SpecElement | null; start: number; end: number }> = [];
  for (const match of specContent.matchAll(headingPattern)) {
    const name = (match[1] ?? "").trim().toLowerCase();
    const matchStart = match.index ?? 0;
    headings.push({
      element: name === "functional requirements"
        ? "functional_requirements"
        : name === "user stories"
          ? "user_stories"
          : null,
      start: matchStart,
      end: matchStart + match[0].length,
    });
  }
  // Recover the end of each heading body: it's the start of the next heading.
  const candidates: CandidateItem[] = [];
  for (let i = 0; i < headings.length; i += 1) {
    const heading = headings[i]!;
    if (heading.element === null) continue;
    const bodyStart = heading.end;
    const bodyEnd = i + 1 < headings.length ? headings[i + 1]!.start : specContent.length;
    const body = specContent.slice(bodyStart, bodyEnd).trim();
    // Numbered list items get parsed as `1. ...`, `2. ...`; bullets as
    // `- ...`. The engine's `dsf-to-tickets` accepts both shapes.
    const itemPattern = /^\s*(?:[-*]|\d+\.)\s+(.+?)\s*$/gm;
    let ordinal = 0;
    for (const match of body.matchAll(itemPattern)) {
      const title = (match[1] ?? "").trim();
      if (title.length === 0) continue;
      ordinal += 1;
      candidates.push({
        element: heading.element,
        ordinal,
        title,
        body,
      });
    }
  }
  return candidates;
}

// Strips a trailing period and lowercases for a stable filename slug.
function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "untitled";
}

// Renders one upstream-shape ticket. The shape mirrors the engine's
// `dsf-to-tickets` output: plain `Status: needs-triage`, `**Source:**` pointer,
// body excerpt, empty `## Audit` anchor. The AC checklist is lifted from the
// parent spec's `## Testable Acceptance Criteria` (ADR-0018 Y-shape).
//
// ADR-0014 (per-AC provenance markers) and the ticket body schema: the
// body checklist is a render of `spec.md ## Testable Acceptance Criteria`,
// not a separate source. The canonical parser
// `parseAcceptanceCriteriaFromSpec` is reused so the writer cannot drift
// from the engine's checklist projection: each active AC becomes
// `- [ ] <cleanText>` in source order, with the inline `_(lifted)_` /
// `_(refined)_` / `_(appended)_` / `_(lifted-from-source)_` markers
// stripped (`_(dropped)_` items never enter the active list). This is the
// exact projection `renderAcceptanceChecklist` produces
// (`lib/ticket-file.ts`), so the bridge and the engine cannot disagree on
// the checklist. A bridge that prefixed its own `AC<n>:` ordinal doubled a
// label the spec already carried and diverged from the engine, whose T06
// render would then rewrite the lines anyway (QA r3, Bug 03).
// When the spec has no AC section (or no active ACs), the checklist field
// is omitted entirely — no `- [ ]` placeholder is written.
export function renderTicket(args: {
  nn: string;
  feature: string;
  specPath: string;
  item: CandidateItem;
  // Parent spec content used to lift the AC checklist.
  specContent: string;
  // When provided, only criteria belonging to this group id are included
  // in the checklist. The ticket's title/"What to build"/lifted excerpt will
  // name the group's requirement (heading) instead of the FR/story title.
  groupId?: string | null;
}): string {
  const sectionName = args.item.element === "functional_requirements"
    ? "Functional Requirements"
    : "User Stories";
  // Lift AC items via the same parser the engine uses
  // (`lib/ticket-file.ts:parseAcceptanceCriteriaFromSpec`). The parser
  // returns the active and dropped lists separately; we only emit the
  // active list into the body checklist, verbatim — no added ordinal.
  const parsedAc = parseAcceptanceCriteriaFromSpec(args.specContent);

  // Filter to group criteria if groupId is provided.
  let effectiveActive: readonly ParsedAcceptanceCriterion[];
  let displayTitle: string;
  if (args.groupId) {
    const group = parsedAc.groups.find((g) => g.id === args.groupId);
    if (group !== undefined) {
      effectiveActive = group.active;
      displayTitle = group.heading;
    } else {
      // Invalid group id: fall back to full active list and use item title.
      effectiveActive = parsedAc.active;
      displayTitle = args.item.title || "Group";
    }
  } else {
    effectiveActive = parsedAc.active;
    displayTitle = args.item.title;
  }
  const acLines: string[] = effectiveActive.map(
    (c) => `- [ ] ${c.cleanText}`,
  );
  const lines: string[] = [];
  lines.push(`# ${args.nn}: ${displayTitle}`);
  lines.push("");
  lines.push(`**What to build:** ${displayTitle}`);
  lines.push("");
  lines.push("**Source:** " + args.specPath);
  // Provenance is derived from the spec the tickets were lifted from, using
  // the engine's own readers, so the bridge cannot contradict it. The bridge
  // previously hardcoded `context7=0, web_search=0, anchors=0` and
  // `**Resolved Libraries:** none` regardless of the spec, while the spec
  // recorded the real counts; the first T06 re-render then rewrote the line
  // (QA r3, Bug 05). Omitting a line the bridge cannot derive keeps the
  // ticket honest and makes the first re-render a no-op.
  const research = researchProvenanceFromSpec(args.specContent);
  if (research !== null) {
    lines.push(`**Research:** ${research}`);
  }
  const librariesValue = formatResolvedLibrariesValue(
    extractResolvedLibrariesFromSpec(args.specContent),
  );
  if (librariesValue !== null) {
    lines.push(`**Resolved Libraries:** ${librariesValue}`);
  }
  lines.push(`**Applicable ADRs:** ADR-0001, ADR-0018, ADR-0020`);
  // Group pointer: when the spec has groups, each ticket names its group so
  // downstream consumers (T06 render, verify role) can scope to the right
  // criteria. A ticket without a pointer falls back to the full list.
  if (args.groupId) {
    lines.push(`**Acceptance criteria:** ${args.groupId}`);
  }
  lines.push("**Blocked by:** None (can start immediately)");
  lines.push("");
  lines.push("Status: needs-triage");
  if (acLines.length > 0) {
    lines.push("");
    for (const ac of acLines) lines.push(ac);
  }
  lines.push("");
  lines.push(`Lifted from parent spec ${args.specPath} \`## ${sectionName}\` (item ${args.item.ordinal}):`);
  lines.push("");
  lines.push("> " + args.item.title);
  lines.push("");
  lines.push("## Audit");
  lines.push("");
  return lines.join("\n");
}

async function readSpecContent(workspace: Workspace, specPath: string): Promise<string> {
  try {
    return await workspace.readFile(specPath);
  } catch (err) {
    if (err instanceof WorkspaceEscapeError) throw err;
    throw new SpecNotFoundError(specPath);
  }
}

// Re-running `runToTickets` over an existing `issues/` is deterministic:
// we always re-number from `01` based on the canonical candidate order
// (FRs first, then stories, both in document order). The slash command
// overwrites any existing ticket file at the same path, so a stale
// `04-...` ticket does not become `05-...` if a new candidate lands at
// ordinal 4.
async function writeTickets(args: {
  workspace: Workspace;
  feature: string;
  specPath: string;
  specContent: string;
  candidates: readonly CandidateItem[];
}): Promise<string[]> {
  const issuesDir = join(args.workspace.path, ".scratch", args.feature, "issues");
  await mkdir(issuesDir, { recursive: true });
  const written: string[] = [];
  for (let i = 0; i < args.candidates.length; i += 1) {
    const candidate = args.candidates[i]!;
    const nn = String(i + 1).padStart(2, "0");
    const filename = `${nn}-${slugify(candidate.title)}.md`;
    const relPath = join(".scratch", args.feature, "issues", filename);
    const absPath = join(issuesDir, filename);
    const root = args.workspace.path;
    const normalized = resolve(absPath);
    const rootPrefix = root.endsWith("/") ? root : `${root}/`;
    if (normalized !== root && !normalized.startsWith(rootPrefix)) {
      throw new WorkspaceEscapeError(relPath, root);
    }
    const content = renderTicket({
      nn,
      feature: args.feature,
      specPath: args.specPath,
      item: candidate,
      specContent: args.specContent,
    });
    await writeFile(absPath, content, "utf8");
    written.push(relPath);
  }
  return written;
}

export async function runToTickets(params: RunToTicketsParams): Promise<ToTicketsResult> {
  const specPath = `.scratch/${params.feature}/spec.md`;
  const specContent = await readSpecContent(params.workspace, specPath);

  // Detect whether the spec has groups in its acceptance criteria section.
  // This determines the ticket production mode: grouped (one ticket per group)
  // or ungrouped (one ticket per FR/story item, no pointer).
  const parsedAc = parseAcceptanceCriteriaFromSpec(specContent);
  const hasGroups = parsedAc.groups.length > 0;

  if (hasGroups) {
    // Grouped spec: produce one ticket per group, in document order.
    // Each ticket carries the group's id as its Y-shape preamble pointer,
    // and its checklist contains only that group's criteria.
    const groupIds: string[] = [];
    const groupHeadings: string[] = [];
    for (const group of parsedAc.groups) {
      groupIds.push(group.id);
      groupHeadings.push(group.heading);
    }
    const issue_paths = await writeGroupedTickets({
      workspace: params.workspace,
      feature: params.feature,
      specPath,
      specContent,
      groupIds,
      groupHeadings,
    });
    return {
      issue_paths,
      count: issue_paths.length,
    };
  }

  // Ungrouped spec: produce tickets as today, one per FR/story item, with
  // no group pointer and the full spec criteria checklist.
  const candidates = extractCandidateItems(specContent);
  const issue_paths = await writeTickets({
    workspace: params.workspace,
    feature: params.feature,
    specPath,
    specContent,
    candidates,
  });
  return {
    issue_paths,
    count: issue_paths.length,
  };
}

// Write one ticket per group. The group's id becomes the ticket's preamble
// pointer (`**Acceptance criteria:** <id>`), and the checklist renders only that group's
// active/dropped criteria.
async function writeGroupedTickets(args: {
  workspace: Workspace;
  feature: string;
  specPath: string;
  specContent: string;
  groupIds: readonly string[];
  groupHeadings: readonly string[];
}): Promise<string[]> {
  const issuesDir = join(args.workspace.path, ".scratch", args.feature, "issues");
  await mkdir(issuesDir, { recursive: true });
  const written: string[] = [];
  for (let i = 0; i < args.groupIds.length; i += 1) {
    const groupId = args.groupIds[i] || "";
    const nn = String(i + 1).padStart(2, "0");
    const heading = args.groupHeadings[i] || "";
    const filename = `${nn}-${slugify(heading)}.md`;
    const relPath = join(".scratch", args.feature, "issues", filename);
    const absPath = join(issuesDir, filename);
    const root = args.workspace.path;
    const normalized = resolve(absPath);
    const rootPrefix = root.endsWith("/") ? root : `${root}/`;
    if (normalized !== root && !normalized.startsWith(rootPrefix)) {
      throw new WorkspaceEscapeError(relPath, root);
    }
    // Lift the group's criteria via the engine parser.
    const content = renderTicket({
      nn,
      feature: args.feature,
      specPath: args.specPath,
      item: {
        element: "functional_requirements",
        ordinal: i + 1,
        title: heading,
        body: heading,
      },
      specContent: args.specContent,
      groupId,
    });
    await writeFile(absPath, content, "utf8");
    written.push(relPath);
  }
  return written;
}

// Re-export the spec-path helper so the MCP bridge's error-mapping switch
// can pattern-match on the typed error without re-importing node:path.
export { isAbsolute };