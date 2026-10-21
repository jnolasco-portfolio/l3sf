// Glob matching for the file-listing tools.
//
// One implementation, shared by the engine's tool surface and the off-engine
// MCP bridge. The two used to carry their own copies, so a fix in one left
// the other broken — and the broken copy was the one that made a model
// believe a repository was empty.
//
// The translation follows the glob semantics every model expects:
//
//   `*`   spans no path segment        → `[^/]*`
//   `**`  spans zero or more segments  → `(?:[^/]+/)*` when followed by `/`,
//                                       `.*` otherwise
//   `?`   spans one character          → `[^/]`
//
// The `**/` case is the one that matters. Mapping `**` to `.*` and leaving
// the `/` as a literal makes `**/` require at least one directory, so
// `src/**/*.ts` does not match `src/server.ts` and `**/*.ts` does not match
// `server.ts`. A model that searched with those patterns and got nothing
// concluded the files did not exist, and overwrote committed code.

/** True when the path matches the glob pattern. */
export function globMatch(pattern: string, path: string): boolean {
  const normalized = path.replace(/^\.\//, "").replace(/\/+/g, "/");
  return new RegExp(`^${globToRegExpSource(pattern)}$`).test(normalized);
}

/** Translates a glob pattern into a regular-expression source. */
export function globToRegExpSource(pattern: string): string {
  let re = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          // `**/` — zero or more whole directory segments.
          re += "(?:[^/]+/)*";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return re;
}
