import { hasValidTrackerTitle } from "./tracker-config.ts";

// The boot-check refusal codes (ADR-0009, ticket 09). Under the harness
// flow only `tracker_unconfigured` remains: the per-target docs surface
// (including the `## Agent skills` block) is documentation that the
// vendored `setup-matt-pocock-skills` skill writes on the adopter's coding
// CLI (not engine input), and the `self-hosting` refusal goes away because
// `--repo=<L3SF_HOME>` pins identity, so dogfooding the harness on its own
// source repo is legal — the harness is the only thing that legitimately
// reads its own `.scratch/`, the runtime-skill directory, and `docs/adr/`.
// (The worker-agent surface this repo used to ship — `agents/l3sf-*.md` plus
// the matching symlink layout — was retired with ticket 13 / ADR-0011;
// the role prompts now ship inside the engine at
// `lib/engine/langgraph/prompts/`, so `l3sf boot-check` succeeds with no
// worker runtime coupling.)
export type BootCheckRefusalCode = "tracker_unconfigured";

export type BootCheckResult =
  | { kind: "ready" }
  | {
      kind: "refused";
      refusalCode: BootCheckRefusalCode;
      message: string;
    };

export interface BootCheckInputs {
  issueTrackerMdContent: string | null;
}

const TRACKER_UNCONFIGURED_MESSAGE =
  "Refusing to boot: this project lacks a tracker configuration. " +
  "Expected a docs/agents/issue-tracker.md with a '# Issue tracker: <Kind>' title " +
  "(Local Markdown, GitHub, GitLab, or other). " +
  "Run the 'setup-matt-pocock-skills' skill on this repo (in your coding CLI) to configure the issue tracker, then retry.";

export function evaluateBoot(inputs: BootCheckInputs): BootCheckResult {
  const { issueTrackerMdContent } = inputs;
  if (
    issueTrackerMdContent === null ||
    !hasValidTrackerTitle(issueTrackerMdContent)
  ) {
    return {
      kind: "refused",
      refusalCode: "tracker_unconfigured",
      message: TRACKER_UNCONFIGURED_MESSAGE,
    };
  }
  return { kind: "ready" };
}