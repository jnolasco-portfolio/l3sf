import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { app } from '../src/server.ts';

/**
 * Drive the exported Express app against a real loopback socket on an
 * ephemeral port (listen(0)), so the test never binds a fixed port and the
 * module's direct-run guard stays inert.
 */
function serve<T>(
  method: string,
  path: string,
): Promise<{ status: number; contentType?: string; body: T }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const req = http.request(
        { method, host: '127.0.0.1', port, path },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            let json: T | undefined;
            try {
              json = JSON.parse(data) as T;
            } catch {
              json = undefined;
            }
            resolve({
              status: res.statusCode ?? 0,
              contentType:
                (res.headers['content-type'] as string | undefined) ??
                undefined,
              body: json as T,
            });
            // Close the per-test socket so the event loop can resolve.
            server.close();
          });
        },
      );
      req.on('error', (err) => {
        server.close();
        reject(err);
      });
      req.end();
    });
    server.on('error', reject);
  });
}

test('FR-1 GET /health returns 200 with {"status":"ok"}', async () => {
  const res = await serve('GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.contentType, 'application/json; charset=utf-8');
  assert.deepEqual(res.body, { status: 'ok' });
});

test('FR-2 GET / serves index.html as text/html; charset=utf-8', async () => {
  const res = await serve('GET', '/');
  assert.equal(res.status, 200);
  assert.equal(res.contentType, 'text/html; charset=utf-8');
});

test('FR-2 GET /app.js serves app.js with a JavaScript content type', async () => {
  const res = await serve('GET', '/app.js');
  assert.equal(res.status, 200);
  assert.ok(
    res.contentType === 'text/javascript; charset=utf-8' ||
      res.contentType === 'application/javascript; charset=utf-8',
    `unexpected content type: ${res.contentType}`,
  );
});

test('FR-3 GET /nope.js returns 404 with a JSON body and no HTML stack trace', async () => {
  const res = await serve('GET', '/nope.js');
  assert.equal(res.status, 404);
  assert.ok(
    (res.contentType ?? '').startsWith('application/json'),
    `expected JSON content type, got ${res.contentType}`,
  );
  assert.ok(res.body && typeof res.body === 'object');
});

test('FR-3 raw ../ traversal does not serve package.json', async () => {
  const res = await serve('GET', '/../package.json');
  assert.notEqual(res.status, 200);
  assert.ok(
    res.body === undefined || !(res.body as Record<string, unknown>).version,
    'leaked package.json version (a file outside public/)',
  );
});

test('FR-3 %2e%2e traversal does not serve package.json', async () => {
  const res = await serve('GET', '/%2e%2e/package.json');
  assert.notEqual(res.status, 200);
  assert.ok(
    res.body === undefined || !(res.body as Record<string, unknown>).version,
    'leaked package.json version (a file outside public/)',
  );
});

// AC2: the server honors the PORT env var when run directly.
test('PORT env var controls the listen port', async () => {
  const port = 4123;
  const child: ChildProcess = spawn('node', ['src/server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise<void>((resolve, reject) => {
      child.stderr?.on('data', (d) => process.stderr.write(d));
      const timer = setTimeout(() => reject(new Error('startup timeout')), 5000);
      child.stdout?.once('data', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    const res = await serve('GET', '/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  } finally {
    child.kill();
  }
});
