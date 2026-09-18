export type BootCheckRefusalCode =
  | "missing-scaffold"
  | "self-hosting"
  | "tracker_unconfigured";

export type BootCheckResult =
  | { kind: "ready" }
  | {
      kind: "refused";
      refusalCode: BootCheckRefusalCode;
      message: string;
    };

export interface BootCheckInputs {
  agentsMdContent: string | null;
  isSelfHosting: boolean;
  issueTrackerMdContent: string | null;
}

const MISSING_SCAFFOLD_MESSAGE =
  "Refusing to boot: this project lacks matt-pocock scaffolding. " +
  "Expected an AGENTS.md at the project root containing an '## Agent skills' block. " +
  "Run the 'setup-matt-pocock-skills' skill to scaffold the project, then retry.";

const SELF_HOSTING_MESSAGE =
  "Refusing to boot: this project IS the DSF source repo. " +
  "DSF dev should use matt's skills directly, not DSF.";

const TRACKER_UNCONFIGURED_MESSAGE =
  "Refusing to boot: this project lacks a tracker configuration. " +
  "Expected a docs/agents/issue-tracker.md with a '# Issue tracker: <Kind>' title " +
  "(Local Markdown, GitHub, GitLab, or other). " +
  "Run the 'setup-matt-pocock-skills' skill to configure the issue tracker, then retry.";

const SCAFFOLD_HEADING_PATTERN = /^##\s+agent\s+skills\s*$/im;

const TRACKER_TITLE_PATTERN = /^#\s+Issue tracker:.*$/m;

export function hasAgentSkillsBlock(content: string): boolean {
  return SCAFFOLD_HEADING_PATTERN.test(content);
}

export function hasValidTrackerTitle(content: string): boolean {
  return TRACKER_TITLE_PATTERN.test(content);
}

export function evaluateBoot(inputs: BootCheckInputs): BootCheckResult {
  const { agentsMdContent, isSelfHosting, issueTrackerMdContent } = inputs;

  if (agentsMdContent === null || !hasAgentSkillsBlock(agentsMdContent)) {
    return {
      kind: "refused",
      refusalCode: "missing-scaffold",
      message: MISSING_SCAFFOLD_MESSAGE,
    };
  }

  if (isSelfHosting) {
    return {
      kind: "refused",
      refusalCode: "self-hosting",
      message: SELF_HOSTING_MESSAGE,
    };
  }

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