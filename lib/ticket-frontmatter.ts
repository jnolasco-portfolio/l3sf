// Ticket frontmatter parsing and serialization.
//
// Phase 2 extends the existing markdown ticket format with additional fields:
//   - `Prior-State`: the state the ticket was in when it entered `blocked`
//   - `Blocked-Reason`: free-text reason for the block (trigger + guard)
//   - `Blocked-At`: ISO-8601 UTC timestamp of when the ticket entered `blocked`
//   - `Evidence-Sha`: full git SHA pinned for review/verify/merge gates
//   - `Evidence-Recorded-At`: ISO-8601 UTC timestamp of when evidence was recorded
//
// ADR-0025 adds the `Policy:` block (auto-merge / auto-approve-spec booleans)
// read at T08 and T26 to short-circuit the HumanApprover gate under named
// conditions. Per-ticket only; no inheritance. A missing Policy: is equivalent
// to { auto_merge: false, auto_approve_spec: false }.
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
  "policy",
] as const;

export type FrontmatterField = (typeof FRONTMATTER_FIELDS)[number];

// Per-ticket policy (ADR-0025). Two booleans. The state machine reads
// auto_approve_spec at T08 and auto_merge at T26.
export interface TicketPolicy {
  auto_merge: boolean;
  auto_approve_spec: boolean;
}

// The raw key/value pairs as on disk, captured by `parseFrontmatter`. The
// validator is the only place that decides whether these are a valid policy
// (known keys, boolean values, both flags present). The serializer takes the
// narrower `TicketPolicy` shape so emission is type-checked.
export type RawTicketPolicy = Record<string, string>;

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
  // Raw key/value pairs from the file. null when the ticket has no
  // `Policy:` block. The validator decides if the raw is a valid policy.
  policy?: RawTicketPolicy | null;
}

const STATUS_LINE_PATTERN = /^Status:\s*([^\r\n]*?)\s*$/m;
const FIELD_PATTERN = /^(Status|Prior-State|Blocked-Reason|Blocked-At|Evidence-Sha|Evidence-Recorded-At):\s*(.+?)\s*$/m;
// `Policy:` is a block header. The next indented lines are key-value pairs
// (key: value). The block ends at the first non-indented, non-blank line.
const POLICY_HEADER_PATTERN = /^Policy:\s*$/;
const POLICY_FIELD_PATTERN = /^  ([a-z_]+):\s*(.+?)\s*$/;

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

function isPolicyBoolean(v: unknown): v is boolean {
  return v === "true" || v === "false";
}

function parsePolicyBoolean(v: string): boolean {
  // Caller must guard with isPolicyBoolean; this is the trusted convert.
  return v === "true";
}

export function parseFrontmatter(content: string): TicketFrontmatter {
  const statusMatch = STATUS_LINE_PATTERN.exec(content);
  if (statusMatch === null || statusMatch[1] === undefined) {
    throw new Error("ticket file has no 'Status:' line");
  }

  const statusValue = statusMatch[1].trim();

  // Parse all key-value lines from the top of the file
  const result: TicketFrontmatter = { status: statusValue };
  let policyRaw: Record<string, string> | null = null;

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
      continue;
    }
    // Detect a `Policy:` block header and read its indented key-value lines.
    if (POLICY_HEADER_PATTERN.test(line)) {
      policyRaw = {};
      // The next lines are policy fields, indented by 2 spaces. Walk forward.
      const idx = lines.indexOf(line);
      for (let i = idx + 1; i < lines.length; i++) {
        const next = lines[i]!;
        if (next.trim() === "") continue; // skip blanks within the block
        if (!/^\s/.test(next)) break; // un-indented line ends the block
        const pm = POLICY_FIELD_PATTERN.exec(next);
        if (pm !== null && pm[1] !== undefined && pm[2] !== undefined) {
          policyRaw[pm[1]] = pm[2];
        }
      }
    }
  }

  // Ensure all optional fields default to null for consistent shape
  const out: TicketFrontmatter = {
    status: result.status,
    prior_state: result.prior_state ?? null,
    blocked_reason: result.blocked_reason ?? null,
    blocked_at: result.blocked_at ?? null,
    evidence_sha: result.evidence_sha ?? null,
    evidence_recorded_at: result.evidence_recorded_at ?? null,
    policy: null,
  };
  if (policyRaw !== null) {
    // Carry the raw key/value pairs through. `validateFrontmatter` is the
    // only place that decides whether the raw is a valid policy (known
    // keys, boolean values). This is the only way to surface unknown
    // keys as a parse-time error instead of silently dropping them.
    out.policy = policyRaw;
  }
  return out;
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

  // Validate Policy block (ADR-0025). Both flags required, must be boolean,
  // no unknown keys. The parser carries raw key/value pairs through so this
  // gate is the only place that decides what is and is not a valid policy.
  if (fm.policy !== null && fm.policy !== undefined) {
    const p = fm.policy;
    const known = new Set(["auto_merge", "auto_approve_spec"]);
    for (const k of Object.keys(p)) {
      if (!known.has(k)) {
        issues.push(`policy has unknown key: ${k}`);
        continue;
      }
      const v = p[k];
      if (v !== "true" && v !== "false") {
        issues.push(`policy.${k} must be a boolean (got: ${JSON.stringify(v)})`);
      }
    }
    // Both keys must be present.
    if (!("auto_merge" in p)) {
      issues.push("policy.auto_merge is required");
    }
    if (!("auto_approve_spec" in p)) {
      issues.push("policy.auto_approve_spec is required");
    }
  }

  if (issues.length === 0) {
    return { ok: true };
  }
  return { ok: false, issues };
}

export function buildFrontmatter(
  fm: TicketFrontmatter,
  policy: TicketPolicy | null = null,
): string {
  const lines: string[] = [];
  lines.push(`Status: ${fm.status}`);

  // Add optional fields only when non-null/non-empty
  if (fm.prior_state) lines.push(`Prior-State: ${fm.prior_state}`);
  if (fm.blocked_reason) lines.push(`Blocked-Reason: ${fm.blocked_reason}`);
  if (fm.blocked_at) lines.push(`Blocked-At: ${fm.blocked_at}`);
  if (fm.evidence_sha) lines.push(`Evidence-Sha: ${fm.evidence_sha}`);
  if (fm.evidence_recorded_at) lines.push(`Evidence-Recorded-At: ${fm.evidence_recorded_at}`);

  // Emit the Policy: block (ADR-0025) only when explicitly passed. The
  // caller is expected to have validated the typed policy before passing it.
  if (policy) {
    lines.push("Policy:");
    lines.push(`  auto_merge: ${policy.auto_merge}`);
    lines.push(`  auto_approve_spec: ${policy.auto_approve_spec}`);
  }

  return lines.join("\n");
}

// Convert a raw (validated) policy to the typed shape. Callers must run
// `validateFrontmatter` first; this is the trusted post-validation convert.
export function asTicketPolicy(raw: RawTicketPolicy): TicketPolicy {
  return {
    auto_merge: raw["auto_merge"] === "true",
    auto_approve_spec: raw["auto_approve_spec"] === "true",
  };
}

