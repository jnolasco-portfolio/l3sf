import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(__dirname, "..", "public");

export function createApp(): express.Express {
  const app = express();

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Serve public/ at the site root. express.static's send() machinery
  // rejects decoded ".." / "%2e%2e" traversal with 403 before filesystem
  // access and falls through to next() for unmatched URLs.
  app.use(express.static(publicDir));

  // Catch-all JSON 404 so missing files never surface a stack trace.
  app.use((_req, res) => {
    res.status(404).json({ error: "not found" });
  });

  return app;
}

export const app = createApp();

// Start listening only when run directly (not when imported by tests).
const port = process.env.PORT ? Number(process.env.PORT) : 3000;
if (import.meta.url === `file://${process.argv[1]}`) {
  app.listen(port, () => {
    console.log(`todo server listening on port ${port}`);
  });
}
