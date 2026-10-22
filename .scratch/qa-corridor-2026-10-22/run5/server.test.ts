import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { app } from "../src/server.ts";

/**
 * Drive the exported Express app against a real ephemeral HTTP port so the
 * tests exercise the same module the server runs in production.
 */
async function drive(
  method: string,
  path: string
): Promise<{ status: number; contentType: string | null; body: string }> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address() as { port: number };
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method });
    const body = await res.text();
    return {
      status: res.status,
      contentType: res.headers.get("content-type"),
      body,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("FR-1: GET /health returns 200 with a JSON ok body", async () => {
  const res = await drive("GET", "/health");
  assert.equal(res.status, 200);
  assert.ok(res.contentType?.includes("application/json"));
  assert.deepEqual(JSON.parse(res.body), { status: "ok" });
});

test("FR-2: GET / serves public/index.html with an HTML content type", async () => {
  const res = await drive("GET", "/");
  assert.equal(res.status, 200);
  assert.ok(res.contentType?.includes("text/html"));
  assert.ok(res.body.includes("<h1>Todo</h1>"));
});

test("FR-2: GET /app.js serves the client script with a JavaScript content type", async () => {
  const res = await drive("GET", "/app.js");
  assert.equal(res.status, 200);
  assert.ok(
    res.contentType?.includes("javascript") ||
      res.contentType?.includes("text/plain")
  );
  assert.ok(res.body.includes("fetch(\"/api/todos\")"));
});

test("FR-3: a missing path returns a JSON 404, never a stack trace", async () => {
  const res = await drive("GET", "/nope");
  assert.equal(res.status, 404);
  assert.ok(res.contentType?.includes("application/json"));
  assert.ok(!res.body.includes("at "));
  assert.ok(!res.body.includes("TypeError"));
});

test("FR-3: a bare ../ traversal does not serve the repo package.json", async () => {
  const res = await drive("GET", "/../package.json");
  assert.notEqual(res.status, 200);
  assert.ok(!res.body.includes('"name": "todo-app"'));
});

test("FR-3: an encoded %2e%2e traversal does not serve the repo package.json", async () => {
  const res = await drive("GET", "/%2e%2e/package.json");
  assert.notEqual(res.status, 200);
  assert.ok(!res.body.includes('"name": "todo-app"'));
});
