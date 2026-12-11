/**
 * The refine spec file format, described once. `serializeRefineSpec` writes it,
 * `parseRefineSpec` reads it, and both go through the patterns below, so a
 * change to the format has one place to land.
 *
 *     ---
 *     spec_version: "<version>"
 *     acceptance_criteria_version: "<version>"
 *     iter: "<N>"
 *     ---
 *
 *     # <narrative heading>
 *
 *     <prose the human reads before approving>
 *
 *     ## <element heading>
 *
 *     <prose>
 *
 * Two things decide what the file says. `FRONTMATTER_PATTERN` delimits the
 * leading frontmatter block; everything after it is the body. `HEADING_PATTERN`
 * then picks the body's `## ` headings, matched case-insensitively against each
 * element's canonical heading in `SPEC_SECTION_HEADINGS`
 * (`lib/refine-analysis.ts`). A depth-1 `#` heading is the narrative and is not
 * a section, and a `##` heading that matches no element is not a section
 * either. `parseRefineSpec` reports the elements it found in file order;
 * `missingSpecElementsFromSpec` names the ones the file omits.
 *
 * The frontmatter is the writer's alone. `serializeRefineSpec` takes both
 * versions and the iter from the run's envelope and drops any frontmatter in
 * the body it is handed, so the metadata in the file is always the run's and
 * a sub-agent cannot choose them. `iter` is the T06 round count: 1 for the
 * first T06, 2 for a T09 re-dispatch, etc. The spec-probe seam
 * (`lib/engine/seams/spec-probe.ts`) reads `iter` to decide whether the on-disk
 * spec is durable for the current dispatch. `iter` is optional on read so
 * pre-iter spec files still parse; the probe treats a missing `iter` as
 * "not durable" so older files are never fast-forwarded without a re-refine.
 */
import {
  SPEC_ELEMENTS,
  SPEC_SECTION_HEADINGS,
  CHANGELOG_HEADING,
  CHANGELOG_ENTRY_PATTERN,
  CHANGELOG_FIELD_PATTERN,
  formatResearchProvenance,
  type ChangelogEntry,
  type ChangelogResearchProvenance,
  type SpecElement,
  type RefineAnalysis,
  missingSpecElements,
} from "./refine-analysis.ts";

// Parses the `**Research:**` changelog field value back into structured
// provenance: "context7=N queries, context7_resolved=M, web_search=N
// queries, anchors=N".
//
// The `context7_resolved` clause is optional. A stamp written before the
// two counts were distinguished carries one number and cannot say how many
// attempts succeeded, so it parses with `context7_resolved: null` —
// unknown, not zero.
function parseResearchProvenance(
  value: string,
): ChangelogResearchProvenance | null {
  const match =
    /context7=(\d+)\s+queries(?:,\s*context7_resolved=(\d+))?,\s*web_search=(\d+)\s+queries,\s*anchors=(\d+)/.exec(
      value,
    );
  if (match === null) return null;
  return {
    context7_queries: Number(match[1]),
    context7_resolved: match[2] === undefined ? null : Number(match[2]),
    web_searches: Number(match[3]),
    codebase_anchors: Number(match[4]),
  };
}

export interface ParsedRefineSpec {
  spec_version: string;
  acceptance_criteria_version: string;
  // The T06 round count the spec was written at. Present when the file was
  // written by `serializeRefineSpec` after this commit; `null` for spec files
  // written before the iter convention. The spec-probe seam treats `null` as
  // "not durable" so older files are never fast-forwarded without a re-refine.
  iter: string | null;
  sections: SpecElement[];
}

export interface SpecIssue {
  path: string;
  message: string;
}

export type RefineSpecParseResult =
  | { ok: true; spec: ParsedRefineSpec }
  | { ok: false; issues: SpecIssue[] };

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const HEADING_PATTERN = /^##\s+(.+?)\s*$/gm;

// Drops a leading frontmatter block. Uses the same pattern as the parser, so
// "what the writer strips" and "what the parser reads" can never disagree.
function stripFrontmatter(content: string): string {
  const match = FRONTMATTER_PATTERN.exec(content);
  if (match === null || match.index !== 0) return content;
  return content.slice(match[0].length);
}

const SECTION_HEADING_TO_ELEMENT: Record<string, SpecElement> = Object.fromEntries(
  Object.entries(SPEC_SECTION_HEADINGS).map(([element, heading]) => [
    heading.toLowerCase(),
    element as SpecElement,
  ]),
);

function readFrontmatterValue(
  frontmatter: string,
  key: string,
): string | null {
  const pattern = new RegExp(`^${key}\\s*:\\s*(.*?)\\s*$`, "m");
  const match = pattern.exec(frontmatter);
  if (match === null || match[1] === undefined) return null;
  let value = match[1].trim();
  if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') {
    value = value.slice(1, -1);
  }
  return value;
}

// Reads the format this module's header documents. A file with no leading
// frontmatter block is rejected outright rather than parsed as an empty spec:
// the two versions are the run's record of what it was built against, and a
// spec without them cannot be checked against an envelope.
export function parseRefineSpec(content: string): RefineSpecParseResult {
  const issues: SpecIssue[] = [];

  const frontmatterMatch = FRONTMATTER_PATTERN.exec(content);
  if (frontmatterMatch === null || frontmatterMatch[1] === undefined) {
    return {
      ok: false,
      issues: [
        {
          path: "frontmatter",
          message: "spec file must start with an `---` frontmatter block",
        },
      ],
    };
  }

  const frontmatter = frontmatterMatch[1];
  const specVersion = readFrontmatterValue(frontmatter, "spec_version");
  const acceptanceCriteriaVersion = readFrontmatterValue(
    frontmatter,
    "acceptance_criteria_version",
  );
  // `iter` is optional on read so pre-iter spec files still parse; the spec-
  // probe seam treats a missing `iter` as "not durable" so the Sub-agent path
  // is the only way those files become durable. The T06 round count is
  // recorded on every fresh write.
  const iter = readFrontmatterValue(frontmatter, "iter");

  if (specVersion === null || specVersion.length === 0) {
    issues.push({
      path: "spec_version",
      message: "frontmatter must declare a non-empty spec_version",
    });
  }
  if (acceptanceCriteriaVersion === null || acceptanceCriteriaVersion.length === 0) {
    issues.push({
      path: "acceptance_criteria_version",
      message: "frontmatter must declare a non-empty acceptance_criteria_version",
    });
  }

  // The frontmatter pattern consumes through the closing `---` and one trailing
  // newline (`\r?\n?`); the body is everything after it.
  const body = content.slice(frontmatterMatch[0].length);

  const sections: SpecElement[] = [];
  for (const match of body.matchAll(HEADING_PATTERN)) {
    const title = (match[1] ?? "").trim().toLowerCase();
    const element = SECTION_HEADING_TO_ELEMENT[title];
    if (element !== undefined && !sections.includes(element)) {
      sections.push(element);
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    spec: {
      spec_version: specVersion as string,
      acceptance_criteria_version: acceptanceCriteriaVersion as string,
      iter,
      sections,
    },
  };
}

export function missingSpecElementsFromSpec(
  sections: readonly SpecElement[],
): SpecElement[] {
  return missingSpecElements(sections);
}

// ---------------------------------------------------------------------------
// Changelog parsing (ADR-0015 / G3).
//
// Reads the `## Changelog` section of spec.md and returns an array of
// `ChangelogEntry` in descending date order (newest first). Each entry
// is a `### [<version>] <date>` heading followed by `**Key:** value` fields.
// Entries missing `spec_version` or `date` are skipped.
// ---------------------------------------------------------------------------

export interface ParseChangelogResult {
  entries: ChangelogEntry[];
  issues: SpecIssue[];
}

// Extracts the body of the `## Changelog` section from the spec content.
// Stops at the next `## ` heading (or end of file).
function extractChangelogSection(content: string): string | null {
  const headingPattern = /^##\s+(.+?)\s*$/gm;
  const headings: Array<{ name: string; start: number; end: number }> = [];
  for (const match of content.matchAll(headingPattern)) {
    const name = (match[1] ?? "").trim().toLowerCase();
    const start = match.index ?? 0;
    const end = start + match[0].length;
    headings.push({ name, start, end });
  }
  const target = headings.find(
    (h) => h.name === "changelog",
  );
  if (target === undefined) return null;
  const nextHeading = headings.find((h) => h.start > target.start);
  const end = nextHeading !== undefined ? nextHeading.start : content.length;
  return content.slice(target.end, end);
}

// Parses a single changelog entry block (the text between `### [...]`
// headings) into a `ChangelogEntry`. Returns null when the block is
// malformed (missing `spec_version` or `date`).
function parseChangelogEntryBlock(
  block: string,
): ChangelogEntry | null {
  const lines = block.split(/\r?\n/);
  // First line should be the heading: `### [<version>] <date>`
  const headingMatch = /^###\s+\[([^\]]+)\]\s+(.+?)\s*$/.exec(
    lines[0] ?? "",
  );
  if (headingMatch === null || headingMatch[1] === undefined || headingMatch[2] === undefined) return null;
  const version = headingMatch[1].trim();
  const date = headingMatch[2].trim();
  if (version.length === 0 || date.length === 0) return null;

  let summary = "";
  const affectedSections: string[] = [];
  let trigger = "";
  let research: ChangelogResearchProvenance | null = null;
  for (const line of lines.slice(1)) {
    const fieldMatch = CHANGELOG_FIELD_PATTERN.exec(line);
    if (fieldMatch === null) continue;
    if (fieldMatch[1] === undefined || fieldMatch[2] === undefined) continue;
    const key = fieldMatch[1].trim();
    const value = fieldMatch[2].trim();
    if (key === "Summary") summary = value;
    else if (key === "Affected sections")
      affectedSections.push(...value.split(",").map((s) => s.trim()));
    else if (key === "Trigger") trigger = value;
    else if (key === "Research") {
      // Format: "context7=N queries, context7_resolved=M, web_search=N
      // queries, anchors=N"
      const parsed = parseResearchProvenance(value);
      if (parsed !== null) research = parsed;
    }
  }
  if (summary.length === 0 && affectedSections.length === 0 && trigger.length === 0 && research === null) {
    // Empty entry — skip.
    return null;
  }
  return {
    spec_version: version,
    acceptance_criteria_version: "", // filled from frontmatter by caller
    date,
    summary,
    affected_sections: affectedSections,
    research,
    trigger,
  };
}

export function parseChangelog(content: string): ParseChangelogResult {
  const issues: SpecIssue[] = [];
  const section = extractChangelogSection(content);
  if (section === null) return { entries: [], issues: [] };
  // Split on `### ` headings. The lookahead keeps the delimiter at the
  // start of each block; trim each block so a leading `\n` does not
  // prevent the filter from removing empty entries.
  const blocks = section
    .split(/(?=^###\s+\[)/m)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  const entries: ChangelogEntry[] = [];
  for (const block of blocks) {
    const entry = parseChangelogEntryBlock(block);
    if (entry !== null) {
      entries.push(entry);
    } else {
      issues.push({
        path: "changelog.entry",
        message: "malformed changelog entry block (missing spec_version or date)",
      });
    }
  }
  return { entries, issues };
}

// Writes a changelog entry in the format `parseChangelog` reads. Entries
// are appended at the top of the existing changelog (newest first). If the
// changelog section does not exist, it is created after the last `## `
// section (or at the end of the file if no `## ` sections exist).
export function appendChangelogEntry(args: {
  content: string;
  entry: Omit<ChangelogEntry, "spec_version" | "acceptance_criteria_version"> & {
    spec_version: string;
    acceptance_criteria_version: string;
  };
}): string {
  const { content, entry } = args;
  // Build the new entry block.
  const header = `### [${entry.spec_version}] ${entry.date}`;
  const fields: string[] = [];
  if (entry.summary.length > 0) {
    fields.push(`**Summary:** ${entry.summary}`);
  }
  if (entry.affected_sections.length > 0) {
    fields.push(
      `**Affected sections:** ${entry.affected_sections.join(", ")}`,
    );
  }
  if (entry.research != null) {
    // ADR-0017: research-phase provenance lives inline in the changelog
    // entry so a reviewer reading spec.md sees what the research phase
    // did without consulting the audit log.
    fields.push(`**Research:** ${formatResearchProvenance(entry.research)}`);
  }
  if (entry.trigger.length > 0) {
    fields.push(`**Trigger:** ${entry.trigger}`);
  }
  const entryBlock = `${header}\n\n${fields.join("\n")}\n`;

  // Find where to insert. If changelog exists, insert before it (newest
  // first). Otherwise, append after the last `## ` heading.
  const headingPattern = /^##\s+(.+?)\s*$/gm;
  const headings: Array<{ name: string; start: number; end: number }> = [];
  for (const match of content.matchAll(headingPattern)) {
    const name = (match[1] ?? "").trim();
    const start = match.index ?? 0;
    const end = start + match[0].length;
    headings.push({ name, start, end });
  }

  // Find the changelog heading.
  const changelogIdx = headings.findIndex(
    (h) => h.name.toLowerCase() === "changelog",
  );

  if (changelogIdx !== -1) {
    // Insert before the existing changelog section.
    const priorHeading =
      changelogIdx > 0 ? headings[changelogIdx - 1] : undefined;
    let insertAt: number;
    if (priorHeading !== undefined) {
      insertAt = priorHeading.end;
    } else {
      // No prior heading — insert after frontmatter.
      const fmMatch = /^---\r?\n[\s\S]*?\r?\n---/.exec(content);
      insertAt = fmMatch !== null ? fmMatch[0].length : 0;
    }
    return (
      content.slice(0, insertAt) +
      "\n\n" +
      entryBlock +
      content.slice(insertAt)
    );
  }

  // No changelog section yet. Append after the last `## ` heading, or at
  // the end of the file if no headings exist.
  const lastHeading = headings.length > 0 ? headings[headings.length - 1] : undefined;
  if (lastHeading !== undefined) {
    // Insert after the last heading's body. Find the next `## ` heading
    // or end of file.
    const afterLast = content.slice(lastHeading.end);
    const nextHeadingMatch = /^##\s+/.exec(afterLast);
    if (nextHeadingMatch !== null) {
      return (
        content.slice(0, lastHeading.end + nextHeadingMatch.index) +
        "\n\n" +
        CHANGELOG_HEADING +
        "\n\n" +
        entryBlock +
        content.slice(lastHeading.end + nextHeadingMatch.index)
      );
    }
    // No next heading — append at end.
    return content.trimEnd() + "\n\n" + CHANGELOG_HEADING + "\n\n" + entryBlock + "\n";
  }

  // No headings at all — append at end.
  return content.trimEnd() + "\n\n" + CHANGELOG_HEADING + "\n\n" + entryBlock + "\n";
}

// Re-emits a parsed `ChangelogEntry` to the on-disk block format
// `parseChangelog` reads back. Used by `mergePriorChangelog` to preserve
// the changelog trail across refine rounds (ADR-0015 / QA bug 07).
function entryToBlock(entry: ChangelogEntry): string {
  const header = `### [${entry.spec_version}] ${entry.date}`;
  const fields: string[] = [];
  if (entry.summary.length > 0) {
    fields.push(`**Summary:** ${entry.summary}`);
  }
  if (entry.affected_sections.length > 0) {
    fields.push(
      `**Affected sections:** ${entry.affected_sections.join(", ")}`,
    );
  }
  if (entry.research != null) {
    fields.push(`**Research:** ${formatResearchProvenance(entry.research)}`);
  }
  if (entry.trigger.length > 0) {
    fields.push(`**Trigger:** ${entry.trigger}`);
  }
  return `${header}\n\n${fields.join("\n")}`;
}

// Strips an existing `## Changelog` section from a body. Matches the
// heading case-insensitively and consumes everything up to the next `## `
// section (or end of body). Used by `mergePriorChangelog` so the new body
// does not carry a stale or partial changelog alongside the preserved
// prior entries.
function removeChangelogSection(body: string): string {
  const lines = body.split(/\r?\n/);
  // Find the index of the line that is a `## Changelog` heading.
  const headingLine = lines.findIndex(
    (l) => /^##\s+changelog\s*$/i.test(l),
  );
  if (headingLine === -1) return body;
  // Find the next `## ` heading AFTER the changelog heading line.
  let nextHeadingLine = -1;
  for (let i = headingLine + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i] ?? "")) {
      nextHeadingLine = i;
      break;
    }
  }
  if (nextHeadingLine === -1) {
    // Changelog is the last section — drop everything from headingLine on.
    return lines.slice(0, headingLine).join("\n").trimEnd();
  }
  // Keep the prefix before the changelog heading + the suffix from the
  // next heading onward.
  return lines
    .slice(0, headingLine)
    .concat(lines.slice(nextHeadingLine))
    .join("\n")
    .trimEnd();
}

// Preserves the changelog trail across refine rounds (ADR-0015 / QA bug 07
// — refine-changelog-overwrite). The Refine Sub-agent re-writes the spec
// body during its tool loop and does not reliably preserve the prior
// `## Changelog` entries, so successive `l3sf_refine` calls would lose the
// audit trail. The emit node reads the pre-Sub-agent spec content via
// `readSpecFile`, calls this helper to merge the prior changelog into the
// new body, then hands the merged body to `serializeRefineSpec`. Entries
// from both sides (any new ones the Sub-agent already wrote + the prior
// entries) are preserved; duplicates (same spec_version) are de-duped by
// keeping the Sub-agent's version. The final order is newest-first, the
// convention `parseChangelog` reads.
export function mergePriorChangelog(
  previousSpec: string | null,
  body: string,
): string {
  const priorEntries =
    previousSpec === null ? [] : parseChangelog(previousSpec).entries;
  const newEntries = parseChangelog(body).entries;
  if (priorEntries.length === 0 && newEntries.length === 0) return body;
  // De-dupe by spec_version, preferring the new-body version when present.
  const newVersions = new Set<string>();
  for (const entry of newEntries) newVersions.add(entry.spec_version);
  const dedupedPrior = priorEntries.filter(
    (e) => !newVersions.has(e.spec_version),
  );
  const merged: ChangelogEntry[] = [...newEntries, ...dedupedPrior];
  const blocks = merged.map(entryToBlock);
  const changelogSection = `${CHANGELOG_HEADING}\n\n${blocks.join("\n\n")}\n`;
  const withoutChangelog = removeChangelogSection(body);
  return `${withoutChangelog.trimEnd()}\n\n${changelogSection}`;
}

// The envelope's RefineAnalysis must match the spec file it points at: same
// versions and no required template section missing from the file.
export function specMetadataMatches(
  analysis: RefineAnalysis,
  spec: ParsedRefineSpec,
): boolean {
  if (analysis.spec_version !== spec.spec_version) return false;
  if (analysis.acceptance_criteria_version !== spec.acceptance_criteria_version) {
    return false;
  }
  return missingSpecElementsFromSpec(spec.sections).length === 0;
}

// The structural shape of a `specification` artifact as far as this predicate
// cares. Declared structurally (not via `OutputArtifact`) so `refine-spec.ts`
// stays free of an `envelope.ts` import; `OutputArtifact` is assignable to it.
export interface SpecLocationArtifact {
  type?: string;
  uri?: unknown;
  content?: unknown;
  content_sha256?: unknown;
}

// True when an envelope "declares its spec location": it ships a
// `specification` artifact naming where the file lives, either through a real
// `uri` (not the `inline://` placeholder the worker uses for a payload it
// expects the engine to write) or through a canonical `content_sha256` with no
// inline payload left to materialise.
//
// Two consumers must agree on this, so the predicate lives here rather than in
// either one:
//
//   - the Refine subgraph's emit node stands down as a writer when another
//     writer owns the file (`hydrateSpecArtifacts`), because two writers
//     produced two specs;
//   - the dispatch verb must not refuse a T06 for a file that a remote
//     artifact legitimately owns (the GitHub path: the spec lives in the
//     artifact store, not at a local `.scratch/` path).
//
// In both cases the question is the same — "did the worker name a location
// other than the local fallback?" — so a single predicate answers it.
export function declaresSpecLocation(
  artifacts: readonly SpecLocationArtifact[],
): boolean {
  return artifacts.some((artifact) => {
    if (artifact.type !== "specification") return false;
    const hasRealUri =
      typeof artifact.uri === "string" &&
      artifact.uri.length > 0 &&
      !artifact.uri.startsWith("inline://");
    const hasInlineContent =
      typeof artifact.content === "string" && artifact.content.length > 0;
    const hasSha =
      typeof artifact.content_sha256 === "string" &&
      artifact.content_sha256.length > 0;
    return hasRealUri || (hasSha && !hasInlineContent);
  });
}

// Human-readable account of why `specMetadataMatches` returned false. Mirrors
// the decision in `specMetadataMatches` (the predicate is the source of truth;
// this only names which clause failed) and never returns an empty string, so a
// caller's refusal reason always says something.
function describeSpecMetadataMismatch(
  analysis: RefineAnalysis,
  spec: ParsedRefineSpec,
): string {
  const parts: string[] = [];
  if (analysis.spec_version !== spec.spec_version) {
    parts.push(
      `spec_version: envelope claims "${analysis.spec_version}", file has "${spec.spec_version}"`,
    );
  }
  if (analysis.acceptance_criteria_version !== spec.acceptance_criteria_version) {
    parts.push(
      `acceptance_criteria_version: envelope claims "${analysis.acceptance_criteria_version}", file has "${spec.acceptance_criteria_version}"`,
    );
  }
  const missing = missingSpecElementsFromSpec(spec.sections);
  if (missing.length > 0) {
    parts.push(`file is missing required sections: ${missing.join(", ")}`);
  }
  return parts.length > 0 ? parts.join("; ") : "spec metadata does not match";
}

export type SpecClaimVerdict = { ok: true } | { ok: false; reason: string };

// Decides whether a spec-producing refine run (T06) is backed by the file it
// claims. Kept pure and separate from the dispatch verb — which owns the
// filesystem read — so every branch is directly testable, including the
// absent-file branch that the replay harness cannot reach (the emit node writes
// the file on any spec-producing envelope, so absence there only occurs when a
// real write failed).
//
// `declareLocation` says whether the envelope named a spec location of its own
// (`declaresSpecLocation`); when it did, an absent local file is expected — the
// remote artifact owns it (the GitHub path) — so there is nothing to verify.
export function verifySpecClaim(args: {
  specPath: string;
  specContent: string | null;
  analysis: RefineAnalysis;
  declaresLocation: boolean;
}): SpecClaimVerdict {
  const { specPath, specContent, analysis, declaresLocation } = args;

  if (specContent === null) {
    if (declaresLocation) return { ok: true };
    return {
      ok: false,
      reason:
        `transition T06 requires the spec file at "${specPath}"; it is ` +
        `absent and the envelope declares no specification artifact`,
    };
  }

  const parsed = parseRefineSpec(specContent);
  if (!parsed.ok) {
    const issues = parsed.issues
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("; ");
    return {
      ok: false,
      reason:
        `transition T06 requires the spec at "${specPath}" to match ` +
        `refine_analysis; the file does not parse as a spec: ${issues}`,
    };
  }

  if (specMetadataMatches(analysis, parsed.spec)) return { ok: true };
  return {
    ok: false,
    reason:
      `transition T06 requires the spec at "${specPath}" to match ` +
      `refine_analysis; ${describeSpecMetadataMismatch(analysis, parsed.spec)}`,
  };
}

export interface SerializeRefineSpecInput {
  spec_version: string;
  acceptance_criteria_version: string;
  // The T06 round count this spec was written at (1 for the first T06, 2 for a
  // T09 re-dispatch, etc.). Required so the spec-probe seam can match the
  // file's iter against the dispatch's current iter. Omitted on read for
  // backward compat with pre-iter spec files.
  iter: string;
  // The spec body the Refine Sub-agent wrote: the narrative plus its `## `
  // sections. Pass `""` when the run wrote nothing — the spec then declares
  // its versions and no sections, which is the honest description of an empty
  // spec. The writer never invents sections from the envelope's element list,
  // because a section heading the file does not contain would satisfy the
  // required-element gate with nothing behind it.
  body?: string;
}

// Writes the spec in the format this module's header documents, and which
// `parseRefineSpec` reads. The body is the narrative plus its `## ` sections
// as the Refine Sub-agent wrote them; pass `""` when the run wrote nothing, and
// the spec then declares its versions and no sections. The writer never invents
// sections from the envelope's element list, because a heading the file does not
// contain would satisfy the required-element gate with nothing behind it.
export function serializeRefineSpec(input: SerializeRefineSpecInput): string {
  const body = stripFrontmatter(input.body ?? "").replace(/^\s*\n/, "").trimEnd();
  return [
    "---",
    `spec_version: "${input.spec_version}"`,
    `acceptance_criteria_version: "${input.acceptance_criteria_version}"`,
    `iter: "${input.iter}"`,
    "---",
    "",
    body,
    "",
  ].join("\n");
}
