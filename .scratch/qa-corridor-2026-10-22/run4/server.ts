import express from 'express';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(__dirname, '..', 'public');

/**
 * The Express 5 app. Exported as a named export so tests can drive it via
 * `app.listen(0)` without the process binding a port on import.
 */
export const app = express();

// Health check must be registered before the static mount so it is not
// shadowed by express.static's fall-through 404.
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Serve the static UI from public/. serve-static@2/send block `..` traversal
// with a 403 and default dotfiles to `ignore`; the default charset (utf-8)
// yields the `text/html; charset=utf-8` / `text/javascript; charset=utf-8`
// content types the acceptance criteria require. Client errors (404s) fall
// through to the JSON 404 handler below.
app.use(express.static(publicDir));

// JSON 404 for any unmatched route — never an HTML stack trace.
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// JSON error handler — swallow internals rather than leaking a stack trace.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use(
  (_err: unknown, _req: import('express').Request, res: import('express').Response, _next: import('express').NextFunction) => {
    res.status(500).json({ error: 'Internal server error' });
  },
);

const port = Number(process.env.PORT ?? 3000);

// Only bind a socket when run directly; import stays side-effect-free.
// `process.argv[1]` is a bare path (not a file:// URL) when the module is
// imported by the test runner, and may be relative when run directly, so
// resolve it to an absolute path before comparing against the module URL.
const mainPath = process.argv[1];
if (
  mainPath &&
  fileURLToPath(import.meta.url) === resolve(process.cwd(), mainPath)
) {
  app.listen(port, () => {
    console.log(`todo-app listening on port ${port}`);
  });
}
