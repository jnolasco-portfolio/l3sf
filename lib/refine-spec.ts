/**
 * The refine spec file format, described once. `serializeRefineSpec` writes it,
 * `parseRefineSpec` reads it, and both go through the patterns below, so a
 * change to the format has one place to land.
 *
 *     ---
 *     spec_version: "<version>"
 *     acceptance_criteria_version: "<version>"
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
 * versions from the run's envelope and drops any frontmatter in the body it is
 * handed, so the versions in the file are always the run's and a sub-agent
 * cannot choose them.
 */
import {
  SPEC_ELEMENTS,
  SPEC_SECTION_HEADINGS,
  type RefineAnalysis,
  type SpecElement,
  missingSpecElements,
} from "./refine-analysis.ts";

export interface ParsedRefineSpec {
  spec_version: string;
  acceptance_criteria_version: string;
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
      sections,
    },
  };
}

export function missingSpecElementsFromSpec(
  sections: readonly SpecElement[],
): SpecElement[] {
  return missingSpecElements(sections);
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

export interface SerializeRefineSpecInput {
  spec_version: string;
  acceptance_criteria_version: string;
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
    "---",
    "",
    body,
    "",
  ].join("\n");
}
