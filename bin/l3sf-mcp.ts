#!/usr/bin/env node
// `l3sf-mcp` — the partial read-only MCP bridge entry point (ticket 03).
// Reads newline-delimited JSON-RPC 2.0 messages from stdin, writes one
// JSON response per line to stdout. The server only exposes the read-only
// subset of the engine's `TOOL_NAMES`; state-mutating tools are deliberately
// absent (see `lib/mcp/server.ts` and
// `docs/agents/off-engine-skill-contract.md`).
//
// The harness wires this binary into `<L3SF_HOME>/.opencode/opencode.json`
// under the `mcp.<serverName>` key (see
// `lib/engine/verbs/opencode-skill-config.ts`). The default config is
// `mcp.l3sf.type="local"` and `command=["tsx", "<L3SF_HOME>/bin/l3sf-mcp.ts"]`.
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
      ? `[l3sf-mcp] ${level}: ${message}\n`
      : `[l3sf-mcp] ${level}: ${message} ${JSON.stringify(data)}\n`;
  process.stderr.write(line);
}

async function main(): Promise<void> {
  const server = createMcpServer({ log });
  const rl = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  // Ticket `mcp-eof-close-race/01` (sweep qa-e2e-quick-2026-10-19-rerun,
  // bug 05): stdio EOF used to race in-flight handler promises. The slow
  // call (`l3sf_refine` runs live context7 HTTP per external dependency)
  // lost the race and produced no response at all, so a one-shot ndjson
  // client silently lost its refine result. Track every handler promise;
  // the close handler settles them all before exiting. A rejecting
  // in-flight call still emits its typed error envelope through the
  // existing catch path.
  const pending: Promise<void>[] = [];
  rl.on("line", (line) => {
    pending.push(
      server
        .handleLine(line)
        .then((response) => {
          if (response !== null) {
            process.stdout.write(response + "\n");
          }
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          process.stderr.write(`[l3sf-mcp] error: ${message}\n`);
          // Emit a parse-error response so a stuck client never hangs.
          process.stdout.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: { code: -32603, message: `internal error: ${message}` },
            }) + "\n",
          );
        }),
    );
  });
  rl.on("close", async () => {
    // EOF on stdin — wait for every in-flight handler (fulfilled or
    // rejected; rejections already emitted their envelopes above), then
    // exit cleanly. opencode will respawn on the next session.
    await Promise.allSettled(pending);
    process.exit(0);
  });
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`l3sf-mcp crashed: ${message}\n`);
  if (err instanceof Error && err.stack !== undefined) {
    process.stderr.write(err.stack + "\n");
  }
  process.exit(2);
});
