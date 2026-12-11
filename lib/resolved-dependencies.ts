// The durable dependency artifact (ADR-0017).
//
// A resolved dependency is what the research phase looked up: the library
// name, the version the service reported, the context7 id it resolved to, a
// bounded excerpt of the library's canonical documentation, and the source
// URL that excerpt came from.
//
// The artifact lives in spec.md's `## External Dependencies` section, so the
// implement role reads a library's surface from the committed spec instead
// of querying the network on every dispatch. Grounding becomes a read of a
// written artifact: one file read, no tool calls, reproducible from the
// commit.
//
// A dependency the research phase could not resolve is recorded as
// unresolved rather than dropped, so the spec says which libraries the
// implement role will have to ground from the installed package instead.
// Three states, all distinguishable:
//
//   - resolved with a surface — the library resolved and the service
//     returned documentation.
//   - resolved without a surface — the library resolved but the service
//     returned no documentation for it.
//   - unresolved — the lookup itself failed.

/** One dependency's resolved record. */
export interface ResolvedDependency {
  /** The dependency's name, as the research phase named it. */
  readonly name: string;
  /** The version the service reported, or null when it reported none. */
  readonly version: string | null;
  /** The context7 library id, or null when the lookup did not resolve one. */
  readonly context7_id: string | null;
  /** A bounded excerpt of the library's canonical documentation. */
  readonly surface: string | null;
  /** The URL the surface excerpt was attributed to. */
  readonly source_url: string | null;
  /**
   * Why the dependency is needed, when the intent said so. Rendered as the
   * trailing `: <why>` clause the spec's dependency section has always
   * carried.
   */
  readonly why: string | null;
  /**
   * True when the library resolved. False when the lookup failed, which is
   * distinct from a library that resolved but carried no documentation.
   */
  readonly resolved: boolean;
}

// The spec-level bound on one dependency's surface excerpt. Tighter than
// the seam's own bound: the spec is read by the implement role on every
// dispatch, and five dependencies at the seam's bound would add thousands
// of tokens to a prompt that is already large. Six hundred characters is
// enough for a signature and a short example.
export const RESOLVED_SURFACE_CHAR_LIMIT = 600;

// What the implement role does with a dependency the spec could not pin.
// Named in the spec so the role reads the remedy from the artifact rather
// than guessing one.
export const UNRESOLVED_REMEDY =
  "the implement role reads the installed package's own types instead";

// A dependency bullet as the intent writes it. It may be a bare package
// name, a name with a rationale (`name: why`), or an already-resolved
// binding (`name@version (context7_id): why`) when the intent was lifted
// from a spec. The name may contain spaces: the intent writes prose
// ("l3sf runtime"), not only package names.
const BULLET_BOUND_PATTERN = /^(.+?)(?:@\S+)?(?:\s*\([^)]*\))?(?:\s*:\s*(.*))?$/;

/**
 * Derives the package name and the rationale from an intent's dependency
 * bullet. The context7 lookup uses the package name, not the whole bullet:
 * looking up `tanstack-query@5.0.0 (/tanstack/query): Query library` finds
 * nothing, and the phase's record of what it looked up has to name what it
 * actually asked for.
 */
export function parseDependencyBullet(bullet: string): {
  readonly name: string;
  readonly why: string | null;
} {
  const trimmed = bullet.trim();
  const match = BULLET_BOUND_PATTERN.exec(trimmed);
  if (match === null) return { name: trimmed, why: null };
  const name = match[1]!;
  const why = match[2] !== undefined && match[2].length > 0 ? match[2].trim() : null;
  return { name, why };
}

/**
 * Truncates a surface excerpt to the spec-level bound.
 *
 * The excerpt is collapsed to a single line. The spec's dependency section
 * is line-oriented — the ticket preamble's `**Resolved Libraries:**` line,
 * the section's own parser, and the diff that compares two spec rounds all
 * read one entry per line — and a multi-line excerpt would both break the
 * round trip and make the section unreadable.
 */
export function truncateSurface(
  surface: string,
  limit: number = RESOLVED_SURFACE_CHAR_LIMIT,
): string {
  const collapsed = surface.replace(/\s+/g, " ").trim();
  if (collapsed.length <= limit) return collapsed;
  return `${collapsed.slice(0, limit)}…`;
}

/** Renders the resolved dependencies as the spec section's body. */
export function renderResolvedDependencies(
  records: readonly ResolvedDependency[],
): string {
  const lines: string[] = [];
  for (const record of records) {
    if (!record.resolved) {
      lines.push(
        `- ${record.name} - unresolved: the research phase could not resolve ` +
          `this library; ${UNRESOLVED_REMEDY}`,
      );
      continue;
    }
    const version = record.version ?? "unknown version";
    const id = record.context7_id ?? "no context7 id";
    const why = record.why !== null && record.why.length > 0 ? `: ${record.why}` : "";
    lines.push(`- ${record.name}@${version} (${id})${why}`);
    if (record.surface === null) {
      lines.push(
        `    surface: unresolved - the research phase resolved the library but ` +
          `the service returned no documentation; ${UNRESOLVED_REMEDY}`,
      );
      continue;
    }
    lines.push(`    surface: ${truncateSurface(record.surface)}`);
    if (record.source_url !== null) {
      lines.push(`    source: ${record.source_url}`);
    }
  }
  return lines.join("\n");
}

// A resolved entry: `- name@version (context7_id)` with an optional
// trailing `: why` clause. The clause is not part of the version or the id.
// The name may contain spaces — the intent writes prose names.
const RESOLVED_ENTRY_PATTERN = /^-\s+(.+?)@(\S+)\s*\(([^)]*)\)(?:\s*:\s*(.*))?$/;
const SURFACE_LINE_PATTERN = /^\s+surface:\s*(.*)$/;
const SOURCE_LINE_PATTERN = /^\s+source:\s*(\S+)\s*$/;
const UNRESOLVED_NAME_PATTERN = /^-\s+(.+?)\s+-\s+unresolved:/;

/**
 * Parses the spec section's body back into resolved dependency records.
 * The round trip is the contract: what the renderer writes, this reads.
 */
export function parseResolvedDependencies(body: string): ResolvedDependency[] {
  // Mutable during the parse; frozen into the readonly record shape at the
  // end.
  interface Draft {
    name: string;
    version: string | null;
    context7_id: string | null;
    surface: string | null;
    source_url: string | null;
    why: string | null;
    resolved: boolean;
  }
  const drafts: Draft[] = [];
  let current: Draft | null = null;
  for (const line of body.split(/\r?\n/)) {
    const resolved = RESOLVED_ENTRY_PATTERN.exec(line);
    if (resolved !== null) {
      current = {
        name: resolved[1]!,
        version: resolved[2]!,
        context7_id: resolved[3]!.length > 0 ? resolved[3]! : null,
        surface: null,
        source_url: null,
        why: resolved[4] !== undefined && resolved[4].length > 0 ? resolved[4] : null,
        resolved: true,
      };
      drafts.push(current);
      continue;
    }
    const unresolved = UNRESOLVED_NAME_PATTERN.exec(line);
    if (unresolved !== null) {
      current = {
        name: unresolved[1]!.trim(),
        version: null,
        context7_id: null,
        surface: null,
        source_url: null,
        why: null,
        resolved: false,
      };
      drafts.push(current);
      continue;
    }
    if (current === null) continue;
    const surface = SURFACE_LINE_PATTERN.exec(line);
    if (surface !== null) {
      const value = surface[1]!.trim();
      if (value.startsWith("unresolved -") || value.startsWith("unresolved:")) {
        // Resolved library, no documentation. The record stays resolved; the
        // surface stays null.
        continue;
      }
      current.surface = value;
      continue;
    }
    const source = SOURCE_LINE_PATTERN.exec(line);
    if (source !== null) {
      current.source_url = source[1]!;
    }
  }
  return drafts.map((draft) => ({ ...draft }));
}
