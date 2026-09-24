# CI (dsf-ci)

**Role:** Inline CI via `lib/ci-runner.ts` + `lib/ci-classification.ts`. Runs at `ready-for-ci`. Produces `ci_analysis` (agent `dsf-orchestrator`).

**Subgraph:** `lib/engine/langgraph/subgraphs/ci.ts`.
**Prompt:** `lib/engine/langgraph/prompts/dsf-ci.md`.
**Key behaviors:** `ciStepsFromPackage`; `runCi`; `recommendCiAnalysis`; artifacts `test-report` + `build-log`; classification routes T13 (passed), T14 (reproducible failure → `ready-to-implement`), T16 (other failure → `awaiting-human-decision`).
