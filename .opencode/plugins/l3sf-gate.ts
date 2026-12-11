// L3SF harness gate (ticket 18).
//
// opencode hides a tool whenever its permission object carries a
// `"*": "deny"` catch-all. `buildHarnessSpawnEnv` therefore ships flat
// per-tool visibility permissions (`OPENCODE_CONFIG_CONTENT`) and defers the
// real per-command policy to this `tool.execute.before` hook. Denying here
// throws so the worker sees a hard refusal instead of silently running the
// command.
//
// Plugin contract: opencode v2 loads plugins from the module's default
// export, which must be `{ id, setup }` (promise style) or `{ id, effect }`
// (Effect-TS style). `setup` receives a v2 plugin context; tool hooks are
// registered through `context.tool.hook("execute.before", handler)` where
// the handler receives a single payload `{ tool, input, ... }` (`input`
// carries the tool arguments — the v2 replacement for the v1
// `(input, output.args)` hook pair). Throwing from the handler refuses the
// tool call.
import { evaluateBashCommand, evaluateEditPath, evaluateWritePath } from "../../lib/engine/harness-gate.ts";

export default {
  id: "l3sf-gate",
  async setup(context: {
    readonly tool: {
      hook: (
        event: "execute.before",
        handler: (payload: {
          readonly tool?: string;
          readonly input?: Record<string, unknown>;
        }) => void | Promise<void>,
      ) => unknown;
    };
  }) {
    await context.tool.hook("execute.before", async (payload) => {
      const role = process.env.L3SF_ROLE ?? "";
      if (role === "") return;
      const args = payload.input ?? {};
      const command = args.command;
      const filePath = args.filePath;

      if (typeof command === "string") {
        const decision = evaluateBashCommand(role, command);
        if (decision.ok === false) {
          throw new Error(decision.reason);
        }
        return;
      }

      if (typeof filePath === "string" && payload.tool === "write") {
        const decision = evaluateWritePath(role, filePath);
        if (decision.ok === false) {
          throw new Error(decision.reason);
        }
      } else if (typeof filePath === "string" && payload.tool === "edit") {
        const decision = evaluateEditPath(role, filePath);
        if (decision.ok === false) {
          throw new Error(decision.reason);
        }
      }
    });
  },
};