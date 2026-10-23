import express, { type Express } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

/**
 * Build the todo-app Express application.
 *
 * The app is exported so the test suite can drive it in-process. When run
 * directly (not imported) it listens on `PORT` (default `3000`).
 */
export function createApp(): Express {
  const app = express();

  // FR-1: liveness probe.
  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  // FR-2: serve the static UI at the site root. dotfiles:'ignore' makes
  // dotfiles resolve to 404 instead of leaking them.
  app.use(express.static(PUBLIC_DIR, { dotfiles: 'ignore' }));

  // FR-3: missing files return a JSON 404 (never the default HTML page).
  app.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  // Centralized error handler: 500 JSON, never a stack trace or filesystem path.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((_err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: 'internal server error' });
  });

  return app;
}

const app = createApp();

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`todo-app server listening on port ${port}`);
  });
}

export default app;
