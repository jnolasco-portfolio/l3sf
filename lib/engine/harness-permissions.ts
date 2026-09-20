// Harness per-role permission blocks (ticket 06, ADR-0009). Each DSF role's
// permission surface is the contract the dispatch primitive ships in
// `OPENCODE_CONFIG_CONTENT` on every spawn — even when the target repo carries
// planted project-side `.opencode/agents/dsf-*.md` files, the harness's block
// wins (E2). The blocks mirror the per-role agent frontmatter audit (ticket
// 05) but live in the engine so the dispatch primitive can ship them inline
// without re-parsing the agent's frontmatter on every spawn.
//
// The exported surface is intentionally minimal: every role gets the read-only
// read/glob/grep surface and explicitly denies network/spawn-task, while
// implement and merge get the additional bash allow-list for the tools they
// actually use. The shape is opencode-compatible (a flat record of tool name
// → "allow" | "deny" | "ask", with `bash` carrying an object syntax for
// per-command allow-lists).
import { resolve as joinPath } from "node:path";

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
  verify: READ_ONLY_BLOCK,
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

// Inline overrides the dispatch primitive ships in `OPENCODE_PERMISSION` on
// every spawn (ticket 06). The two flips unblock common Sub-agent friction
// that would otherwise stall the harness with `--auto`:
//   - `external_directory: allow` — a worker reading a file outside the
//     worker's cwd (a ticket mirror at `.scratch/<feature>/issues/<NN>.md`
//     while the worker sits in a sub-package) would otherwise prompt.
//   - `doom_loop: allow` — a worker retrying the same tool call after a
//     transient failure would otherwise prompt.
// Every other permission decision is owned by the per-role block in
// `OPENCODE_CONFIG_CONTENT`.
export const HARNESS_OPENCODE_PERMISSION: Readonly<Record<string, PermissionRule>> = {
  external_directory: "allow",
  doom_loop: "allow",
};

// Computes the harness env the dispatch primitive layers onto every spawn.
// `DSF_HOME` is the resolved install root; the dispatch primitive computes
// it once at startup (T07) and threads it through the spawn env. The test
// seam accepts `dsfHome` directly so the dispatch primitive can be unit-tested
// without touching the filesystem.
export function buildHarnessSpawnEnv(args: {
  readonly dsfHome: string;
  readonly role: string;
}): Readonly<Record<string, string>> {
  const configDir = joinPath(args.dsfHome, ".opencode");
  const roleBlock = getRolePermissionBlock(args.role);
  return {
    OPENCODE_CONFIG_DIR: configDir,
    OPENCODE_PERMISSION: JSON.stringify(HARNESS_OPENCODE_PERMISSION),
    OPENCODE_CONFIG_CONTENT: JSON.stringify(roleBlock),
  };
}
