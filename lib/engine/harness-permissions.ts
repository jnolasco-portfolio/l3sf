// Harness per-role permission blocks (ticket 06, ADR-0009). Each L3SF role's
// permission surface is the engine's policy contract: `harness-gate.ts`
// evaluates these tables (pure policy — no opencode dependency) and the same
// tables ship as `.opencode/plugins/l3sf-gate.ts` into the human-facing
// `l3sf tui` sessions (the plugin enforces the per-command allow-lists below
// from `L3SF_ROLE`). The per-spawn `OPENCODE_CONFIG_CONTENT` /
// `OPENCODE_PERMISSION` env surface the dispatch primitive used to ship was
// deleted with ticket 13 / ADR-0011 — the engine no longer spawns a worker
// binary at all.
//
// The exported surface is intentionally minimal: every role gets the read-only
// read/glob/grep surface and explicitly denies network/spawn-task, while
// implement and merge get the additional bash allow-list for the tools they
// actually use.

export type PermissionRule = "allow" | "deny" | "ask";

export type BashAllowList = Readonly<Record<string, PermissionRule>>;

export interface RolePermissionBlock {
  readonly role: string;
  readonly permission: {
    readonly read: PermissionRule;
    readonly glob: PermissionRule;
    readonly grep: PermissionRule;
    readonly edit: BashAllowList | PermissionRule;
    readonly write: BashAllowList | PermissionRule;
    readonly bash: BashAllowList | PermissionRule;
    readonly task: PermissionRule;
    readonly webfetch: PermissionRule;
    readonly websearch: PermissionRule;
  };
}

const READ_ONLY_BLOCK: Omit<RolePermissionBlock, "role"> = {
  permission: {
    read: "allow",
    glob: "allow",
    grep: "allow",
    edit: { "*": "deny" },
    write: { "*": "deny" },
    bash: { "*": "deny" },
    task: "deny",
    webfetch: "deny",
    websearch: "deny",
  },
};

const REFINE_BLOCK: Omit<RolePermissionBlock, "role"> = {
  permission: {
    read: "allow",
    glob: "allow",
    grep: "allow",
    edit: { "*": "deny" },
    write: { ".scratch/*/spec.md": "allow", "*": "deny" },
    bash: { "*": "deny" },
    task: "deny",
    webfetch: "deny",
    websearch: "deny",
  },
};

const IMPLEMENT_BLOCK: Omit<RolePermissionBlock, "role"> = {
  permission: {
    read: "allow",
    glob: "allow",
    grep: "allow",
    edit: { "*": "allow" },
    write: { "*": "allow" },
    bash: {
      "git status": "allow",
      "git diff *": "allow",
      "git log *": "allow",
      "git rev-parse *": "allow",
      "git add *": "allow",
      "git commit *": "allow",
      "git show *": "allow",
      "git reset *": "deny",
      "git push *": "deny",
      "git checkout *": "deny",
      "git switch *": "deny",
      "git branch -D *": "deny",
      "git branch -d *": "deny",
      "npm test *": "allow",
      "npm run *": "allow",
      "npx *": "allow",
      "tsx *": "allow",
      "tsc *": "allow",
      "node --version": "allow",
      "npm --version": "allow",
      "git --version": "allow",
      "pwd": "allow",
      "ls *": "allow",
      "cat *": "allow",
      "head *": "allow",
      "tail *": "allow",
      "grep *": "allow",
      "*": "deny",
    },
    task: "deny",
    webfetch: "deny",
    websearch: "deny",
  },
};

const MERGE_BLOCK: Omit<RolePermissionBlock, "role"> = {
  permission: {
    read: "allow",
    glob: "allow",
    grep: "allow",
    edit: { "*": "deny" },
    write: { "*": "deny" },
    bash: {
      "git status": "allow",
      "git log *": "allow",
      "git rev-parse *": "allow",
      "git show *": "allow",
      "git merge *": "allow",
      "git branch *": "allow",
      "git switch *": "allow",
      "git push origin *": "deny",
      "git push --force *": "deny",
      "git push -f *": "deny",
      "gh pr create *": "allow",
      "gh pr edit *": "allow",
      "gh pr view *": "allow",
      "gh pr list *": "allow",
      "gh pr checks *": "allow",
      "gh pr merge *": "deny",
      "gh repo *": "deny",
      "cat *": "allow",
      "head *": "allow",
      "tail *": "allow",
      "grep *": "allow",
      "*": "deny",
    },
    task: "deny",
    webfetch: "deny",
    websearch: "deny",
  },
};

const VERIFY_BLOCK: Omit<RolePermissionBlock, "role"> = {
  permission: {
    read: "allow",
    glob: "allow",
    grep: "allow",
    edit: { "*": "deny" },
    write: { "*": "deny" },
    bash: {
      "git *": "allow",
      "node --version": "allow",
      "npm --version": "allow",
      "sha256sum *": "allow",
      "uname *": "allow",
      "tsc *": "allow",
      "npm test *": "allow",
      "npm run *": "allow",
      "npx *": "allow",
      "tsx *": "allow",
      "cat *": "allow",
      "head *": "allow",
      "tail *": "allow",
      "grep *": "allow",
      "*": "deny",
    },
    task: "deny",
    webfetch: "deny",
    websearch: "deny",
  },
};

const CI_BLOCK: Omit<RolePermissionBlock, "role"> = {
  permission: {
    read: "allow",
    glob: "allow",
    grep: "allow",
    edit: { "*": "deny" },
    write: { "*": "deny" },
    bash: {
      "git status": "allow",
      "git diff *": "allow",
      "git log *": "allow",
      "git rev-parse *": "allow",
      "git show *": "allow",
      "npm test *": "allow",
      "npm run *": "allow",
      "npx *": "allow",
      "tsx *": "allow",
      "tsc *": "allow",
      "node --version": "allow",
      "npm --version": "allow",
      "cat *": "allow",
      "head *": "allow",
      "tail *": "allow",
      "grep *": "allow",
      "*": "deny",
    },
    task: "deny",
    webfetch: "deny",
    websearch: "deny",
  },
};

const BLOCKS: Readonly<Record<string, Omit<RolePermissionBlock, "role">>> = {
  triage: READ_ONLY_BLOCK,
  refine: REFINE_BLOCK,
  implement: IMPLEMENT_BLOCK,
  review: READ_ONLY_BLOCK,
  verify: VERIFY_BLOCK,
  merge: MERGE_BLOCK,
  ci: CI_BLOCK,
};

export function getRolePermissionBlock(role: string): RolePermissionBlock {
  const block = BLOCKS[role];
  if (block === undefined) {
    throw new Error(
      `no harness permission block registered for role '${role}'; ` +
        `registered roles: [${Object.keys(BLOCKS).join(", ")}]`,
    );
  }
  return { role, ...block };
}
