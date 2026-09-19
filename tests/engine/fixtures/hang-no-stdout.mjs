#!/usr/bin/env node
// Fixture (c): the worker never writes stdout and never exits. The dispatch
// primitive's idle watchdog must kill it and surface TIMEOUT.
setInterval(() => {}, 1000);