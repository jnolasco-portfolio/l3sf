import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "..", "public");

export const app = express();

// FR-1: health check for deployment/load-balancer probes.
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// FR-2: serve the static UI at the site root. fallthrough: true makes the
// static layer call next() for unmatched paths so the JSON 404 below runs.
app.use(express.static(publicDir, { fallthrough: true }));

// FR-3: a catch-all that answers missing paths with a clean JSON 404 instead of
// a stack trace. serve-static falls through on 403 traversal, so this also
// contains encoded/bare ../ traversal without leaking internals.
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Only bind a port when this module is the process entry point, so tests can
// import the app without starting a listener.
const rawPort = process.env.PORT;
const normalizedPort = Number(rawPort || 3000) || 3000;
const isEntryPoint = process.argv[1] === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  const server = app.listen(normalizedPort, () => {
    console.log(`todo-app listening on port ${normalizedPort}`);
  });
  server.on("error", (err: Error) => {
    console.error("Failed to start todo-app server:", err.message);
    process.exit(1);
  });
}
