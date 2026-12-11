// Helpers for `l3sf tui` (ticket 11). Centralises the opencode-binary lookup
// so the TUI verb and the test suite share a single resolution path. The
// provider registry's binary resolution is reused when available; otherwise
// falls back to `which opencode`.
import { execFileSync } from "node:child_process";

export function resolveOpencodeBinary(): string {
  // OPENCODE_BIN wins when set (the engine's canonical seam for swapping
  // the opencode binary in tests + scripted runs).
  const fromEnv = process.env["OPENCODE_BIN"];
  if (typeof fromEnv === "string" && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  // Fallback: `which opencode` on PATH. A future ticket may add
  // `l3sf.opencodeBin` package.json lookup; for v1 of the harness flow the
  // env var + PATH are the two resolution paths.
  try {
    const out = execFileSync("which", ["opencode"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const value = out.trim();
    if (value.length > 0) return value;
  } catch {
    // fall through to the throw below
  }
  throw new Error(
    "opencode binary not found: set OPENCODE_BIN or install opencode on PATH",
  );
}
