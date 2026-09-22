// Agent provider abstraction (spec ID #11, #18; ticket 02).
//
// An `AgentProvider` is the per-backend seam between the dispatch primitive
// (which is provider-agnostic) and a specific worker carrier (a binary such
// as opencode/codex/claude-code, or — since ticket 01 — the default
// `LocalProvider`). Each provider resolves two things:
//   1. The worker binary path (env override > config > PATH > clear refusal).
//   2. The argv shape the worker expects for a per-role invocation.
//
// The provider's `spawn({ role, prompt })` returns a `{ command, args }`
// record the dispatch primitive hands to `lib/engine/spawn.ts`. The provider
// itself does not run subprocesses — it only describes how to run them.
// `register()` lets the dispatch primitive's `resolveProvider(role)` map a role
// to a provider implementation; the default registry wires every role to the
// `LocalProvider` until each role migrates to its LangGraph subgraph
// (tickets 04-10). Future providers land as separate files and extend the
// registry.
export interface ProviderSpawnArgs {
  role: string;
  // The fully rendered worker prompt (concatenated role-specific prompt +
  // envelope instruction + context block). Providers do not interpret the
  // prompt; they only decide how to hand it to the worker.
  prompt: string;
  // Optional path to a binary config override (passed through from
  // package.json). Providers may ignore it when the env var wins.
  env?: NodeJS.ProcessEnv;
}

export interface ProviderSpawnResult {
  command: string;
  args: string[];
  // Optional environment overrides the worker needs. Providers leave this
  // unset by default.
  env?: Record<string, string>;
  // Optional temp file paths the dispatch primitive should delete after the
  // subprocess exits (used by providers that write prompts to disk for long
  // messages).
  tempFiles?: string[];
}

export interface AgentProvider {
  readonly name: string;
  spawn(args: ProviderSpawnArgs): ProviderSpawnResult;
  // The provider may need to materialize a binary resolution before the spawn
  // (e.g. `which opencode`). Implementations throw a `DispatchError` with
  // code `OPENCODE_BIN_NOT_FOUND` when no binary is available; other providers
  // use their own codes.
  resolveBinary(args: { env?: NodeJS.ProcessEnv }): string;
}

const REGISTRY: Map<string, AgentProvider> = new Map();

export function registerProvider(role: string, provider: AgentProvider): void {
  REGISTRY.set(role, provider);
}

export function resolveProvider(role: string): AgentProvider {
  const provider = REGISTRY.get(role);
  if (provider === undefined) {
    throw new Error(
      `no AgentProvider registered for role '${role}'; ` +
        `registered roles: [${Array.from(REGISTRY.keys()).join(", ") || "(none)"}]`,
    );
  }
  return provider;
}

export function listRegisteredProviders(): readonly string[] {
  return Array.from(REGISTRY.keys()).sort();
}

// Internal — used by `providers/local.ts` at module load to register the
// seven role→provider bindings. Other providers can do the same. `ci` is a
// first-class role here even though the CI envelope's agent is the
// Orchestrator: the dispatch verb drives it through the normal worker seam
// (role prompt + envelope), so it needs a provider binding like any worker.
export function _registerDefaultRoles(provider: AgentProvider): void {
  for (const role of ROLES) {
    REGISTRY.set(role, provider);
  }
}

export const ROLES = [
  "triage",
  "refine",
  "implement",
  "ci",
  "review",
  "verify",
  "merge",
] as const;

export type Role = (typeof ROLES)[number];