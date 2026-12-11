// Role-prompt section parser (ticket 02; ADR-0011 + ADR-0026).
//
// Role-prompt files under `lib/engine/langgraph/prompts/l3sf-<role>.md`
// carry one named top-level H2 section in addition to the role's main
// prose:
//
//   ## Phase-1 user prompt                → maps to the `user` slot: the
//                                           role's own task turn.
//
// Everything above the first named heading is the `system` slot — the role's
// procedure, hard rules, and output contract. The carrier (ADR-0030) writes
// the `system` slot into the agent definition and sends the `user` slot as
// the turn; when a file declares no user heading, the whole prompt is used
// for both.
//
// Heading detection is `^## ` only (top-of-line, no leading whitespace)
// so body prose that mentions `## ` mid-line — common inside the triage
// and verify roles' "If you are running on a route that emits …"
// guidance paragraphs — never splits the document.
//
// The parser is pure. `readRolePrompt` callers (`lib/engine/dispatch.ts`
// and `skills/eval-model/roles.ts`) read the file and pass the string
// in; this module returns the two slots.

export interface RolePromptSections {
  /** System instructions for both phases. Always non-empty when input has any content. */
  readonly system: string;
  /** Phase-1 user prompt, when the file declares one. */
  readonly user?: string;
}

const USER_HEADING = "## Phase-1 user prompt";

// Matches top-of-line H2 headings including the heading text (we need
// the heading text to disambiguate the named slot from unrelated `## `
// headings). `m` so `^` operates per-line; `g` so we find every heading.
const HEADING_LINE_PATTERN = /^##\s+.*$/gm;

function isUserHeading(line: string): boolean {
  return line.startsWith(USER_HEADING);
}

type Owner = "system" | "user";

export function parseRolePromptSections(content: string): RolePromptSections {
  // Walk top-of-line `## ` headings. The parser is stateful: an
  // `owner` variable names the slot that captures the next chunk of
  // body. Heading lines transition owners:
  //   - `## Phase-1 user prompt` → heading line + following body go
  //     to the user slot (replacing any prior user content).
  //   - any other `## ` heading → heading line + following body go
  //     back to system (the named slot's accumulated content stays
  //     but no further body is added to it).
  //
  // At the file start with no prior owner, the heading line is the
  // first thing emitted. A named heading at offset 0 emits its line
  // to the named slot, so `system` stays empty until a heading
  // closes it back.
  let systemBuf = "";
  let userBuf = "";
  let userOpen = false;
  let cursor = 0;
  let owner: Owner = "system";

  HEADING_LINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HEADING_LINE_PATTERN.exec(content)) !== null) {
    const headingStart = match.index;
    const headingLine = match[0];
    const headingEnd = HEADING_LINE_PATTERN.lastIndex;
    const segment = content.slice(cursor, headingStart);

    // Body up to the heading: capture under the current owner.
    appendSegment(owner, segment);

    // Decide what happens to the heading line itself. A named
    // heading carries the line into the slot it opens; an unknown
    // heading carries the line into system (closing the named slot).
    if (isUserHeading(headingLine)) {
      userBuf = headingLine;
      userOpen = true;
      owner = "user";
    } else {
      systemBuf += headingLine;
      owner = "system";
    }

    cursor = headingEnd;
  }

  // Tail after the last heading (or whole content if no headings):
  // append under the current owner.
  appendSegment(owner, content.slice(cursor));

  // Trim trailing whitespace from each populated slot so callers
  // composing `instructions + "\n\n" + user` don't introduce spurious
  // blank lines. Internal blank lines are preserved.
  const trim = (s: string): string => s.replace(/\s+$/u, "");

  return {
    system: trim(systemBuf),
    user: userOpen ? trim(userBuf) : undefined,
  };

  function appendSegment(o: Owner, text: string): void {
    if (text.length === 0) return;
    if (o === "system") systemBuf += text;
    else userBuf += text;
  }
}

/**
 * Appends a skill invocation to a role prompt as a second `## Phase-1 user
 * prompt` turn.
 *
 * `renderPrompt` treats a supplied prompt as a *replacement* for the role
 * prompt file (`dispatch.ts`), which is right for the planner (no bundled
 * prompt) and wrong for a role reached through `skill_run(...)`: the skill
 * bridge hands the invocation in as `input.prompt`, so the role file — its
 * procedure, hard rules, and output contract — never reaches the role.
 * Research is that role (refine's step 4 is the only `skill_run` call site
 * in the pipeline).
 *
 * The parser keeps the *last* user heading's body, so appending a second
 * `## Phase-1 user prompt` heading leaves `system` exactly as it was and
 * makes the invocation the user turn. The original phase-1 body is carried
 * into the new turn so the file's own guidance survives.
 */
export function withInvocationUserTurn(content: string, invocation: string): string {
  const trimmed = invocation.trim();
  if (trimmed.length === 0) return content;
  const sections = parseRolePromptSections(content);
  const phaseOne = (sections.user ?? "").replace(/^##[^\n]*\r?\n?/u, "").trim();
  const userTurn = [phaseOne, trimmed].filter((part) => part.length > 0).join("\n\n");
  return `${content}\n\n${USER_HEADING}\n\n${userTurn}`;
}
