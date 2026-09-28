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
  // The elements the run reported. Each becomes one `## ` section under its
  // canonical heading, so the file reads back through `parseRefineSpec`.
  elements: readonly SpecElement[];
}

// Writes the spec in the format `parseRefineSpec` reads: a `---` frontmatter
// block carrying both versions, then one `## ` section per reported element.
// Section bodies are filled in separately; the writer owns the structure only.
export function serializeRefineSpec(input: SerializeRefineSpecInput): string {
  const sections = input.elements
    .map((element) => `## ${SPEC_SECTION_HEADINGS[element]}\n`)
    .join("\n");
  return [
    "---",
    `spec_version: "${input.spec_version}"`,
    `acceptance_criteria_version: "${input.acceptance_criteria_version}"`,
    "---",
    "",
    "# Specification",
    "",
    sections,
  ].join("\n");
}
