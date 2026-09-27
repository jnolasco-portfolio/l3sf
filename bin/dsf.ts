#!/usr/bin/env node
import { route } from "../lib/engine/router.ts";

async function main(): Promise<void> {
  const exitCode = await route(process.argv.slice(2));
  process.exit(exitCode);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`DSF crashed: ${message}\n`);
  if (err instanceof Error && err.stack !== undefined) {
    process.stderr.write(err.stack + "\n");
  }
  process.exit(2);
});
