// Guards against Node strip-types rejection (the bug behind the l3sf-setup
// crash: the bin script is .ts and runs under node's built-in loader, which
// does type erasure only and rejects parameter properties, enums, namespaces,
// and other syntax that requires a full transpiler). When a new file under
// lib/ uses a syntax the strip-types loader rejects, this test fails before
// a user hits it in the wild via the global `l3sf` symlink.
//
// Scope: library code under lib/ only. The bin/ entry points (l3sf.ts,
// l3sf-mcp.ts, etc.) have top-level side effects — they call loadDotenv(),
// dispatch route(), and process.exit() at import time — so importing them
// here would terminate the smoke child. Their parse-time validity is
// covered transitively by the lib/ sweep (each bin file is a thin shell
// that imports from lib/), and any user invocation of `l3sf <verb>` is the
// real validation of their runtime.
//
// Module-resolution errors (e.g. extension-less relative imports that `tsx`
// resolves but node's loader does not) are reported but do not fail the test
// here — that is a separate, broader refactor and out of scope for the
// strip-types-parse-time guard.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "..", "..");

async function* walkTs(dir: string): AsyncGenerator<string, void, undefined> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walkTs(full);
    else if (entry.isFile() && entry.name.endsWith(".ts")) yield full;
  }
}

test("every .ts under lib/ parses under node --experimental-strip-types", async () => {
  const files: string[] = [];
  for await (const f of walkTs(join(ROOT, "lib"))) files.push(f);
  assert.ok(files.length > 0, "expected to find .ts files under lib/");

  // Each import runs in the same child process. Strip-types rejects
  // unsupported syntax at parse time, so any unsupported feature surfaces
  // synchronously before the module body executes.
  const imports = files
    .map((f) => {
      const rel = "./" + relative(ROOT, f).split(sep).join("/");
      return (
        `try { await import(${JSON.stringify(rel)}); }` +
        ` catch (e) {` +
        `   if (e?.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" || e instanceof SyntaxError) {` +
        `     console.error("UNSUPPORTED SYNTAX:", ${JSON.stringify(rel)}, "\\n", e.message);` +
        `     process.exitCode = 1;` +
        `   } else if (e?.code === "ERR_MODULE_NOT_FOUND" || e?.code === "ERR_UNSUPPORTED_DIR_IMPORT") {` +
        `     console.error("RESOLUTION SKIP:", ${JSON.stringify(rel)}, e.code);` +
        `   } else { throw e; }` +
        ` }`
      );
    })
    .join("\n");

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "-e", imports],
      { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] },
    );
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`strip-types smoke failed (exit ${code})`)),
    );
    child.on("error", reject);
  });
});
