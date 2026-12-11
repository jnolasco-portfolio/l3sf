// Checkpointer tests (ticket 11). Sqlite checkpointing for LangGraph subgraphs.
// Asserts the checkpoint is durable (persisted to `<runsDir>/runs.db`),
// isolated per threadId, and resumable: an interrupted run with the same
// threadId resumes from the last checkpoint via the same SqliteSaver.
//
// The host graph is defined here rather than a role subgraph: ticket /32
// retired the role subgraphs with the native loop, and the opencode carrier
// does not drive a LangGraph graph. What still needs pinning is the
// checkpointer the deterministic roles (planner, merge, ci) use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";

import {
  Annotation,
  Command,
  END,
  START,
  StateGraph,
  interrupt,
} from "@langchain/langgraph";

import { buildCheckpointer, threadIdForTicket } from "../../../lib/engine/langgraph/checkpointer.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";

const RoleState = Annotation.Root({
  role: Annotation<string>,
  prompt: Annotation<string>,
  cwd: Annotation<string>,
  operation_id: Annotation<string>,
  envelope: Annotation<Record<string, unknown> | null>,
});

type RoleStateType = typeof RoleState.State;

// The shape every role subgraph had: `toolLoop -> emit`, where the loop
// produces a typed envelope the emit node hands back.
function buildStubRoleGraph(checkpointer?: ReturnType<typeof buildCheckpointer>["checkpointer"]) {
  return new StateGraph(RoleState)
    .addNode("toolLoop", (state: RoleStateType) => ({
      envelope: {
        operation_id: state.operation_id,
        kind: "triage",
        status: "succeeded",
      },
    }))
    .addNode("emit", (state: RoleStateType) => ({ envelope: state.envelope }))
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}

const ROLE_STATE = {
  role: "triage",
  prompt: "- ticket_path: .scratch/l3sf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
  cwd: "/tmp",
  operation_id: "op-1",
};

test("checkpointer: a subgraph persists a checkpoint to Sqlite", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "l3sf-checkpointer-test-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });

  try {
    const graph = buildStubRoleGraph(checkpointer.checkpointer);

    const threadId = "triage-checkpoint-01";
    const result = (await graph.invoke(ROLE_STATE, {
      configurable: { thread_id: threadId },
    })) as { envelope: Record<string, unknown> | null };

    assert.ok(result.envelope !== null);
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.status, "succeeded");

    // Verify checkpoint was written to Sqlite
    const dbFile = join(runsDir, "runs.db");
    assert.ok(existsSync(dbFile), "Sqlite database file should exist");

    // The Checkpointer must expose the terminal checkpoint for the thread:
    // the envelope is the subgraph's final state, so it proves the run state
    // was persisted for crash-resumption, not just emitted transiently.
    const checkpointState = await graph.getState({ configurable: { thread_id: threadId } });
    assert.ok(checkpointState.values !== undefined, "checkpoint state should be readable");
    const envFromCheckpoint = (checkpointState.values as { envelope?: Record<string, unknown> | null })
      .envelope;
    assert.ok(
      envFromCheckpoint !== null && envFromCheckpoint !== undefined,
      "checkpoint must contain the envelope",
    );
    assert.equal(envFromCheckpoint.kind, "triage");
    assert.equal(envFromCheckpoint.status, "succeeded");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

// The genuine LangGraph crash-resumption mechanism: a graph that hits
// `interrupt()` mid-run persists a checkpoint; re-invoking with the SAME
// threadId resumes from that checkpoint (it does NOT re-execute the nodes
// that already completed). Ticket 11's "kills the tool-loop driver mid-run,
// restarts with the same threadId" is exactly this contract.
test("checkpointer: interrupted run resumes from last checkpoint with same threadId", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "l3sf-checkpointer-resume-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });
  const threadId = "interrupt-resume-01";

  const Counter = Annotation.Root({
    value: Annotation<number>,
    resume: Annotation<unknown>,
  });

  const graph = new StateGraph(Counter)
    .addNode("step1", (state) => ({ value: (state.value ?? 0) + 1 }))
    .addNode("pause", async (state) => {
      const answer = interrupt<any, number>("need a number");
      return { value: (state.value ?? 0) + answer, resume: answer };
    })
    .addNode("step3", (state) => ({ value: (state.value ?? 0) * 2 }))
    .addEdge(START, "step1")
    .addEdge("step1", "pause")
    .addEdge("pause", "step3")
    .addEdge("step3", END)
    .compile({ checkpointer: checkpointer.checkpointer });

  try {
    // Run 1: step1 runs (1 -> 2), pause interrupts mid-run, the checkpoint
    // after step1 is persisted. This is the "kill the tool-loop driver
    // mid-run" moment.
    const run1 = (await graph.invoke(
      { value: 1 },
      { configurable: { thread_id: threadId } },
    )) as Record<string, unknown>;
    assert.ok(Array.isArray(run1.__interrupt__), "run should have interrupted");

    // Run 2: resume with the SAME threadId + a Command(resume) value.
    // step1 must NOT re-run (value stays 2 from the checkpoint), pause
    // resumes with the answer, and step3 doubles the result.
    const run2 = (await graph.invoke(new Command({ resume: 3 }), {
      configurable: { thread_id: threadId },
    })) as Record<string, unknown>;
    assert.equal(run2.value, 10, "expected 2 + 3 = 5, doubled to 10");
    assert.equal(run2.resume, 3, "resume value should be threaded through the checkpoint");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("checkpointer: different threadIds produce independent runs", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "l3sf-checkpointer-isolation-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });

  try {
    const graph = buildStubRoleGraph(checkpointer.checkpointer);
    await graph.invoke(
      { ...ROLE_STATE, operation_id: "op-A" },
      { configurable: { thread_id: "thread-A" } },
    );
    await graph.invoke(
      { ...ROLE_STATE, operation_id: "op-B" },
      { configurable: { thread_id: "thread-B" } },
    );

    const a = await graph.getState({ configurable: { thread_id: "thread-A" } });
    const b = await graph.getState({ configurable: { thread_id: "thread-B" } });
    const envA = (a.values as { envelope?: Record<string, unknown> | null }).envelope;
    const envB = (b.values as { envelope?: Record<string, unknown> | null }).envelope;
    assert.equal(envA?.operation_id, "op-A");
    assert.equal(envB?.operation_id, "op-B");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("checkpointer: buildCheckpointer creates .runs directory if missing", () => {
  const runsDir = mkdtempSync(join(tmpdir(), "l3sf-checkpointer-createdir-"));
  const dbPath = join(runsDir, ".runs", "runs.db");
  try {
    const checkpointer = buildCheckpointer({ dbPath });
    assert.ok(existsSync(dbPath), "Sqlite file should be created eagerly");
    checkpointer.close();
  } finally {
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("checkpointer: threadIdForTicket derives <feature>-<NN> from the ticket filename", () => {
  // Matches the tracker layout `.scratch/<feature>/issues/<NN>-<slug>.md`.
  assert.equal(threadIdForTicket({ feature: "vercel-langgraph", ticketNN: "11" }), "vercel-langgraph-11");
  assert.equal(threadIdForTicket({ feature: "l3sf-v0", ticketNN: "04" }), "l3sf-v0-04");
  // Zero-padding is preserved verbatim — the NN is a filename segment, not a
  // numeric count.
  assert.equal(threadIdForTicket({ feature: "ci", ticketNN: "10" }), "ci-10");
});

test("checkpointer: checkpointer.close() releases the file lock", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "l3sf-checkpointer-close-"));
  const dbPath = join(runsDir, "runs.db");

  const first = buildCheckpointer({ dbPath });
  const graph1 = buildStubRoleGraph(first.checkpointer);
  await graph1.invoke({ ...ROLE_STATE, operation_id: "op-1" }, {
    configurable: { thread_id: "close-test" },
  });

  // Close should not throw
  first.close();

  // Re-opening the same db file should work (lock released)
  const second = buildCheckpointer({ dbPath });
  second.close();
  rmSync(runsDir, { recursive: true, force: true });
});

// The dispatch primitive's half of the contract: `runAgent` hands its
// `threadId` to the subgraph it hosts. Ticket /32 moved every role with a
// model loop onto the carrier, which keeps no LangGraph checkpoint, so this
// now rides on the deterministic roles. `ci` is the cheap host: an empty
// recipe needs no package.json and runs no command.
test("dispatch: runAgent threads threadId into the subgraph checkpoint", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "l3sf-checkpointer-dispatch-"));
  const workDir = mkdtempSync(join(tmpdir(), "l3sf-checkpointer-dispatch-work-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });
  const previous = process.env.L3SF_REPLAY_ENVELOPE;
  try {
    // No cassette: `ci` would take the replay fast path and never reach the
    // checkpointer.
    delete process.env.L3SF_REPLAY_ENVELOPE;
    await runAgent({
      role: "ci",
      prompt: "run ci",
      cwd: workDir,
      l3sfHomeOverride: runsDir,
      threadId: "ci-thread-0001",
      checkpointer,
    });
    const tuple = await checkpointer.checkpointer.getTuple({
      configurable: { thread_id: "ci-thread-0001" },
    });
    assert.ok(tuple !== undefined, "the dispatch's threadId must carry a checkpoint");
    const other = await checkpointer.checkpointer.getTuple({
      configurable: { thread_id: "not-this-thread" },
    });
    assert.equal(other, undefined, "the checkpoint must belong to the dispatch's thread");
  } finally {
    if (previous === undefined) delete process.env.L3SF_REPLAY_ENVELOPE;
    else process.env.L3SF_REPLAY_ENVELOPE = previous;
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("dispatch: runner-built checkpointer is closed after the run", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "l3sf-dispatch-close-"));
  const workDir = mkdtempSync(join(tmpdir(), "l3sf-dispatch-close-work-"));
  const previous = process.env.L3SF_REPLAY_ENVELOPE;
  try {
    delete process.env.L3SF_REPLAY_ENVELOPE;
    const envelope = await runAgent({
      role: "ci",
      prompt: "run ci",
      cwd: workDir,
      l3sfHomeOverride: runsDir,
    });
    assert.equal(envelope.kind, "ci");

    // The dispatch primitive built the checkpointer itself, so it must close
    // it after the run (the Sqlite connection holds a file lock). Re-opening
    // the same db file immediately proves the lock was released.
    const dbPath = join(runsDir, ".runs", "runs.db");
    assert.ok(existsSync(dbPath), "default checkpointer wrote to <l3sfHome>/.runs/runs.db");
    const reopened = buildCheckpointer({ dbPath });
    reopened.close();
  } finally {
    if (previous === undefined) delete process.env.L3SF_REPLAY_ENVELOPE;
    else process.env.L3SF_REPLAY_ENVELOPE = previous;
    rmSync(runsDir, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  }
});
