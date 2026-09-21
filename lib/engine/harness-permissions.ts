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
// actually use. The barriers ship in two layers (ticket 18):
//   - visibility: `OPENCODE_CONFIG_CONTENT` ships *flat* per-tool allow/deny
//     so the tools a role may use are reachable at all. A `"*": "deny"`
//     catch-all in a permission object hides the tool in opencode v1.18.31.
//   - the gate: `.opencode/plugins/dsf-gate.ts` enforces the per-command
//     allow-lists below from `DSF_ROLE` (evaluated in `harness-gate.ts`).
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

// Inline overrides the dispatch primitive ships in `OPENCODE_PERMISSION` on
// every spawn (ticket 06). The two flips unblock common Sub-agent friction
// that would otherwise stall the harness with `--auto`:
//   - `external_directory: allow` — a worker reading a file outside the
//     worker's cwd (a ticket mirror at `.scratch/<feature>/issues/<NN>.md`
//     while the worker sits in a sub-package) would otherwise prompt.
//   - `doom_loop: allow` — a worker retrying the same tool call after a
//     transient failure would otherwise prompt.
// Every other permission decision is owned by the per-role gate
// (`.opencode/plugins/dsf-gate.ts`, evaluated in `harness-gate.ts`).
export const HARNESS_OPENCODE_PERMISSION: Readonly<Record<string, PermissionRule>> = {
  external_directory: "allow",
  doom_loop: "allow",
};

// A tool is *visible* to a worker when the role's allow-list contains at
// least one `allow` rule for it; `"*": "deny"` tables are intentionally not
// shipped because opencode v1.18.31 then hides the tool entirely and even the
// allow-listed commands become unreachable (ticket 18). The plugin gate owns
// the per-command decision instead.
function hasAllowEntry(rule: BashAllowList | PermissionRule): boolean {
  if (typeof rule !== "object" || rule === null || Array.isArray(rule)) {
    return rule === "allow";
  }
  return Object.values(rule).some((action) => action === "allow");
}

// Computes the harness env the dispatch primitive layers onto every spawn.
// `DSF_HOME` is the resolved install root; the dispatch primitive computes
// it once at startup (T07) and threads it through the spawn env. The test
// seam accepts `dsfHome` directly so the dispatch primitive can be unit-tested
// without touching the filesystem.
//
// `OPENCODE_CONFIG_CONTENT` carries a valid opencode config merge: flat
// per-tool visibility (the per-role allow-lists live in the gate plugin) plus
// the gate plugin itself (ticket 18). `DSF_ROLE` tells the plugin which
// allow-list to enforce.
export function buildHarnessSpawnEnv(args: {
  readonly dsfHome: string;
  readonly role: string;
}): Readonly<Record<string, string>> {
  const configDir = joinPath(args.dsfHome, ".opencode");
  const block = getRolePermissionBlock(args.role);
  const gatePlugin = joinPath(args.dsfHome, ".opencode", "plugins", "dsf-gate.ts");
  const permission: Record<string, PermissionRule> = {
    read: "allow",
    glob: "allow",
    grep: "allow",
    websearch: "deny",
    webfetch: "deny",
    task: "deny",
    edit: hasAllowEntry(block.permission.edit) ? "allow" : "deny",
    write: hasAllowEntry(block.permission.write) ? "allow" : "deny",
    bash: hasAllowEntry(block.permission.bash) ? "allow" : "deny",
  };
  return {
    OPENCODE_CONFIG_DIR: configDir,
    OPENCODE_PERMISSION: JSON.stringify(HARNESS_OPENCODE_PERMISSION),
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      permission,
      plugin: [`file://${gatePlugin}`],
    }),
    DSF_ROLE: args.role,
  };
}
