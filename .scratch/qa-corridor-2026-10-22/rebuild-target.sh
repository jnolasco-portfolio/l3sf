#!/usr/bin/env bash
# Rebuild the corridor target from scratch.
#
# WHY THIS FILE LIVES IN THE REPO
#
# The corridor target is a separate git repository under /tmp, and /tmp is
# wiped by host restarts. The first target was wiped mid-run on 2026-10-20;
# the second was wiped on 2026-10-22 after two tickets had reached `done`.
# Both times the rebuild script itself lived in /tmp and was wiped with the
# target, so the run could not be reproduced without rewriting this file from
# memory. It lives here now: the measurement's inputs are part of the
# measurement.
#
# WHAT IT BUILDS
#
#   /tmp/qa-todo-app — greenfield Node 24 + TypeScript + Express 5 + zod
#   scaffold, one feature request in `.scratch/todo-app/issues/`, a `l3sf.sh`
#   driver that carries the model route, and opencode skill registration so
#   the roles can load their skills from a repo outside L3SF_HOME.
#
# WHAT IT DOES NOT BUILD
#
#   The spec and the slice tickets. `l3sf drive` produces the spec from the
#   feature ticket (T02 -> T06), and the human gate at T08/T26 is the
#   operator's. This script stops at "the target is ready to be driven".
set -euo pipefail

L3SF_HOME="${L3SF_HOME:-/path/to/l3sf}"
TARGET="${1:-/tmp/qa-todo-app}"
FEATURE="todo-app"

if [ ! -f "$L3SF_HOME/bin/l3sf.ts" ]; then
  echo "L3SF_HOME does not look like a L3SF checkout: $L3SF_HOME" >&2
  exit 1
fi
if [ ! -f "$L3SF_HOME/.env" ]; then
  echo "missing $L3SF_HOME/.env — the driver sources it for the model route" >&2
  exit 1
fi

rm -rf "$TARGET"
mkdir -p "$TARGET/src" "$TARGET/tests" "$TARGET/public"
mkdir -p "$TARGET/.scratch/$FEATURE/issues" "$TARGET/.scratch/$FEATURE/corridor"
cd "$TARGET"

git init -q -b main
git config user.name "L3SF Corridor"
git config user.email "corridor@l3sf.invalid"

# ---------------------------------------------------------------------------
# The scaffold. Greenfield: no src/, no tests/ — the corpus the first ticket
# writes is the ticket's own work.
# ---------------------------------------------------------------------------
cat > package.json <<'JSON'
{
  "name": "todo-app",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc --noEmit",
    "test": "node --test"
  },
  "dependencies": {
    "express": "5.3.0",
    "zod": "4.6.7"
  },
  "devDependencies": {
    "@types/express": "^5.0.0",
    "@types/node": "^24.0.0",
    "typescript": "^5.9.0"
  }
}
JSON

cat > tsconfig.json <<'JSON'
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts", "tests/**/*.ts"]
}
JSON

cat > .gitignore <<'GITIGNORE'
node_modules/
dist/
.todos.json
# L3SF runtime artifact; machine-specific path
.opencode/opencode.json
GITIGNORE

# The static UI exists before the ticket: the feature is SERVING it, not
# writing it. Without these the slice has nothing to serve and the ticket
# would be testing its own fixtures.
cat > public/index.html <<'HTML'
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Todo</title>
  </head>
  <body>
    <h1>Todo</h1>
    <ul id="todos"></ul>
    <script src="/app.js" type="module"></script>
  </body>
</html>
HTML

cat > public/app.js <<'JS'
const list = document.querySelector("#todos");
fetch("/api/todos")
  .then((response) => response.json())
  .then((todos) => {
    for (const todo of todos) {
      const item = document.createElement("li");
      item.textContent = todo.title;
      list.append(item);
    }
  });
JS

cat > README.md <<'MD'
# todo-app

A small todo application: a CLI, an HTTP API, and a static UI, in TypeScript
on Node 24.

- `npm run build` — typecheck (`tsc --noEmit`)
- `npm test` — the suite (`node --test`)
MD

# ---------------------------------------------------------------------------
# The feature request. One ticket; the spec is the refine role's work.
# FR-1..FR-3 are numbered so the refine role's requirement-to-criterion
# coverage is observable (corridor-2026-10-22/09).
# ---------------------------------------------------------------------------
cat > ".scratch/$FEATURE/issues/01-static-assets.md" <<'TICKET'
# 01: Static assets for the todo app

**What to build:** A small Express 5 server in TypeScript on Node 24 that serves the todo app's static UI from `public/`, with a health endpoint.

The repository is greenfield: there is no `src/` yet. `express@5.3.0` and `zod@4.6.7` are installed, `npm run build` typechecks (`tsc --noEmit`), and `npm test` runs `node --test tests/`. Node 24 runs TypeScript directly, so tests may import `.ts` sources.

**FR-1 — the server.** `src/server.ts` builds an Express app and exports it for tests, and starts listening on `PORT` (default `3000`) when run directly. `GET /health` returns `200` with the JSON body `{"status":"ok"}`.

**FR-2 — the static UI.** The server serves `public/` at the site root. `GET /` returns `public/index.html` with a `text/html; charset=utf-8` content type. `GET /app.js` returns `public/app.js` with a JavaScript content type.

**FR-3 — missing files and containment.** A request for a file that does not exist returns `404` with a JSON body, never a stack trace. A traversal attempt (`/../package.json`, `/%2e%2e/package.json`) never serves a file outside `public/`.

**Blocked by:** None.

Status: needs-triage

- [ ] AC checklist (lifted from Source ## Testable Acceptance Criteria)

## Audit
TICKET

cat > ".scratch/$FEATURE/issues/02-slice-with-no-criterion.md" <<'TICKET'
# 02: Static assets, served without a criterion

**What to build:** Serve the static UI. This ticket exists to prove the
`TICKET_NO_ACCEPTANCE_CRITERIA` refusal: it points at the durable spec and
carries no acceptance criterion of its own.

**Source:** .scratch/todo-app/spec.md

**Blocked by:** None.

Status: needs-triage

## Audit
TICKET

# ---------------------------------------------------------------------------
# The driver. The model route is part of the result: the repository's `.env`
# is the route the engine is configured to use (reasoning on).
# ---------------------------------------------------------------------------
cat > l3sf.sh <<DRIVER
#!/usr/bin/env bash
set -euo pipefail
set -a
. "$L3SF_HOME/.env"
set +a
exec node --experimental-strip-types "$L3SF_HOME/bin/l3sf.ts" "\$@" --repo="$TARGET"
DRIVER
chmod +x l3sf.sh

npm install --silent --no-fund --no-audit

# Skill registration: from a repo outside L3SF_HOME, opencode's project-level
# walk finds no skills, so the roles cannot load them. This is the same call
# `l3sf setup` / `l3sf tui` make.
cat > /tmp/register-skills.mts <<REGISTER
import { ensureTargetSkillRegistration } from "$L3SF_HOME/lib/engine/verbs/opencode-skill-config.ts";
const written = ensureTargetSkillRegistration(process.argv[2]!, "$TARGET");
console.log("skill registration written:", written);
REGISTER
node --experimental-strip-types /tmp/register-skills.mts "$L3SF_HOME"

git add -A
git commit -q -m "chore: scaffold the todo app

express 5.3.0, zod 4.6.7, TypeScript 5.9, Node 24. The static UI and the
feature request exist; no src/ and no tests/ yet — those are the ticket's
work."

echo "target ready: $TARGET"
echo "  feature:  $FEATURE"
echo "  tickets:  01 (the feature), 02 (the guard probe)"
echo "  route:    $(grep -c L3SF_MODEL "$L3SF_HOME/.env") L3SF_MODEL line(s) in $L3SF_HOME/.env"
git -C "$TARGET" log --oneline -1
