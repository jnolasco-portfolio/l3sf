// ADR-0019: in-memory TodoStore backing the `write_todo` tool. The store
// owns the single-`in_progress` invariant; the tool's execute forwards to
// `apply` and surfaces thrown errors to the model as recoverable tool
// failures.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  TodoStore,
  TodoAlreadyInProgressError,
  TodoMissingDescriptionError,
  TodoNotFoundError,
} from "../../../lib/engine/seams/todo-store.ts";

test("todo-store: add returns a pending item with a short generated id", () => {
  const store = new TodoStore();
  const a = store.add("first");
  const b = store.add("second");
  assert.equal(a.state, "pending");
  assert.equal(b.state, "pending");
  assert.notEqual(a.id, b.id);
  assert.match(a.id, /^[0-9a-f-]{8}$/);
  assert.equal(a.description, "first");
});

test("todo-store: start flips the named item to in_progress", () => {
  const store = new TodoStore();
  const a = store.add("first");
  const b = store.add("second");
  store.start(a.id);
  assert.equal(store.list().find((i) => i.id === a.id)?.state, "in_progress");
  assert.equal(store.list().find((i) => i.id === b.id)?.state, "pending");
});

test("todo-store: start without an id picks the first pending item", () => {
  const store = new TodoStore();
  const a = store.add("first");
  const b = store.add("second");
  store.start();
  assert.equal(store.list().find((i) => i.id === a.id)?.state, "in_progress");
  assert.equal(store.list().find((i) => i.id === b.id)?.state, "pending");
});

test("todo-store: start rejects when another item is already in_progress", () => {
  const store = new TodoStore();
  const a = store.add("first");
  const b = store.add("second");
  store.start(a.id);
  assert.throws(
    () => store.start(b.id),
    (err: unknown) => {
      assert.ok(err instanceof TodoAlreadyInProgressError);
      assert.equal((err as TodoAlreadyInProgressError).activeId, a.id);
      return true;
    },
  );
});

test("todo-store: complete flips the named item to completed", () => {
  const store = new TodoStore();
  const a = store.add("first");
  store.start(a.id);
  store.complete(a.id);
  assert.equal(store.list().find((i) => i.id === a.id)?.state, "completed");
  // After completion a new item can be started — the single-active invariant
  // only restricts overlap with an *in_progress* item, not a completed one.
  const b = store.add("second");
  store.start(b.id);
  assert.equal(store.list().find((i) => i.id === b.id)?.state, "in_progress");
});

test("todo-store: start throws TodoNotFoundError for an unknown id", () => {
  const store = new TodoStore();
  assert.throws(() => store.start("nope"), TodoNotFoundError);
});

test("todo-store: complete throws TodoNotFoundError for an unknown id", () => {
  const store = new TodoStore();
  assert.throws(() => store.complete("nope"), TodoNotFoundError);
});

test("todo-store: the not-found error tells the model to add the item first", () => {
  // Measured 2026-10-23: with a bare "No todo with id X", a review run retried
  // the same invented id for a dozen steps. The message is the model's only
  // signal, so it has to carry the remedy.
  const store = new TodoStore();
  assert.throws(
    () => store.start("nope"),
    (err: unknown) =>
      err instanceof TodoNotFoundError &&
      /No todo with id nope/.test(err.message) &&
      /action "add"/.test(err.message) &&
      /use the id it returns/.test(err.message),
  );
});

test("todo-store: apply routes add/start/complete/list and returns text", () => {
  // Empty store first — list returns the empty placeholder.
  assert.equal(new TodoStore().apply({ action: "list" }), "No todos.");

  const store = new TodoStore();
  const added = store.apply({ action: "add", description: "first" });
  assert.match(added, /^Added: \[[0-9a-f-]{8}\] first$/);

  // start the item we just added (we don't have the id, so add another + start by id)
  store.apply({ action: "add", description: "second" });
  const items = store.list();
  const target = items[0]!;
  const started = store.apply({ action: "start", id: target.id });
  assert.match(started, /^Started: \[[0-9a-f-]{8}\] first$/);

  const completed = store.apply({ action: "complete", id: target.id });
  assert.match(completed, /^Completed: \[[0-9a-f-]{8}\] first$/);

  const listed = store.apply({ action: "list" });
  const lines = listed.split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /^\[completed\] [0-9a-f-]{8}: first$/);
  assert.match(lines[1]!, /^\[pending\] [0-9a-f-]{8}: second$/);
});

test("todo-store: apply with action=add and no description throws", () => {
  const store = new TodoStore();
  assert.throws(
    () => store.apply({ action: "add" }),
    TodoMissingDescriptionError,
  );
});

test("todo-store: apply with action=start surfaces TodoAlreadyInProgressError", () => {
  const store = new TodoStore();
  store.apply({ action: "add", description: "first" });
  store.apply({ action: "add", description: "second" });
  const items = store.list();
  store.apply({ action: "start", id: items[0]!.id });
  assert.throws(
    () => store.apply({ action: "start", id: items[1]!.id }),
    TodoAlreadyInProgressError,
  );
});

test("todo-store: list snapshot is decoupled from later mutations", () => {
  const store = new TodoStore();
  store.apply({ action: "add", description: "first" });
  const snap = store.list();
  store.apply({ action: "add", description: "second" });
  // Snapshot length is frozen even though the store grew.
  assert.equal(snap.length, 1);
  assert.equal(store.list().length, 2);
});
