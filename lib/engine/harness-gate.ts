// L3SF harness gate (ticket 18). opencode v1.18.31 hides a tool from the agent
// entirely when its `permission` object contains a `"*": "deny"` rule — the
// specific `allow` entries never get a chance to run. The gate plugin
// (`l3sf-gate`, shipped via the human-facing `l3sf tui` config) therefore
// flattens *visibility* permissions (tool visible <=> the role may use it at
// all) and a `tool.execute.before` plugin enforces the real per-command
// allow/deny tables here. The policy tables stay in
// `harness-permissions.ts` (single source of truth); this module only
// evaluates them. (The per-spawn `buildHarnessSpawnEnv` env shipper was
// deleted with ticket 13 / ADR-0011 — the dispatch primitive no longer spawns
// workers; the gate tables still govern `l3sf tui` human sessions and the
// Engine's policy-checking seams.)

import { getRolePermissionBlock } from "./harness-permissions.ts";

export type GateDecision = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const BIN_PREFIXES: readonly string[] = ["/usr/local/bin/", "/usr/bin/env ", "/usr/bin/", "/bin/"];

// Splits a bash command line into its constituent command segments and
// normalizes each one (trims whitespace, strips absolute binary prefixes so
// `/usr/bin/git status` collides with `git status`).
export function normalizeBashSegments(raw: string): string[] {
  return raw
    .split(/\n|&&|\|\||[;|]/)
    .map((s) => {
      let seg = s.trim();
      for (const prefix of BIN_PREFIXES) {
        if (seg.startsWith(prefix)) {
          seg = seg.slice(prefix.length).trimStart();
          break;
        }
      }
      return seg;
    })
    .filter((s) => s.length > 0);
}

// glob-ish match (bash semantics):
//   - a trailing ` *` pattern also accepts the bare command (`git diff` OK for
//     `git diff *`)
//   - `*` in a path-like pattern (contains `/`) matches one path segment only
//   - `*` elsewhere matches any run of characters
//   - wildcard-free patterns match a whitespace-delimited token prefix
export function matchesPolicyPattern(pattern: string, target: string): boolean {
  const wildcardStar = pattern.replace(/\*/g, "\0");
  if (wildcardStar.includes("/")) {
    const re = new RegExp(
      `^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`,
    );
    return re.test(target);
  }
  if (pattern.includes("*")) {
    if (pattern.endsWith(" *")) {
      const prefix = pattern.slice(0, -2);
      return target === prefix || target.startsWith(`${prefix} `);
    }
    const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
    return re.test(target);
  }
  if (target === pattern) return true;
  return target.startsWith(`${pattern} `);
}

// First specific match wins; a bare `"*"` entry is the fallback when nothing
// else matched (the allow-list + `"*": "deny"` shape every role table uses).
export function evaluateRuleTable(
  table: Readonly<Record<string, string>> | undefined,
  target: string,
): string {
  if (!table) return "deny";
  let catchAll: string | undefined;
  for (const [pattern, action] of Object.entries(table)) {
    if (pattern === "*") {
      catchAll = action;
      continue;
    }
    if (matchesPolicyPattern(pattern, target)) {
      return action;
    }
  }
  return catchAll ?? "deny";
}

function toolReason(role: string, tool: string, target: string, action: string): string {
  return `L3SF gate: ${role} role may not ${action === "deny" ? "run" : "use"}${tool} on \`${target}\``;
}

export function evaluateBashCommand(role: string, command: string): GateDecision {
  const table = getRolePermissionBlock(role).permission.bash;
  const segments = normalizeBashSegments(command);
  if (segments.length === 0) {
    return { ok: false, reason: `L3SF gate: empty bash command for role ${role}` };
  }
  for (const segment of segments) {
    const action = evaluateRuleTable(typeof table === "string" ? undefined : table, segment);
    if (action !== "allow") {
      return { ok: false, reason: toolReason(role, "bash", segment, action) };
    }
  }
  return { ok: true };
}

export function evaluateWritePath(role: string, filePath: string): GateDecision {
  const table = getRolePermissionBlock(role).permission.write;
  if (typeof table === "string") {
    return table === "allow" ? { ok: true } : { ok: false, reason: toolReason(role, "write", filePath, table) };
  }
  const action = evaluateRuleTable(table, filePath);
  return action === "allow" ? { ok: true } : { ok: false, reason: toolReason(role, "write", filePath, action) };
}

export function evaluateEditPath(role: string, filePath: string): GateDecision {
  const table = getRolePermissionBlock(role).permission.edit;
  if (typeof table === "string") {
    return table === "allow" ? { ok: true } : { ok: false, reason: toolReason(role, "edit", filePath, table) };
  }
  const action = evaluateRuleTable(table, filePath);
  return action === "allow" ? { ok: true } : { ok: false, reason: toolReason(role, "edit", filePath, action) };
}