#!/usr/bin/env node
// `dsf-mcp` — the partial read-only MCP bridge entry point (ticket 03).
// Reads newline-delimited JSON-RPC 2.0 messages from stdin, writes one
// JSON response per line to stdout. The server only exposes the read-only
// subset of the engine's `TOOL_NAMES`; state-mutating tools are deliberately
// absent (see `lib/mcp/server.ts` and
// `docs/agents/off-engine-skill-contract.md`).
//
// The harness wires this binary into `<DSF_HOME>/.opencode/opencode.json`
// under the `mcp.<serverName>` key (see
// `lib/engine/verbs/opencode-skill-config.ts`). The default config is
// `mcp.dsf.type="local"` and `command=["tsx", "<DSF_HOME>/bin/dsf-mcp.ts"]`.
//
// Diagnostics: stderr carries human-readable messages. The MCP stdio
// transport reserves stderr for log output; opencode captures it for
// failure surfacing.
import { createInterface } from "node:readline";

import { createMcpServer } from "../lib/mcp/server.ts";

function log(
  level: "debug" | "info" | "warn" | "error",
  message: string,
  data?: unknown,
): void {
  const line =
    data === undefined
      ? `[dsf-mcp] ${level}: ${message}\n`
      : `[dsf-mcp] ${level}: ${message} ${JSON.stringify(data)}\n`;
  process.stderr.write(line);
}

async function main(): Promise<void> {
  const server = createMcpServer({ log });
  const rl = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  rl.on("line", (line) => {
    server
      .handleLine(line)
      .then((response) => {
        if (response !== null) {
          process.stdout.write(response + "\n");
        }
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        process.stderr.write(`[dsf-mcp] error: ${message}\n`);
        // Emit a parse-error response so a stuck client never hangs.
        process.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32603, message: `internal error: ${message}` },
          }) + "\n",
        );
      });
  });
  rl.on("close", () => {
    // EOF on stdin — exit cleanly. opencode will respawn on the next
    // session.
    process.exit(0);
  });
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`dsf-mcp crashed: ${message}\n`);
  if (err instanceof Error && err.stack !== undefined) {
    process.stderr.write(err.stack + "\n");
  }
  process.exit(2);
});
