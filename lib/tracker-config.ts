export type TrackerKind = "local" | "github" | "gitlab" | "other";

const TRACKER_TITLE_PATTERN = /^#\s+Issue tracker:.*$/m;
const PR_SURFACE_FLAG_PATTERN =
  /\*\*\s*PRs as a request surface:\s*(yes|no)\s*\.\*\*/i;

export function parseTrackerKind(doc: string): TrackerKind {
  const firstLine = (doc.split("\n", 1)[0] ?? "").trim();
  if (firstLine === "# Issue tracker: Local Markdown") return "local";
  if (firstLine === "# Issue tracker: GitHub") return "github";
  return "other";
}

export function parsePRsFlag(doc: string): boolean | null {
  const match = PR_SURFACE_FLAG_PATTERN.exec(doc);
  if (!match) return null;
  return match[1]?.toLowerCase() === "yes";
}

export function hasValidTrackerTitle(content: string): boolean {
  return TRACKER_TITLE_PATTERN.test(content);
}
