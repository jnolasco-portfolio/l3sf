// Ticket frontmatter parsing and serialization.
//
// Phase 2 extends the existing markdown ticket format with additional fields:
//   - `Prior-State`: the state the ticket was in when it entered `blocked`
//   - `Blocked-Reason`: free-text reason for the block (trigger + guard)
//   - `Blocked-At`: ISO-8601 UTC timestamp of when the ticket entered `blocked`
//   - `Evidence-Sha`: full git SHA pinned for review/verify/merge gates
//   - `Evidence-Recorded-At`: ISO-8601 UTC timestamp of when evidence was recorded
//
// The engine owns these fields; human edits are detected on next read and
// reverted (matching the existing engine-owns-frontmatter invariant).
export const FRONTMATTER_FIELDS = [
  "status",
  "prior_state",
  "blocked_reason",
  "blocked_at",
  "evidence_sha",
  "evidence_recorded_at",
] as const;

export type FrontmatterField = (typeof FRONTMATTER_FIELDS)[number];

export interface TicketFrontmatter {
  status: string;
  // Optional fields are declared `?: string | null` for ergonomics in
  // constructors and tests, but `parseFrontmatter` always returns them as
  // `string | null` (never `undefined`) — the implementation fills missing
  // keys with `?? null`. Consumers that need the narrow type should read
  // through the returned object directly, not through optional chaining.
  prior_state?: string | null;
  blocked_reason?: string | null;
  blocked_at?: string | null;
  evidence_sha?: string | null;
  evidence_recorded_at?: string | null;
}

const STATUS_LINE_PATTERN = /^Status:\s*([^\r\n]*?)\s*$/m;
const FIELD_PATTERN = /^(Status|Prior-State|Blocked-Reason|Blocked-At|Evidence-Sha|Evidence-Recorded-At):\s*(.+?)\s*$/m;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isIsoTimestamp(v: unknown): boolean {
  if (!isNonEmptyString(v)) return false;
  // ISO 8601 basic format: YYYY-MM-DDTHH:MM:SSZ or with offset
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v);
}

function isGitSha(v: unknown): boolean {
  if (!isNonEmptyString(v)) return false;
  return /^[a-f0-9]{40}$/i.test(v);
}

export function parseFrontmatter(content: string): TicketFrontmatter {
  const statusMatch = STATUS_LINE_PATTERN.exec(content);
  if (statusMatch === null || statusMatch[1] === undefined) {
    throw new Error("ticket file has no 'Status:' line");
  }

  const statusValue = statusMatch[1].trim();

  // Parse all key-value lines from the top of the file
  const result: TicketFrontmatter = { status: statusValue };

  // Find the first blank line after the header to stop parsing
  const lines = content.split(/\r?\n/);
  let foundBlank = false;
  for (const line of lines) {
    if (!foundBlank && line.trim() === "") {
      foundBlank = true;
      break;
    }
    const fieldMatch = FIELD_PATTERN.exec(line);
    if (fieldMatch !== null && fieldMatch[2] !== undefined) {
      const key = fieldMatch[1];
      const value = fieldMatch[2].trim();
      switch (key) {
        case "Prior-State":
          result.prior_state = value;
          break;
        case "Blocked-Reason":
          result.blocked_reason = value;
          break;
        case "Blocked-At":
          result.blocked_at = value;
          break;
        case "Evidence-Sha":
          result.evidence_sha = value;
          break;
        case "Evidence-Recorded-At":
          result.evidence_recorded_at = value;
          break;
      }
    }
  }

  // Ensure all optional fields default to null for consistent shape
  return {
    status: result.status,
    prior_state: result.prior_state ?? null,
    blocked_reason: result.blocked_reason ?? null,
    blocked_at: result.blocked_at ?? null,
    evidence_sha: result.evidence_sha ?? null,
    evidence_recorded_at: result.evidence_recorded_at ?? null,
  };
}

export function validateFrontmatter(
  fm: TicketFrontmatter,
): { ok: true } | { ok: false; issues: string[] } {
  const issues: string[] = [];

  if (!isNonEmptyString(fm.status)) {
    issues.push("status must be a non-empty string");
  }

  // Validate `blocked` state requires `prior_state`
  if (fm.status === "blocked") {
    if (!isNonEmptyString(fm.prior_state)) {
      issues.push("status=blocked requires prior_state");
    }
    if (!isNonEmptyString(fm.blocked_reason)) {
      issues.push("status=blocked requires blocked_reason");
    }
    if (!isIsoTimestamp(fm.blocked_at)) {
      issues.push("status=blocked requires blocked_at as ISO timestamp");
    }
  }

  // Validate evidence fields when present
  if (fm.evidence_sha !== null && fm.evidence_sha !== undefined) {
    if (!isGitSha(fm.evidence_sha)) {
      issues.push("evidence_sha must be a 40-char hex SHA");
    }
  }
  if (fm.evidence_recorded_at !== null && fm.evidence_recorded_at !== undefined) {
    if (!isIsoTimestamp(fm.evidence_recorded_at)) {
      issues.push("evidence_recorded_at must be an ISO timestamp");
    }
  }

  if (issues.length === 0) {
    return { ok: true };
  }
  return { ok: false, issues };
}

export function buildFrontmatter(
  fm: TicketFrontmatter,
): string {
  const lines: string[] = [];
  lines.push(`Status: ${fm.status}`);

  // Add optional fields only when non-null/non-empty
  if (fm.prior_state) lines.push(`Prior-State: ${fm.prior_state}`);
  if (fm.blocked_reason) lines.push(`Blocked-Reason: ${fm.blocked_reason}`);
  if (fm.blocked_at) lines.push(`Blocked-At: ${fm.blocked_at}`);
  if (fm.evidence_sha) lines.push(`Evidence-Sha: ${fm.evidence_sha}`);
  if (fm.evidence_recorded_at) lines.push(`Evidence-Recorded-At: ${fm.evidence_recorded_at}`);

  return lines.join("\n");
}

