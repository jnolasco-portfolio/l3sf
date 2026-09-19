#!/usr/bin/env node
// Fixture (b): the worker exits 1 and writes nothing to stdout. The dispatch
// primitive must surface ENVELOPE_EXTRACTION_FAILED (no <agent_result> block).
process.stderr.write("fixture: failing worker with no agent_result block\n");
process.exit(1);