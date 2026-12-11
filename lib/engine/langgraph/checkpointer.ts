// Sqlite checkpointing for LangGraph subgraphs (ticket 11). Every subgraph
// invocation persists its run state to a Sqlite database rooted at
// `<L3SF_HOME>/.runs/runs.db` via LangGraph's `SqliteSaver`. A crashed
// process can resume the most recent subgraph from the last good
// checkpoint by re-invoking with the same `threadId`.
//
// Since ADR-0030 the subgraphs that use it are the deterministic roles
// (`ci`, `merge`) and the `planner` exerciser; the model-loop roles run on
// the opencode carrier, which keeps its own run state.
//
// The audit log remains the source of truth for canonical ticket state
// (ticket 04 architectural decision); the Sqlite checkpoint is for run
// resumption only — never consulted by `lib/orchestrator-decide.ts`.
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve as resolvePath } from "node:path";

import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";

export interface CheckpointerOptions {
  // Override the root for the `.runs/` directory. Defaults to `<L3SF_HOME>`.
  // Production callers leave this undefined; tests pass a temp dir.
  l3sfHome?: string;
  // Override the Sqlite database file path. Defaults to
  // `<l3sfHome>/.runs/runs.db`. Tests pass a temp file path.
  dbPath?: string;
}

export interface CheckpointerHandle {
  // The LangGraph checkpointer (SqliteSaver).
  checkpointer: SqliteSaver;
  // The absolute path of the Sqlite database file.
  dbPath: string;
  // The directory containing the Sqlite database file.
  runsDir: string;
  // Close the underlying Sqlite database connection. Callers MUST invoke
  // this when the checkpointer is no longer needed (the Sqlite connection
  // holds a file lock that prevents other processes from writing).
  close(): void;
}

const DEFAULT_RUNS_DIR = ".runs";
const DEFAULT_DB_FILENAME = "runs.db";

function resolveL3sfHome(opts: CheckpointerOptions): string {
  if (opts.l3sfHome !== undefined && opts.l3sfHome.trim().length > 0) {
    return isAbsolute(opts.l3sfHome)
      ? opts.l3sfHome
      : resolvePath(process.cwd(), opts.l3sfHome);
  }
  // Default to <L3SF_HOME> from env, or cwd.
  const envHome = process.env["L3SF_HOME"];
  if (envHome !== undefined && envHome.trim().length > 0) {
    return isAbsolute(envHome) ? envHome : resolvePath(process.cwd(), envHome);
  }
  return process.cwd();
}

function resolveDbPath(opts: CheckpointerOptions, l3sfHome: string): string {
  if (opts.dbPath !== undefined && opts.dbPath.trim().length > 0) {
    return isAbsolute(opts.dbPath)
      ? opts.dbPath
      : resolvePath(process.cwd(), opts.dbPath);
  }
  return join(l3sfHome, DEFAULT_RUNS_DIR, DEFAULT_DB_FILENAME);
}

// Build a Sqlite-backed checkpointer rooted at `<L3SF_HOME>/.runs/runs.db`.
// The `.runs/` directory is created if missing. The handle must be closed
// by the caller when the subgraph invocation completes.
export function buildCheckpointer(
  options: CheckpointerOptions = {},
): CheckpointerHandle {
  const l3sfHome = resolveL3sfHome(options);
  const dbPath = resolveDbPath(options, l3sfHome);
  const runsDir = dirname(dbPath);
  mkdirSync(runsDir, { recursive: true });
  const checkpointer = SqliteSaver.fromConnString(dbPath);
  return {
    checkpointer,
    dbPath,
    runsDir,
    close() {
      // SqliteSaver wraps a better-sqlite3 Database. Closing the
      // underlying database releases the file lock.
      try {
        checkpointer.db.close();
      } catch {
        // ignore double-close
      }
    },
  };
}

// The default `threadId` for a ticket: `<feature>-<NN>`. The dispatch
// primitive passes this to `graph.invoke(state, { configurable: { thread_id } })`
// so LangGraph persists and resumes the run by thread.
export function threadIdForTicket(opts: {
  feature: string;
  ticketNN: string;
}): string {
  return `${opts.feature}-${opts.ticketNN}`;
}
