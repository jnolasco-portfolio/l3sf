#!/usr/bin/env node
// Sequential MCP stdio driver: sends one JSON-RPC request at a time and waits
// for the matching response before sending the next. This is what a
// well-behaved MCP client does; `dsf-mcp` handles lines concurrently (it does
// not serialise `tools/call`), so a pipelined client can race two calls that
// are meant to be ordered.
//
// Usage: node mcp-seq.mjs <cwd> <requests.json> [timeoutMs]
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const [cwd, reqPath, timeoutArg] = process.argv.slice(2);
const perRequestTimeout = Number(timeoutArg ?? 300000);
const dsfHome = process.env.DSF_HOME ?? "/home/jnolasco/code/jnolasco/dark-factory";
const requests = JSON.parse(readFileSync(reqPath, "utf8"));

const child = spawn("npx", ["tsx", `${dsfHome}/bin/dsf-mcp.ts`], {
  cwd,
  env: { ...process.env },
  stdio: ["pipe", "pipe", "pipe"],
});

let stdoutBuf = "";
let stderr = "";
const pending = new Map(); // id -> resolve

child.stdout.on("data", (d) => {
  stdoutBuf += d.toString();
  let idx;
  while ((idx = stdoutBuf.indexOf("\n")) >= 0) {
    const line = stdoutBuf.slice(0, idx).trim();
    stdoutBuf = stdoutBuf.slice(idx + 1);
    if (line.length === 0) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed.id !== undefined && pending.has(parsed.id)) {
      pending.get(parsed.id)(parsed);
      pending.delete(parsed.id);
    }
  }
});
child.stderr.on("data", (d) => {
  stderr += d.toString();
});

function call(req) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (pending.has(req.id)) pending.delete(req.id);
      resolve({ __timeout: true, id: req.id });
    }, perRequestTimeout);
    pending.set(req.id, (resp) => {
      clearTimeout(timer);
      resolve(resp);
    });
    child.stdin.write(JSON.stringify(req) + "\n");
  });
}

const results = [];
for (const req of requests) {
  const resp = await call(req);
  results.push({ request: req, response: resp });
}

process.stdout.write(JSON.stringify({ results, stderr }, null, 2) + "\n");
try {
  child.kill();
} catch {
  /* noop */
}
process.exit(0);
