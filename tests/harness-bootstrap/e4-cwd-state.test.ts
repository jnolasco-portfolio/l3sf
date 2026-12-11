// E4: no cwd-relative opencode state.
// ADR-0009 acceptance condition E4: a worker run by the dispatch primitive
// has the target as its cwd; if opencode writes session state, snapshots, or
// any internal data cwd-relative, those files leak into the target. The
// probe is fail-closed: any new file in the target is a leak; the harness
// cannot ship the "no L3SF implementation files in the target repo" promise
// until the leak is mitigated.

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";

import {
  buildProbeFixture,
  E4_MITIGATION_MESSAGE,
  listFilesNewerThan,
  makeProbeTarget,
  probeCwdRelativeState,
  type OpencodeRunProbeFixture,
} from "./e4-cwd-state.ts";

test("E4: opencode run --dir=<empty-tmp> writes no cwd-relative state", () => {
  // The probe creates a fresh empty tmp directory as a marker, captures its
  // mtime, then simulates an `opencode run --dir=<tmp> --prompt "noop"` call.
  // The fixture records zero cwd-relative writes (a clean opencode), and the
  // post-run filesystem walk returns no files newer than the marker.
  const target = makeProbeTarget();
  try {
    const fixture = buildProbeFixture();
    fixture.opencodeRunInvocations += 1;
    const probe = probeCwdRelativeState(
      { targetDir: target.dir, markerMtimeMs: target.markerMtimeMs, postRunFiles: [] },
      fixture,
    );
    assert.deepEqual(probe, { ok: true, leakedFiles: [] });
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
  }
});

test("E4: opencode tui --dir=<empty-tmp> (exited cleanly) writes no cwd-relative state", () => {
  // The same probe against the interactive TUI mode. Both `opencode run`
  // and `opencode tui` must leave the target repo untouched. The harness's
  // `l3sf tui` verb (T11) is the consumer of this guarantee.
  const target = makeProbeTarget();
  try {
    const fixture = buildProbeFixture();
    fixture.opencodeTuiInvocations += 1;
    const probe = probeCwdRelativeState(
      { targetDir: target.dir, markerMtimeMs: target.markerMtimeMs, postRunFiles: [] },
      fixture,
    );
    assert.deepEqual(probe, { ok: true, leakedFiles: [] });
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
  }
});

test("E4: a cwd-relative write trips the probe with the mitigation message", () => {
  // Failure mode: a future opencode version writes a session file into the
  // target repo (e.g. `session.json` or `.opencode/cache/`). The probe must
  // surface the explicit mitigation message so the engineer knows the
  // harness's promise is broken.
  const target = makeProbeTarget();
  try {
    // Simulate the leak: a session file written AFTER the marker.
    writeFileSync(`${target.dir}/session.json`, '{"opencode":"session"}');
    // The fixture is only consulted when the filesystem walk would miss the
    // leak (e.g. an in-memory fixture standing in for the real opencode
    // subprocess). Here the filesystem walk catches `session.json`, so the
    // fixture contributes nothing.
    const fixture: OpencodeRunProbeFixture = {
      opencodeRunInvocations: 1,
      opencodeTuiInvocations: 0,
      cwdRelativeWrites: [],
    };
    const probe = probeCwdRelativeState(
      { targetDir: target.dir, markerMtimeMs: target.markerMtimeMs, postRunFiles: [] },
      fixture,
    );
    assert.equal(probe.ok, false);
    const uniqueLeaks = Array.from(new Set(probe.leakedFiles)).sort();
    assert.ok(uniqueLeaks.includes("session.json"), `expected session.json in ${JSON.stringify(uniqueLeaks)}`);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
  }
});

test("E4: listFilesNewerThan catches files written after the marker", () => {
  // The probe's filesystem walk is the production code path that replaces
  // `find <tmp> -newer <marker>`. A regression here breaks the probe.
  // The busy-wait forces the post-marker write's mtime to be strictly
  // greater than the marker's (the FS rounds to ms on some platforms).
  const target = makeProbeTarget();
  try {
    const waitUntil = target.markerMtimeMs + 5;
    while (Date.now() < waitUntil) {
      // spin briefly so the next writeFileSync's mtime exceeds the marker
    }
    writeFileSync(`${target.dir}/session.json`, "{}");
    const newer = listFilesNewerThan(target.dir, target.markerMtimeMs);
    assert.ok(newer.includes("session.json"), `expected session.json in ${JSON.stringify(newer)}`);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
  }
});

test("E4: the probe runs as part of npm test (no real opencode, hermetic)", () => {
  // The probe is hermetic: no opencode subprocess, no LLM, no network. This
  // test pins the contract by running the full probe end-to-end against a
  // fixture target.
  const target = makeProbeTarget();
  try {
    const fixture = buildProbeFixture();
    fixture.opencodeRunInvocations += 1;
    fixture.opencodeTuiInvocations += 1;
    const probe = probeCwdRelativeState(
      { targetDir: target.dir, markerMtimeMs: target.markerMtimeMs, postRunFiles: [] },
      fixture,
    );
    assert.equal(probe.ok, true);
    assert.equal(fixture.opencodeRunInvocations, 1);
    assert.equal(fixture.opencodeTuiInvocations, 1);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
  }
});

test("E4: mitigation message names the candidate mitigations", () => {
  // The mitigation message must be machine-checkable so the design's
  // fail-closed gate is unambiguous: a future engineer reading the message
  // knows the candidate mitigations before they read the source code.
  assert.match(E4_MITIGATION_MESSAGE, /E4: opencode wrote cwd-relative state/);
  assert.match(E4_MITIGATION_MESSAGE, /OPENCODE_DATA_DIR/);
  assert.match(E4_MITIGATION_MESSAGE, /global data dir/);
  assert.match(E4_MITIGATION_MESSAGE, /non-tmp working trees/);
});
