# read_file on a directory answers what it is

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/22` — the bridge answers `read_file` on directories with their listing, matching the tool's contract.


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, ticket 01)

**Blocked by:** None

**What to build:** `read_file` on a directory returns a clear answer about the path instead of throwing.

**Live evidence (2026-10-22):** the workspace seam's `readFile` calls `readFile(path, "utf8")` on the path, and on a directory that throws:

```
THROW node_modules -> Error EISDIR: illegal operation on a directory, read
THROW .scratch     -> Error EISDIR: illegal operation on a directory, read
```

A role that cannot tell "the tool failed" from "that path is a directory" retries, and then gives up. The research role's survey hit this.

**Root shape:** a repository survey's first question is "what is in here", and the tool that answers it — `search_files` — needs a path. A role that tries `read_file` on the directory it just found gets an opaque `EISDIR` from the kernel.

**Acceptance criteria:**

1. `read_file` on a directory returns a result that says the path is a directory and names the tool that lists it.
2. `read_file` on a file is unchanged.
3. `read_file` on a missing path still throws: a missing file is a different answer from a directory, and the role asked for a file that is not there.
4. The answer does not leak an absolute path. The path the role passed is the path the role gets back.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The answer is a string, not a structured result.** A role that wants to distinguish "empty file" from "not a file" still has to parse prose.
- **A symlink to a directory is treated as a directory**, because the check follows symlinks. That is the right answer for a survey and the wrong one for a reader that wanted the link.
