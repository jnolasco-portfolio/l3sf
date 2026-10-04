// TodoStore seam (ADR-0019; ticket ##). The in-memory task list backing the
// `write_todo` tool. One fresh store per dispatch — the list lives in the
// running subgraph's memory and is discarded when the run ends. Per-run
// lifecycle is deliberate: a long-lived list across sessions tends to grow
// into a junk drawer of stale items, and the model has no memory of why an
// `in_progress` item was started.
//
// The single-`in_progress` invariant is enforced here, not by the model's
// description. The tool's `execute` throws a recoverable error when a
// `start` lands while another item is already in progress, so the
// `ToolLoopAgent` sees the error and the model recovers instead of racing
// through every item in parallel.
//
// Pure types — no runtime dependency on LangGraph or Vercel AI SDK.

export type TodoState = "pending" | "in_progress" | "completed";

export interface TodoItem {
  readonly id: string;
  readonly description: string;
  readonly state: TodoState;
}

/** The action union the `write_todo` tool's `inputSchema` discriminates on. */
export type TodoAction = "add" | "start" | "complete" | "list";

/** The tool's input shape (validated by the `write_todo` Zod schema). */
export interface TodoInput {
  readonly action: TodoAction;
  readonly id?: string;
  readonly description?: string;
}

/** Thrown by `start` when another item is already `in_progress`. */
export class TodoAlreadyInProgressError extends Error {
  readonly activeId: string;
  readonly activeDescription: string;
  constructor(activeId: string, activeDescription: string) {
    super(
      `Already working on: [${activeId}] ${activeDescription}. Complete it first.`,
    );
    this.name = "TodoAlreadyInProgressError";
    this.activeId = activeId;
    this.activeDescription = activeDescription;
  }
}

export class TodoNotFoundError extends Error {
  readonly id: string;
  constructor(id: string) {
    super(`No todo with id ${id}.`);
    this.name = "TodoNotFoundError";
    this.id = id;
  }
}

export class TodoMissingDescriptionError extends Error {
  constructor() {
    super(`action "add" requires a description.`);
    this.name = "TodoMissingDescriptionError";
  }
}

/** Generates the short, human-readable id the Vercel academy pattern uses. */
function generateId(): string {
  return crypto.randomUUID().slice(0, 8);
}

export class TodoStore {
  private readonly items: TodoItem[] = [];

  /** Snapshot of the current list (new array; mutations to the store do not affect the snapshot). */
  list(): readonly TodoItem[] {
    return this.items.map((i) => ({ ...i }));
  }

  add(description: string): TodoItem {
    const item: TodoItem = {
      id: generateId(),
      description,
      state: "pending",
    };
    this.items.push(item);
    return item;
  }

  /**
   * Start the named item. Throws `TodoAlreadyInProgressError` if another item
   * is already in progress. If `id` is omitted, starts the first `pending`
   * item.
   */
  start(id?: string): TodoItem {
    const active = this.items.find((i) => i.state === "in_progress");
    if (active !== undefined) {
      throw new TodoAlreadyInProgressError(active.id, active.description);
    }
    const next = id !== undefined
      ? this.items.find((i) => i.id === id)
      : this.items.find((i) => i.state === "pending");
    if (next === undefined) {
      if (id !== undefined) throw new TodoNotFoundError(id);
      throw new TodoNotFoundError("(no pending item)");
    }
    // Mutate via reconstruction; `TodoItem` is readonly on the type.
    (next as { state: TodoState }).state = "in_progress";
    return next;
  }

  complete(id: string): TodoItem {
    const item = this.items.find((i) => i.id === id);
    if (item === undefined) throw new TodoNotFoundError(id);
    (item as { state: TodoState }).state = "completed";
    return item;
  }

  /**
   * Dispatch the action from the `write_todo` tool. Returns a human-readable
   * summary the tool result renders to the model. Throws for the recoverable
   * failure modes (`TodoAlreadyInProgressError`, `TodoNotFoundError`,
   * `TodoMissingDescriptionError`).
   */
  apply(input: TodoInput): string {
    if (input.action === "add") {
      if (input.description === undefined || input.description.length === 0) {
        throw new TodoMissingDescriptionError();
      }
      const item = this.add(input.description);
      return `Added: [${item.id}] ${item.description}`;
    }
    if (input.action === "start") {
      const item = this.start(input.id);
      return `Started: [${item.id}] ${item.description}`;
    }
    if (input.action === "complete") {
      if (input.id === undefined) {
        throw new TodoNotFoundError("(no id given)");
      }
      const item = this.complete(input.id);
      return `Completed: [${item.id}] ${item.description}`;
    }
    return this.renderList();
  }

  /** Render the list as a multi-line string for the `list` action. */
  private renderList(): string {
    if (this.items.length === 0) return "No todos.";
    return this.items
      .map((t) => `[${t.state}] ${t.id}: ${t.description}`)
      .join("\n");
  }
}
