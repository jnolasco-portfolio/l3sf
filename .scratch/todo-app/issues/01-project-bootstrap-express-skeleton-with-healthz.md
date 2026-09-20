Status: needs-triage

# Project bootstrap — Express skeleton with /healthz

Stand up the backend foundation so subsequent tickets have something to run against.

## Scope

- A fresh Node project, written in TypeScript, executed with `tsx` (no build step required for `npm run dev`).
- `package.json` with the following scripts (each must exit 0 in this ticket):
  - `npm run dev` — boots the Express app on `process.env.PORT || 3000`.
  - `npm test` — currently a no-op that exits 0; subsequent tickets will extend this.
- A single endpoint `GET /healthz` that returns `{"status":"ok"}` with HTTP 200.
- `tsconfig.json` configured for `tsx` execution (CommonJS modules, ES2022 target, strict mode on).
- `.gitignore` covering `node_modules/`, `*.log`, `.env`, and any DB files.

## Out of scope

- Persistence layer (covered by ticket 02).
- Routing beyond `/healthz` (ticket 03).
- Frontend (ticket 04).

## Acceptance criteria

- `npm run dev` boots without error.
- `curl http://localhost:3000/healthz` returns `{"status":"ok"}` with HTTP 200.
- `npm test` exits 0.
- `npm install && npm run dev && curl -s http://localhost:3000/healthz` is a self-contained, repeatable demo.

## Audit
{"event_id":"0a90f6c4-e929-4f32-9d43-fe87a7ecb740","ticket_id":"/home/jnolasco/code/jnolasco/dark-factory/.scratch/todo-app/issues/01-project-bootstrap-express-skeleton-with-healthz.md","event_type":"note","transition_id":"","from_state":"","to_state":"","actor_type":"orchestrator","actor_id":"dsf-orchestrator","operation_id":"","reason":"intake normalized: local (/home/jnolasco/code/jnolasco/dark-factory/.scratch/todo-app/issues/01-project-bootstrap-express-skeleton-with-healthz.md)","evidence_refs":[{"artifact_id":"/home/jnolasco/code/jnolasco/dark-factory/.scratch/todo-app/issues/01-project-bootstrap-express-skeleton-with-healthz.md"}],"timestamp":"2026-09-20T16:19:39.791Z"}
{"event_id":"evt-dispatch-0001","ticket_id":"/home/jnolasco/code/jnolasco/dark-factory/.scratch/todo-app/issues/01-project-bootstrap-express-skeleton-with-healthz.md","event_type":"rejection","transition_id":"","from_state":"needs-triage","to_state":"needs-triage","actor_type":"agent","actor_id":"dsf-triage","operation_id":"triage-01-project-bootstrap-express-skeleton-with-healthz","reason":"transition T02 references stale evidence: some evidence_refs do not resolve to artifacts produced in this agent_result","evidence_refs":[{"artifact_id":"/home/jnolasco/code/jnolasco/dark-factory/.scratch/todo-app/issues/01-project-bootstrap-express-skeleton-with-healthz.md"}],"timestamp":"2026-09-20T16:19:39.792Z"}
