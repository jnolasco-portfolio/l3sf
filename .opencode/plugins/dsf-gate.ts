import { evaluateBashCommand, evaluateEditPath, evaluateWritePath } from "../../lib/engine/harness-gate.ts";

// DSF harness gate (ticket 18).
//
// opencode v1.18.31 hides a tool whenever its permission object carries a
// `"*": "deny"` catch-all. `buildHarnessSpawnEnv` therefore ships flat
// per-tool visibility permissions (`OPENCODE_CONFIG_CONTENT`) and defers the
// real per-command policy to this `tool.execute.before` hook. Denying here
// throws so the worker sees a hard refusal instead of silently running the
// command.
export default async function dsfGatePlugin() {
  return {
    "tool.execute.before": async (input: { tool?: string }, output?: {
      args?: Record<string, unknown>;
    }): Promise<void> => {
      const role = process.env.DSF_ROLE ?? "";
      if (role === "") return;
      const args = output?.args ?? {};
      const command = args.command;
      const filePath = args.filePath;

      if (typeof command === "string") {
        const decision = evaluateBashCommand(role, command);
        if (!decision.ok) {
          throw new Error(decision.reason);
        }
        return;
      }

      if (typeof filePath === "string" && input?.tool === "write") {
        const decision = evaluateWritePath(role, filePath);
        if (!decision.ok) {
          throw new Error(decision.reason);
        }
      } else if (typeof filePath === "string" && input?.tool === "edit") {
        const decision = evaluateEditPath(role, filePath);
        if (!decision.ok) {
          throw new Error(decision.reason);
        }
      }
    },
  };
}