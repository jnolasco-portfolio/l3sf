// Role-prompt section parser (ticket 02; ADR-0011 + ADR-0026).
//
// Role-prompt files under `lib/engine/langgraph/prompts/dsf-<role>.md`
// may carry one or two named top-level H2 sections in addition to the
// role's main prose:
//
//   ## Phase-1 user prompt                → maps to the `user` slot: the
//                                           role's own task turn.
//   ## Corrective prompt (phase-2 parse
//   failure)                              → maps to the `corrective` slot.
//                                           No role file declares that
//                                           heading and nothing reads the
//                                           slot since the native loop was
//                                           deleted (corridor-2026-10-22/32);
//                                           the parser still recognises it so
//                                           a stale file cannot silently fold
//                                           the block into the system slot.
//
// Everything above the first named heading is the `system` slot — it is
// re-attached in both the tool phase and the parse phase as system instructions
// (`runTypedToolLoop` re-attaches because `responseMessages` doesn't
// include the system message).
//
// Heading detection is `^## ` only (top-of-line, no leading whitespace)
// so body prose that mentions `## ` mid-line — common inside the triage
// and verify roles' "If you are running on a route that emits …"
// guidance paragraphs — never splits the document.
//
// The parser is pure. `readRolePrompt` callers (`lib/engine/dispatch.ts`
// and `skills/eval-model/roles.ts`) read the file and pass the string
// in; this module returns the three slots.

export interface RolePromptSections {
  /** System instructions for both phases. Always non-empty when input has any content. */
  readonly system: string;
  /** Phase-1 user prompt, when the file declares one. */
  readonly user?: string;
  /** Phase-2 corrective prompt, when the file declares one. */
  readonly corrective?: string;
}

const USER_HEADING = "## Phase-1 user prompt";
const CORRECTIVE_HEADING = "## Corrective prompt (phase-2 parse failure)";

// Matches top-of-line H2 headings including the heading text (we need
// the heading text to disambiguate the named slots from unrelated `## `
// headings). `m` so `^` operates per-line; `g` so we find every heading.
const HEADING_LINE_PATTERN = /^##\s+.*$/gm;

function isUserHeading(line: string): boolean {
  return line.startsWith(USER_HEADING);
}

function isCorrectiveHeading(line: string): boolean {
  return line.startsWith(CORRECTIVE_HEADING);
}

type Owner = "system" | "user" | "corrective";

export function parseRolePromptSections(content: string): RolePromptSections {
  // Walk top-of-line `## ` headings. The parser is stateful: an
  // `owner` variable names the slot that captures the next chunk of
  // body. Heading lines transition owners:
  //   - `## Phase-1 user prompt` → heading line + following body go
  //     to the user slot (replacing any prior user content).
  //   - `## Corrective prompt (phase-2 parse failure)` → same for
  //     the corrective slot.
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
  let correctiveBuf = "";
  let userOpen = false;
  let correctiveOpen = false;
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
    } else if (isCorrectiveHeading(headingLine)) {
      correctiveBuf = headingLine;
      correctiveOpen = true;
      owner = "corrective";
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
    corrective: correctiveOpen ? trim(correctiveBuf) : undefined,
  };

  function appendSegment(o: Owner, text: string): void {
    if (text.length === 0) return;
    if (o === "system") systemBuf += text;
    else if (o === "user") userBuf += text;
    else correctiveBuf += text;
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
 * procedure, hard rules, output contract and corrective section — never
 * reaches the loop. Research is that role (refine's step 4 is the only
 * `skill_run` call site in the pipeline).
 *
 * The parser keeps the *last* user heading's body, so appending a second
 * `## Phase-1 user prompt` heading leaves `system` and `corrective` exactly
 * as they were and makes the invocation the user turn. The original phase-1
 * body is carried into the new turn so the file's own guidance survives.
 */
export function withInvocationUserTurn(content: string, invocation: string): string {
  const trimmed = invocation.trim();
  if (trimmed.length === 0) return content;
  const sections = parseRolePromptSections(content);
  const phaseOne = (sections.user ?? "").replace(/^##[^\n]*\r?\n?/u, "").trim();
  const userTurn = [phaseOne, trimmed].filter((part) => part.length > 0).join("\n\n");
  return `${content}\n\n${USER_HEADING}\n\n${userTurn}`;
}
