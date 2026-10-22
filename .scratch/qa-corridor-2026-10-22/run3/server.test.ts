import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// The exported app (does not start listening on import).
import { app } from "../src/server.ts";

const here = dirname(fileURLToPath(import.meta.url));
const serverPath = resolve(here, "../src/server.ts");

function portOf(server: http.Server): number {
  const addr = server.address();
  if (typeof addr === "string") {
    throw new Error(`unexpected address ${addr}`);
  }
  if (!addr) {
    throw new Error("server address is null");
  }
  return addr.port;
}

function listen(port = 0): http.Server {
  return app.listen(port);
}

type Raw = { status: number; body: string; contentType: string | null };

function rawGet(port: number, path: string): Promise<Raw> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path }, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: data, contentType: res.headers["content-type"] ?? null }),
        );
      })
      .on("error", reject);
  });
}

test("GET /health returns 200 and a JSON body equal to {\"status\":\"ok\"}", async () => {
  const server = listen();
  try {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok" });
  } finally {
    server.close();
  }
});

test("GET / serves public/index.html with text/html; charset=utf-8", async () => {
  const server = listen();
  try {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^text\/html; charset=utf-8$/);
  } finally {
    server.close();
  }
});

test("GET /app.js serves public/app.js with a JavaScript content type", async () => {
  const server = listen();
  try {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/app.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /javascript/);
  } finally {
    server.close();
  }
});

test("a nonexistent file returns 404 with a JSON body and no stack trace", async () => {
  const server = listen();
  try {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/nope.json`);
    assert.equal(res.status, 404);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    const body = await res.json();
    assert.ok(typeof body === "object" && body !== null);
    assert.doesNotMatch(JSON.stringify(body), /at .*\(.*:\d+:\d+\)/);
  } finally {
    server.close();
  }
});

test("traversal never serves a file outside public/", async () => {
  const server = listen();
  try {
    const port = portOf(server);
    for (const p of ["/../package.json", "/%2e%2e/package.json"]) {
      const res = await rawGet(port, p);
      assert.doesNotMatch(res.body, /"name":\s*"todo-app"/, `traversal escaped public/ via ${p}`);
    }
  } finally {
    server.close();
  }
});

test("listens on 3000 when PORT is unset", async () => {
  const proc = spawn("node", [serverPath], { env: { ...process.env, PORT: "" }, stdio: "ignore" });
  try {
    await waitForHealth(3000);
    const res = await rawGet(3000, "/health");
    assert.equal(res.status, 200);
  } finally {
    proc.kill();
  }
});

test("listens on PORT when set", async () => {
  const proc = spawn("node", [serverPath], { env: { ...process.env, PORT: "8137" }, stdio: "ignore" });
  try {
    await waitForHealth(8137);
    const res = await rawGet(8137, "/health");
    assert.equal(res.status, 200);
  } finally {
    proc.kill();
  }
});

async function waitForHealth(port: number, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await rawGet(port, "/health");
      if (res.status === 200) return;
    } catch {
      // server not up yet
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`server did not become healthy on port ${port}`);
}
