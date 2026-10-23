import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.ts';

const app = createApp();

function listen(): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ port, close: () => server.close() });
    });
    server.on('error', reject);
  });
}

function raw(port: number, path: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: 'GET', path, headers: { Accept: 'application/json' } },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: data }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('AC-1: GET /health returns 200 and {"status":"ok"}', async () => {
  const { port, close } = await listen();
  try {
    const r = await raw(port, '/health');
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body), { status: 'ok' });
  } finally {
    close();
  }
});

test('AC-3: GET / serves index.html with text/html; charset=utf-8', async () => {
  const { port, close } = await listen();
  try {
    const r = await raw(port, '/');
    assert.equal(r.status, 200);
    assert.match(String(r.headers['content-type']), /^text\/html; charset=utf-8/);
    assert.match(r.body, /<title>Todo<\/title>/);
  } finally {
    close();
  }
});

test('AC-4: GET /app.js serves app.js with a JavaScript content type', async () => {
  const { port, close } = await listen();
  try {
    const r = await raw(port, '/app.js');
    assert.equal(r.status, 200);
    const ct = String(r.headers['content-type']).toLowerCase();
    assert.ok(ct.includes('javascript'));
    assert.match(r.body, /fetch\("\/api\/todos"\)/);
  } finally {
    close();
  }
});

test('AC-5: missing file returns 404 JSON with no stack trace', async () => {
  const { port, close } = await listen();
  try {
    const r = await raw(port, '/does-not-exist.json');
    assert.equal(r.status, 404);
    assert.doesNotMatch(r.body, /at Object\.<anonymous>/);
    assert.doesNotMatch(r.body, /at http/);
    // JSON body must be parseable
    assert.doesNotThrow(() => JSON.parse(r.body));
  } finally {
    close();
  }
});

test('AC-6: literal traversal does not serve package.json', async () => {
  const { port, close } = await listen();
  try {
    const r = await raw(port, '/../package.json');
    assert.notEqual(r.status, 200);
    assert.doesNotMatch(r.body, /"name"\s*:\s*"todo-app"/);
  } finally {
    close();
  }
});

test('AC-6: encoded traversal does not serve package.json', async () => {
  const { port, close } = await listen();
  try {
    const r = await raw(port, '/%2e%2e/package.json');
    assert.notEqual(r.status, 200);
    assert.doesNotMatch(r.body, /"name"\s*:\s*"todo-app"/);
  } finally {
    close();
  }
});
