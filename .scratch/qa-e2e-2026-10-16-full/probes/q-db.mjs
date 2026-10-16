import Database from "better-sqlite3";

const db = new Database(".runs/runs.db", { readonly: true, fileMustExist: true });
const thread = process.argv[2] ?? "todo-app-13";

const ns = db
  .prepare(
    "SELECT checkpoint_ns, count(*) AS n FROM checkpoints WHERE thread_id = ? GROUP BY checkpoint_ns",
  )
  .all(thread);
console.log("namespaces:", JSON.stringify(ns, null, 2));

// Which checkpoints carry a messages channel?
const rows = db
  .prepare(
    "SELECT checkpoint_ns, checkpoint_id, checkpoint FROM checkpoints WHERE thread_id = ? ORDER BY checkpoint_id",
  )
  .all(thread);
let withMsgs = 0;
const toolCalls = new Map();
for (const r of rows) {
  let cp;
  try {
    cp = JSON.parse(String(r.checkpoint));
  } catch {
    continue;
  }
  const msgs = cp.channel_values?.messages;
  if (Array.isArray(msgs) && msgs.length) {
    withMsgs++;
    for (const m of msgs) {
      const kw = m.kwargs ?? m;
      const tc = kw.tool_calls ?? m.tool_calls;
      if (Array.isArray(tc)) {
        for (const t of tc) {
          const key = t.name ?? t.function?.name ?? "?";
          toolCalls.set(key, (toolCalls.get(key) ?? 0) + 1);
        }
      }
    }
  }
}
console.log("checkpoints with messages:", withMsgs);
console.log(
  "tool call tally:",
  JSON.stringify([...toolCalls.entries()].sort((a, b) => b[1] - a[1])),
);
