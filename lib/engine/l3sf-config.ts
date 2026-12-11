// Reads the `workspace` and `policy` sections from the nearest `l3sf.config.json`
// at or above `cwd` (ticket 12), mirroring the `model` config reader in
// `lib/ai/provider.ts`. The `model` section is intentionally NOT read here —
// `getModel` owns that precedence. A missing config file (or a malformed /
// unparseable section — e.g. `model` present but `policy` missing) yields
// `null`, so a broken config cannot shadow a valid parent one.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";

import { PolicyGateConfigSchema, type PolicyGateConfig } from "./seams/policy-gate.ts";
import { WorkspaceConfigSchema, type WorkspaceConfig } from "./seams/workspace.ts";

export interface L3sfConfig {
  readonly workspace?: WorkspaceConfig;
  readonly policy?: PolicyGateConfig;
}

export function readL3sfConfig(cwd: string): L3sfConfig | null {
  let dir = resolvePath(cwd);
  for (let i = 0; i < 16; i += 1) {
    const candidate = join(dir, "l3sf.config.json");
    if (existsSync(candidate)) {
      try {
        const raw = JSON.parse(readFileSync(candidate, "utf8")) as Record<string, unknown>;
        return {
          ...(raw["workspace"] !== undefined
            ? { workspace: WorkspaceConfigSchema.parse(raw["workspace"]) }
            : {}),
          ...(raw["policy"] !== undefined
            ? { policy: PolicyGateConfigSchema.parse(raw["policy"]) }
            : {}),
        };
      } catch {
        // Malformed or unreadable — treat as absent and keep walking up so a
        // broken nested config cannot shadow a valid parent one.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}