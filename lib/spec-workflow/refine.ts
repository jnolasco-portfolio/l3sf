// `dsf_refine` bridge implementation (ticket 01 of the off-engine spec
// workflow bridge; see
// `/home/jnolasco/.opencode/plan/off-engine-spec-workflow-bridge.md`).
//
// Reads `.scratch/<feature>/intent.md`, lifts the prose under the 18 canonical
// `SPEC_SECTION_HEADINGS`, runs the research phase (context7 calls per
// `external_dependencies` entry, brave search calls when the policy gate
// allows `web_search`), and writes `.scratch/<feature>/spec.md` with the 18
// sections, the `**Research:**` provenance stamp, the `**Source:**` chain
// pointer, and a `## Changelog` entry per `runRefine` call. The written spec
// parses under `lib/refine-spec.ts:parseRefineSpec` (the same parser the
// engine's T06 fast-forward uses).
//
// Why this lives in the bridge and not in the engine: the off-engine path
// (opencode against a target repo, no `dsf run` / `dsf tui`) cannot invoke
// `skill_run`, so it cannot drive the full engine pipeline. The bridge
// mirrors the engine's refine step's surface — same 18 sections, same
// frontmatter, same changelog shape — so a subsequent `dsf run --prompt`
// can `dsf intake` the resulting spec unchanged. The bridge is deliberately
// a *third* tool set (alongside `READ_ONLY_TOOL_NAMES` and
// `STATE_MUTATING_TOOL_NAMES`); it does not relax the engine's precondition
// guard or re-host `skill_run`.
import { writeFile, mkdir } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

import type { Workspace } from "../engine/seams/workspace.ts";
import type {
  Context7Client,
} from "../engine/seams/context7.ts";
import {
  BraveSearchUnavailableError,
  type BraveSearchClient,
} from "../engine/seams/web-search.ts";
import { evaluateVerdict, type PolicyGate } from "../engine/seams/policy-gate.ts";
import { WorkspaceEscapeError } from "../engine/seams/workspace/local.ts";
import {
  parseDependencyBullet,
  renderResolvedDependencies,
  type ResolvedDependency,
} from "../resolved-dependencies.ts";
import {
  SPEC_SECTION_HEADINGS,
  formatResearchProvenance,
  type SpecElement,
  type ChangelogResearchProvenance,
} from "../refine-analysis.ts";

export interface RunRefineParams {
  readonly feature: string;
  readonly workspace: Workspace;
  readonly context7Client: Context7Client;
  readonly braveSearchClient: BraveSearchClient;
  readonly policyGate: PolicyGate;
}

export interface RefineResult {
  readonly spec_path: string;
  readonly spec_version: string;
  readonly acceptance_criteria_version: string;
  readonly iter: string;
  readonly research: ChangelogResearchProvenance;
}

// Typed errors the caller (the MCP bridge's `callTool` switch) maps to JSON-RPC
// error codes. The mapping lives in `lib/mcp/server.ts`; this module stays
// transport-agnostic.

export class MissingSectionsError extends Error {
  readonly missing: readonly SpecElement[];
  constructor(missing: readonly SpecElement[]) {
    super(
      `intent.md is missing ${missing.length} required section heading(s): ` +
        missing.map((m) => `"${SPEC_SECTION_HEADINGS[m]}"`).join(", ") +
        ". The intent must cover all 18 canonical sections before refine can proceed.",
    );
    this.name = "MissingSectionsError";
    this.missing = missing;
  }
}

// The 18 spec-template sections, in canonical order. Pulled from
// `SPEC_ELEMENTS` (`lib/refine-analysis.ts`) so a future template bump
// propagates here without an extra import — but we re-export the constant
// shape for downstream test fixtures.
const REQUIRED_ELEMENTS: readonly SpecElement[] = [
  "problem_statement",
  "proposed_solution",
  "out_of_scope",
  "user_stories",
  "functional_requirements",
  "non_functional_requirements",
  "testing_strategy",
  "testable_acceptance_criteria",
  "edge_cases",
  "error_handling_requirements",
  "external_dependencies",
  "codebase_anchors",
  "data_and_migration_considerations",
  "security_and_privacy_considerations",
  "observability_requirements",
  "rollback_considerations",
  "applicable_adrs",
  "open_questions",
];

const HEADING_PATTERN = /^##\s+(.+?)\s*$/gm;

interface ParsedIntentSection {
  readonly element: SpecElement;
  readonly body: string;
}

// Section headings in `SPEC_SECTION_HEADINGS` are the canonical keys the
// engine's T06 fast-forward parser matches against; case-insensitive lookup
// keeps intent authors from getting blocked on capitalisation.
const HEADING_TO_ELEMENT: ReadonlyMap<string, SpecElement> = new Map(
  Object.entries(SPEC_SECTION_HEADINGS).map(([element, heading]) => [
    heading.toLowerCase(),
    element as SpecElement,
  ]),
);

// Reads intent.md and returns the prose under each `## <heading>` whose
// heading matches one of the 18 canonical elements. Unknown headings are
// kept under a `## Source notes` umbrella (per ADR-0018 source-pointer-lift)
// so a refined spec never silently drops prose the human wrote. Sections
// are returned in document order; the writer emits them in canonical order.
function parseIntentSections(intentContent: string): {
  sections: ParsedIntentSection[];
  extras: string[];
} {
  const sectionsByElement = new Map<SpecElement, string[]>();
  const extras: string[] = [];
  const headings: Array<{ name: string; start: number; end: number }> = [];
  for (const match of intentContent.matchAll(HEADING_PATTERN)) {
    const name = (match[1] ?? "").trim();
    const start = match.index ?? 0;
    const end = start + match[0].length;
    headings.push({ name, start, end });
  }
  for (let i = 0; i < headings.length; i += 1) {
    const heading = headings[i]!;
    const bodyStart = heading.end;
    const bodyEnd = i + 1 < headings.length ? headings[i + 1]!.start : intentContent.length;
    const body = intentContent.slice(bodyStart, bodyEnd).trim();
    const element = HEADING_TO_ELEMENT.get(heading.name.toLowerCase());
    if (element === undefined) {
      if (body.length > 0) extras.push(`### ${heading.name}\n\n${body}`);
    } else {
      const existing = sectionsByElement.get(element) ?? [];
      existing.push(body);
      sectionsByElement.set(element, existing);
    }
  }
  const sections: ParsedIntentSection[] = [];
  for (const element of REQUIRED_ELEMENTS) {
    const parts = sectionsByElement.get(element) ?? [];
    if (parts.length > 0) {
      sections.push({ element, body: parts.join("\n\n") });
    }
  }
  return { sections, extras };
}

// Extracts the bullet items from a section body so the research phase can
// iterate `external_dependencies` entries (per the engine's T06 research
// call shape, ADR-0017).
function extractBullets(body: string): string[] {
  const items: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const match = /^\s*[-*]\s+(.+?)\s*$/.exec(line);
    if (match !== null && match[1] !== undefined && match[1].length > 0) {
      items.push(match[1]);
    }
  }
  return items;
}

// Returns whether the policy gate currently allows the `web_search` tool. The
// gate's `allow(op)` API is the only stable surface; `webSearch: true` in
// `PolicyGateConfig` is the canonical opt-in (ADR-0017). Tests stub this via
// a `PolicyGate` that returns `false` for the web_search op.
function webSearchAllowed(gate: PolicyGate): boolean {
  const verdict = evaluateVerdict(gate, { tool: "web_search" });
  return verdict.allowed;
}

// Counts `codebase_anchors` for the changelog provenance line. Per the
// engine's `ChangelogResearchProvenance` shape, anchors are the number of
// `**Codebase Anchors**` bullet items the intent supplied. Empty section = 0.
function countCodebaseAnchors(sections: readonly ParsedIntentSection[]): number {
  for (const section of sections) {
    if (section.element === "codebase_anchors") {
      return extractBullets(section.body).length;
    }
  }
  return 0;
}

const DATE_ISO = (): string => new Date().toISOString().slice(0, 10);

// Convert plain `- ACn:` (or `- ACn`) bullets into the canonical
// `- [ ] ACn:` form required by `parseAcceptanceCriterionLine`
// (`lib/ticket-file.ts:1025-1053`, ADR-0014). Idempotent: lines that are
// already in the canonical form pass through unchanged. Non-AC lines
// (headings, blanks, nested bullets, prose) are preserved as-is.
//
// ADR-0031 § 1: the criteria section may hold one subsection per requirement,
// headed by the requirement's id (`### FR-1 — CLI add`). Subsection headings
// are preserved verbatim so the group structure survives the bridge unflattened:
// `AC_PLAIN_LINE` only matches a `- ACn` bullet, so a `### ` heading never
// matches it and falls through unchanged.
const AC_PLAIN_LINE = /^(-\s+)(AC\d+)(\s*:?\s*)(.*)$/;
export function normaliseAcceptanceCriteria(body: string): string {
  const out: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const m = AC_PLAIN_LINE.exec(raw);
    if (m === null) {
      out.push(raw);
      continue;
    }
    const [, prefix, id, sep, rest] = m as unknown as [string, string, string, string, string];
    // Preserve the original separator (`": "` / `": ` / `":"` / `" "`)
    // so we round-trip `- AC1: foo` and `- AC1 foo` identically and
    // add a missing colon only when the rest is non-empty AND the
    // original separator was empty.
    let tail: string;
    if (rest.length === 0) {
      tail = sep.includes(":") ? "" : ":";
    } else {
      tail = sep.trim().length > 0 ? `${sep}${rest}` : `: ${rest}`;
    }
    out.push(`${prefix}[ ] ${id}${tail}`);
  }
  return out.join("\n");
}

// Writes the spec body under the canonical 18-section order. The frontmatter
// (spec_version, acceptance_criteria_version, iter) lives at the top so
// `parseRefineSpec` can re-parse the result unchanged.
function renderSpec(args: {
  feature: string;
  intentPath: string;
  sections: readonly ParsedIntentSection[];
  extras: readonly string[];
  // The resolved dependency records the research phase produced. The
  // `## External Dependencies` section is rendered from them instead of the
  // intent's bare bullets, so the section carries the version, the context7
  // id, the surface excerpt, and the source URL per dependency.
  resolvedDependencies: readonly ResolvedDependency[];
  research: ChangelogResearchProvenance;
  specVersion: string;
  acceptanceCriteriaVersion: string;
  iter: string;
  // Raw contents of the prior spec.md (if any). Used to (a) diff the
  // 18 canonical sections against this round's bodies so the new
  // changelog entry records what actually changed, and (b) preserve the
  // prior changelog entries so successive `dsf_refine` calls accumulate
  // rather than overwrite. Ticket 02 (qa-e2e-dsf G2).
  priorSpec: string | null;
}): string {
  const priorSections = extractPriorSpecSections(args.priorSpec);
  const priorChangelog = extractPriorChangelogBlocks(args.priorSpec);

  const out: string[] = [];
  out.push("---");
  out.push(`spec_version: "${args.specVersion}"`);
  out.push(`acceptance_criteria_version: "${args.acceptanceCriteriaVersion}"`);
  out.push(`iter: "${args.iter}"`);
  out.push("---");
  out.push("");
  out.push(`# ${args.feature} — Off-engine refined spec`);
  out.push("");
  out.push(
    `> Refined by the off-engine \`dsf_refine\` bridge on ${DATE_ISO()}. ` +
      `Intent lifted from ${args.intentPath}. ` +
      `Research phase counts: ${formatResearchProvenance(args.research)}.`,
  );
  out.push("");
  for (const element of REQUIRED_ELEMENTS) {
    const section = args.sections.find((s) => s.element === element);
    out.push(`## ${SPEC_SECTION_HEADINGS[element]}`);
    out.push("");
    if (section === undefined) {
      out.push("_Not provided in intent.md._");
    } else if (section.body.length === 0) {
      out.push("_Empty section._");
    } else if (element === "external_dependencies" && args.resolvedDependencies.length > 0) {
      // The durable dependency artifact. The research phase resolved each
      // dependency; the section carries the version, the context7 id, the
      // bounded surface excerpt, and the source URL per dependency, so the
      // implement role grounds from the spec rather than from the network.
      out.push(renderResolvedDependencies(args.resolvedDependencies));
    } else if (element === "testable_acceptance_criteria") {
      // Bug 02 fix: the engine's `parseAcceptanceCriterionLine`
      // (`lib/ticket-file.ts:1025-1053`) requires the ADR-0014 checklist
      // form `- [ ] ACn: …` (or `- [x]` / `- [dropped]`). Intent.md
      // typically authors the criteria as plain `- ACn: …` bullets; the
      // bridge lifts them verbatim, which then parses as `active=0` on
      // the first T06 fast-forward re-render and the checklist is wiped.
      // Normalise `- ACn:` / `- ACn` here so the spec is parseable on
      // the first pass and downstream tickets carry a live AC contract.
      out.push(normaliseAcceptanceCriteria(section.body));
    } else {
      out.push(section.body);
    }
    out.push("");
  }
  if (args.extras.length > 0) {
    out.push("## Source notes");
    out.push("");
    out.push(
      "Prose from intent.md that did not match a canonical 18-section heading. " +
        "Kept here verbatim so a refine round never silently drops human prose.",
    );
    out.push("");
    for (const extra of args.extras) {
      out.push(extra);
      out.push("");
    }
  }

  // Diff vs. the prior spec.md. Sections are tagged by the per-AC
  // provenance vocabulary (ADR-0014) — lifted / refined / appended /
  // dropped — and the new changelog entry reports the change in those
  // terms. When no prior spec exists, every section is "appended".
  const diff = diffSectionsAgainstPrior(args.sections, priorSections);
  const entry = formatChangelogEntry({
    specVersion: args.specVersion,
    date: DATE_ISO(),
    iter: args.iter,
    diff,
    research: args.research,
    hadPriorSpec: args.priorSpec !== null,
  });

  out.push("## Changelog");
  out.push("");
  out.push(entry);
  for (const priorBlock of priorChangelog) {
    out.push("");
    out.push(priorBlock);
  }
  out.push("");
  return out.join("\n");
}

// Parses the body of every `## <canonical-heading>` section in a prior
// spec.md, keyed by `SpecElement`. Unknown headings are ignored — the
// changelog accumulator only diffs the 18 canonical sections. Returns an
// empty map when `priorSpec` is null or carries no recognised sections.
function extractPriorSpecSections(priorSpec: string | null): Map<SpecElement, string> {
  const out = new Map<SpecElement, string>();
  if (priorSpec === null) return out;
  // Strip the leading frontmatter block; the parser at `lib/refine-spec.ts`
  // uses the same pattern, so a heading match that spans the frontmatter
  // never lands here.
  const fmMatch = /^---[\s\S]*?\r?\n---\r?\n?/.exec(priorSpec);
  const body = fmMatch !== null ? priorSpec.slice(fmMatch[0].length) : priorSpec;
  const headings: Array<{ element: SpecElement; start: number; end: number }> = [];
  for (const match of body.matchAll(HEADING_PATTERN)) {
    const name = (match[1] ?? "").trim();
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const element = HEADING_TO_ELEMENT.get(name.toLowerCase());
    if (element !== undefined) headings.push({ element, start, end });
  }
  for (let i = 0; i < headings.length; i += 1) {
    const h = headings[i]!;
    const bodyStart = h.end;
    const bodyEnd = i + 1 < headings.length ? headings[i + 1]!.start : body.length;
    out.set(h.element, body.slice(bodyStart, bodyEnd).trim());
  }
  return out;
}

// Returns the prior `## Changelog` entry blocks (each starting with
// `### [version] date`) in document order, which the bridge then emits
// newest-first after the new entry. Returns an empty array when the prior
// spec has no changelog section (e.g. first call). The split is the same
// approach `parseChangelog` uses, but returns the raw text instead of
// structured entries so the writer round-trips fields it doesn't model
// (e.g. `**Acceptance criteria version:**`).
function extractPriorChangelogBlocks(priorSpec: string | null): string[] {
  if (priorSpec === null) return [];
  const headingPattern = /^##\s+(.+?)\s*$/gm;
  const headings: Array<{ name: string; start: number; end: number }> = [];
  for (const match of priorSpec.matchAll(headingPattern)) {
    const name = (match[1] ?? "").trim();
    const start = match.index ?? 0;
    const end = start + match[0].length;
    headings.push({ name, start, end });
  }
  const target = headings.find((h) => h.name.toLowerCase() === "changelog");
  if (target === undefined) return [];
  const nextHeading = headings.find((h) => h.start > target.start);
  const end = nextHeading !== undefined ? nextHeading.start : priorSpec.length;
  const section = priorSpec.slice(target.end, end);
  const blocks = section
    .split(/(?=^###\s+\[)/m)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  return blocks;
}

// Section-diff result for the new changelog entry. One of the four
// per-AC provenance markers (ADR-0014): `appended` (new in this round),
// `lifted` (verbatim from prior), `refined` (changed wording), `dropped`
// (removed from this round).
export type SectionDiffMarker =
  | "appended"
  | "lifted"
  | "refined"
  | "dropped";

export interface SectionDiffEntry {
  readonly element: SpecElement;
  readonly marker: SectionDiffMarker;
}

function diffSectionsAgainstPrior(
  current: readonly ParsedIntentSection[],
  prior: Map<SpecElement, string>,
): SectionDiffEntry[] {
  const out: SectionDiffEntry[] = [];
  const currentByElement = new Map<SpecElement, string>();
  for (const section of current) currentByElement.set(section.element, section.body);
  const seen = new Set<SpecElement>();
  for (const section of current) {
    seen.add(section.element);
    const prev = prior.get(section.element);
    if (prev === undefined) {
      out.push({ element: section.element, marker: "appended" });
      continue;
    }
    if (prev === section.body) {
      out.push({ element: section.element, marker: "lifted" });
    } else {
      out.push({ element: section.element, marker: "refined" });
    }
  }
  for (const element of REQUIRED_ELEMENTS) {
    if (seen.has(element)) continue;
    if (prior.has(element)) {
      out.push({ element, marker: "dropped" });
    }
  }
  return out;
}

interface FormatEntryArgs {
  readonly specVersion: string;
  readonly date: string;
  readonly iter: string;
  readonly diff: readonly SectionDiffEntry[];
  readonly research: ChangelogResearchProvenance;
  readonly hadPriorSpec: boolean;
}

function formatChangelogEntry(args: FormatEntryArgs): string {
  const lines: string[] = [];
  lines.push(`### [${args.specVersion}] ${args.date}`);
  lines.push("");
  lines.push(`**Summary:** ${formatEntrySummary(args.diff, args.hadPriorSpec)}`);
  // Contract (`skills/dsf-refine/envelope.md` § changelog entry format):
  // "comma-separated SPEC_ELEMENTS keys that changed". `lifted` sections are
  // verbatim carry-overs from the prior spec, so listing them would report
  // the whole spec as affected on every re-refine (QA 2026-10-16-full, bug 03).
  const changed = args.diff.filter((d) => d.marker !== "lifted");
  if (changed.length > 0) {
    lines.push(
      `**Affected sections:** ${changed.map((d) => d.element).join(", ")}`,
    );
  }
  // Dispatch actor + round context per `ChangelogEntry.trigger` shape
  // (`lib/refine-analysis.ts`). The bridge always runs off-engine, so the
  // actor is fixed; the round context is `iter <N>` so a reviewer can
  // match the entry to the refine dispatch that wrote it. Trigger comes
  // before Research so the human-readable actor precedes the
  // machine-readable provenance counts.
  lines.push(`**Trigger:** off-engine bridge (iter ${args.iter})`);
  lines.push(`**Research:** ${formatResearchProvenance(args.research)}`);
  return lines.join("\n");
}

// One-line summary of the round. Phrased in the per-AC provenance
// vocabulary (lifted / refined / appended / dropped) so a reviewer can
// scan the changelog and see at a glance what the round touched.
function formatEntrySummary(
  diff: readonly SectionDiffEntry[],
  hadPriorSpec: boolean,
): string {
  if (!hadPriorSpec) {
    return "Initial spec refined from intent.md via the off-engine `dsf_refine` bridge.";
  }
  const counts: Record<SectionDiffMarker, number> = {
    appended: 0,
    lifted: 0,
    refined: 0,
    dropped: 0,
  };
  for (const entry of diff) counts[entry.marker] += 1;
  const parts: string[] = [];
  if (counts.appended > 0) parts.push(`${counts.appended} appended`);
  if (counts.refined > 0) parts.push(`${counts.refined} refined`);
  if (counts.dropped > 0) parts.push(`${counts.dropped} dropped`);
  if (counts.lifted > 0) parts.push(`${counts.lifted} lifted`);
  if (parts.length === 0) return "Spec re-emitted with no body changes (version bump only).";
  return `Re-refined via the off-engine bridge: ${parts.join(", ")}.`;
}

async function fileExists(workspace: Workspace, relPath: string): Promise<boolean> {
  try {
    await workspace.readFile(relPath);
    return true;
  } catch {
    return false;
  }
}

async function readSpecMd(workspace: Workspace, relPath: string): Promise<string | null> {
  try {
    return await workspace.readFile(relPath);
  } catch {
    return null;
  }
}

function bumpSpecVersion(current: string | null): string {
  if (current === null) return "1.0.0";
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (match === null) return "1.0.0";
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return `${major}.${minor}.${patch + 1}`;
}

function bumpIter(current: string | null): string {
  if (current === null) return "1";
  const n = Number(current);
  if (Number.isFinite(n)) return String(n + 1);
  return "1";
}

function bumpAcceptanceCriteriaVersion(current: string | null): string {
  if (current === null) return "1.0.0";
  return bumpSpecVersion(current);
}

// Walks `## Changelog` entries of an existing spec.md and returns the most
// recent `spec_version` and `iter` it can find. Used by `runRefine` to
// monotonically version successive refine rounds over the same intent.
function lastChangelogVersions(specContent: string): {
  spec_version: string | null;
  iter: string | null;
  acceptance_criteria_version: string | null;
} {
  let spec_version: string | null = null;
  let iter: string | null = null;
  let acceptance_criteria_version: string | null = null;
  const entryPattern = /^###\s+\[([^\]]+)\]\s+(.+?)\s*$/m;
  const entries = specContent.split(/\r?\n###\s+\[/).slice(1);
  for (const entry of entries) {
    const head = entry.split(/\r?\n/, 1)[0] ?? "";
    const v = /^[^\]]+\]\s*(.+?)\s*$/.exec(head);
    if (v !== null && v[1] !== undefined) {
      // newest already; we keep the first hit
      spec_version = entry.split(/\r?\n/, 1)[0]?.match(/^\[([^\]]+)\]/)?.[1] ?? null;
    }
    const iterMatch = /\*\*Trigger:\*\*\s*iter\s+(\d+)/.exec(entry);
    if (iterMatch !== null && iterMatch[1] !== undefined) iter = iterMatch[1];
    const acMatch = /\*\*Acceptance criteria version:\*\*\s*([0-9]+\.[0-9]+\.[0-9]+)/.exec(entry);
    if (acMatch !== null && acMatch[1] !== undefined) acceptance_criteria_version = acMatch[1];
    break;
  }
  // Fallback: parse the frontmatter if changelog parsing failed.
  if (spec_version === null) {
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(specContent);
    if (fm !== null && fm[1] !== undefined) {
      const sv = /^spec_version:\s*"([^"]+)"/m.exec(fm[1]);
      const acv = /^acceptance_criteria_version:\s*"([^"]+)"/m.exec(fm[1]);
      const it = /^iter:\s*"([^"]+)"/m.exec(fm[1]);
      if (sv !== null && sv[1] !== undefined) spec_version = sv[1];
      if (acv !== null && acv[1] !== undefined) acceptance_criteria_version = acv[1];
      if (it !== null && it[1] !== undefined) iter = it[1];
    }
  }
  return { spec_version, iter, acceptance_criteria_version };
}

export async function runRefine(params: RunRefineParams): Promise<RefineResult> {
  const intentPath = `.scratch/${params.feature}/intent.md`;
  const specPath = `.scratch/${params.feature}/spec.md`;

  let intentContent: string;
  try {
    intentContent = await params.workspace.readFile(intentPath);
  } catch (err) {
    if (err instanceof WorkspaceEscapeError) throw err;
    throw new MissingIntentError(intentPath);
  }
  if (intentContent.trim().length === 0) {
    throw new MissingIntentError(intentPath);
  }

  const { sections, extras } = parseIntentSections(intentContent);
  const foundElements = new Set(sections.map((s) => s.element));
  const missing: SpecElement[] = [];
  for (const element of REQUIRED_ELEMENTS) {
    if (!foundElements.has(element)) missing.push(element);
  }
  if (missing.length > 0) {
    throw new MissingSectionsError(missing);
  }

  // Research phase. Per ADR-0017, the engine's refine sub-skill calls
  // context7 once per `external_dependencies` bullet and web_search when
  // the policy gate allows it. The bridge mirrors that contract for the
  // off-engine caller.
  //
  // Two counts, not one. `context7Queries` counts the attempts; the
  // counter used to increment in both the success and the failure path, so
  // the provenance stamp reported the same number whether every lookup had
  // succeeded or every one had failed. `context7Resolved` counts the ones
  // that succeeded, so a reader can tell whether the spec's bindings came
  // from a live lookup or from a fallback.
  let context7Queries = 0;
  let context7Resolved = 0;
  let webSearches = 0;
  const externalDepsSection = sections.find((s) => s.element === "external_dependencies");
  const externalDeps = externalDepsSection !== undefined
    ? extractBullets(externalDepsSection.body)
    : [];
  // The resolved dependency records. The research phase used to discard the
  // context7 result, so the spec's `## External Dependencies` section kept
  // the intent's bare bullets and every downstream reader had to re-derive
  // the library's surface at implementation time. The records are the
  // durable artifact (ADR-0017).
  const resolvedDependencies: ResolvedDependency[] = [];
  for (const bullet of externalDeps) {
    // The lookup asks for the package name, not the whole bullet, and the
    // query text is the dependency's rationale when the intent states one.
    // The context7 search ranks by query text: a bare package name ranks
    // the library's entry points, not the surface the dependency is needed
    // for, so the rationale is what makes the pinned excerpt cover the
    // symbols the acceptance criteria depend on.
    const { name, why } = parseDependencyBullet(bullet);
    try {
      const record = await params.context7Client.query(name, why ?? undefined);
      context7Queries += 1;
      context7Resolved += 1;
      resolvedDependencies.push({
        name,
        why,
        version: record.version,
        context7_id: record.context7_id,
        surface: record.surface,
        source_url: record.source_url ?? null,
        resolved: true,
      });
    } catch {
      // Per ADR-0017, context7 failures fall through to `context7_id: null`
      // — the bridge counts the attempt regardless so the changelog
      // provenance reflects the work the agent did. The success count
      // records that the lookup did not resolve.
      context7Queries += 1;
      resolvedDependencies.push({
        name,
        why,
        version: null,
        context7_id: null,
        surface: null,
        source_url: null,
        resolved: false,
      });
    }
  }
  if (webSearchAllowed(params.policyGate) && externalDeps.length > 0) {
    // Per ADR-0028 §5, the bridge does not silently degrade: when the policy
    // gate allows `web_search` but the seam cannot authenticate (missing
    // BRAVE_SEARCH_API_KEY), the typed `BraveSearchUnavailableError` must
    // propagate so `lib/mcp/server.ts:callErrorToResult` maps it to a
    // `BraveSearchUnavailable` error envelope. Swallowing it here would write
    // a spec.md with `web_searches: 0` and no error, hiding the degradation.
    await params.braveSearchClient.search(
      `${params.feature} ${externalDeps[0]}`,
      5,
    );
    webSearches += 1;
  }

  const codebaseAnchors = countCodebaseAnchors(sections);

  // If spec.md already exists, monotonic version bump so successive refine
  // rounds compose into a clean changelog trail (per ADR-0015 / G3).
  const existing = await readSpecMd(params.workspace, specPath);
  const last = existing !== null ? lastChangelogVersions(existing) : {
    spec_version: null,
    iter: null,
    acceptance_criteria_version: null,
  };
  const specVersion = bumpSpecVersion(last.spec_version);
  const acceptanceCriteriaVersion = bumpAcceptanceCriteriaVersion(last.acceptance_criteria_version);
  const iter = bumpIter(last.iter);

  const body = renderSpec({
    feature: params.feature,
    intentPath,
    sections,
    extras,
    resolvedDependencies,
    research: {
      context7_queries: context7Queries,
      context7_resolved: context7Resolved,
      web_searches: webSearches,
      codebase_anchors: codebaseAnchors,
    },
    specVersion,
    acceptanceCriteriaVersion,
    iter,
    priorSpec: existing,
  });

  // Write via the workspace's resolved path: the bridge sits outside the
  // engine's `apply_patch` flow (that seam enforces policy on agent-driven
  // patches). The bridge writes directly to disk after asserting the
  // resolved path stays inside `workspace.path`, so a caller can't escape
  // the worktree by naming `../` in `feature`. The LocalWorkspace's
  // read-side already enforces the same boundary via `resolveInside`.
  const resolvedSpec = await writeSpecToWorkspace(params.workspace, specPath, body);

  return {
    spec_path: specPath,
    spec_version: specVersion,
    acceptance_criteria_version: acceptanceCriteriaVersion,
    iter,
    research: {
      context7_queries: context7Queries,
      context7_resolved: context7Resolved,
      web_searches: webSearches,
      codebase_anchors: codebaseAnchors,
    },
  };
}

async function writeSpecToWorkspace(
  workspace: Workspace,
  relPath: string,
  body: string,
): Promise<void> {
  const root = workspace.path;
  const abs = isAbsolute(relPath) ? relPath : resolve(root, relPath);
  const rootPrefix = root.endsWith("/") ? root : `${root}/`;
  if (abs !== root && !abs.startsWith(rootPrefix)) {
    throw new WorkspaceEscapeError(relPath, root);
  }
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, body, "utf8");
}

export class MissingIntentError extends Error {
  readonly intentPath: string;
  constructor(intentPath: string) {
    super(
      `intent.md not found at '${intentPath}'. Write the intent first ` +
        `(hand-authored, or via /dsf-to-spec in dsf tui / dsf run --prompt), ` +
        `then re-run dsf_refine.`,
    );
    this.name = "MissingIntentError";
    this.intentPath = intentPath;
  }
}

// Re-exported for callers that want to assert on the canonical 18 sections
// without re-importing `lib/refine-analysis.ts`.
export const SPEC_ELEMENTS_REQUIRED = REQUIRED_ELEMENTS;

// Re-export `BraveSearchUnavailableError` so the MCP bridge can pattern-match
// on it from a single import surface.
export { BraveSearchUnavailableError };