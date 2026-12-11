// Shared `gh issue comment` write seam (ticket 20 — l3sf-as-harness).
//
// The dispatch arms for the GitHub tracker (tickets 02 / 03 / 04 /
// 06 / 07 / 08 / 09 / 10) all build the same
// `gh issue comment --repo <owner/repo> <n> --body '...'` shell
// invocation inline. This seam centralizes the canonical form so a
// future refactor can route every dispatch arm through it without
// changing their behavior (this ticket does NOT refactor them — the
// dispatch-arm migration is a follow-up out of scope).
//
// The seam exposes:
//   - `buildGhIssueCommentCommand` — pure command-string builder
//   - `shellEscape` — posix single-quote escape (extracted so callers
//     can reuse it; the dispatch arms have their own copies today)
//   - `postGhIssueComment` — async helper that runs the command via
//     the injected `shellOut`. Two modes:
//       * `mode: "soft"` (default) — failure is recorded as a typed
//         `{ ok: false, reason }` return value; the caller decides
//         whether to surface a warning. This is the contract the
//         dispatch arms use today (an Issue-comment post failure MUST
//         NOT abort the transition).
//       * `mode: "strict"` — re-throws so the caller can abort. Used
//         by callers that genuinely need to surface the failure as a
//         refusal (e.g. the GH-tracker production runtime, when an
//         audit-anchor post fails AND the runtime chooses to fail
//         the verb on it).
//
// Pure types + Zod only — no runtime dependency on LangGraph or
// Vercel AI SDK. The `shellOut` dependency mirrors
// `intake-fetch.ts: FetchDependencies.shellOut`.

/** Posix-style single-quote escape for embedding the body in a single
 *  shell argument on `gh issue comment --body '...'` (and similar).
 *  Embedded single quotes are escaped via `'\''` (close-quote,
 *  escaped-quote, reopen-quote) — the canonical posix pattern. */
export function shellEscape(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The minimal `shellOut` shape the seam consumes. Mirrors the
 *  GitHub-tracker's prior dispatch seams (tickets 02/03/04/06/07/08/
 *  09/10) so production wires the same adapter. */
export interface GhCommentShellOut {
  (cmd: string): Promise<{ stdout: string }>;
}

/** Inputs for the audit-anchor post. */
export interface PostGhIssueCommentOptions {
  readonly issueNumber: number;
  /** `owner/repo` slug — passed through to `gh issue comment --repo`. */
  readonly repo: string;
  /** The audit-anchor body. */
  readonly body: string;
  /** Cassette or live subprocess hook. */
  readonly shellOut: GhCommentShellOut;
  /** Failure policy. Default `"soft"` matches the dispatch-arm
   *  contract (failure must NOT abort the transition); `"strict"`
   *  re-throws so callers that need to abort can. */
  readonly mode?: "soft" | "strict";
}

/** The discriminated outcome the seam returns in soft mode. Mirrors
 *  the dispatch arms' inline soft-fail contract. */
export type PostGhIssueCommentResult =
  | { ok: true }
  | { ok: false; reason: string };

/** Build the canonical `gh issue comment` command. Pure function —
 *  no I/O. Extracted so callers (and tests) can inspect the exact
 *  shape without invoking the CLI. */
export function buildGhIssueCommentCommand(args: {
  issueNumber: number;
  repo: string;
  body: string;
}): string {
  return (
    `gh issue comment --repo ${args.repo} ${args.issueNumber} ` +
    `--body ${shellEscape(args.body)}`
  );
}

/** Post the audit-anchor Issue comment via `gh issue comment`. Soft
 *  mode (default) records failures as a typed `{ ok: false, reason }`
 *  return; strict mode re-throws. */
export async function postGhIssueComment(
  options: PostGhIssueCommentOptions,
): Promise<PostGhIssueCommentResult> {
  const cmd = buildGhIssueCommentCommand({
    issueNumber: options.issueNumber,
    repo: options.repo,
    body: options.body,
  });
  try {
    await options.shellOut(cmd);
    return { ok: true };
  } catch (err) {
    const reason = (err as Error).message;
    if (options.mode === "strict") throw err;
    return { ok: false, reason };
  }
}