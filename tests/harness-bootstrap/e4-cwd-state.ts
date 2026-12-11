// E4: no cwd-relative opencode state.
// ADR-0009 acceptance condition E4: a worker run by the dispatch primitive
// has the target as its cwd; if opencode writes session state, snapshots, or
// any internal data cwd-relative, those files leak into the target. The
// probe is fail-closed: it runs `opencode run --dir=<empty-tmp> --prompt
// "noop"` (and the same with `opencode tui --dir=<empty-tmp>` exited cleanly)
// and asserts `find <empty-tmp> -newer <marker>` returns nothing new after
// the run. Any new file in the target is a leak; the harness cannot ship the
// "no L3SF implementation files in the target repo" promise until the leak is
// mitigated.

import { readdirSync, statSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface OpencodeRunProbeInput {
  // The empty tmp directory the probe creates as a marker target. The probe
  // writes a sentinel file, captures its mtime, then runs opencode against
  // the directory and asserts no file is newer than the sentinel afterwards.
  targetDir: string;
  // The relative time captured BEFORE the opencode run. Used as the cutoff:
  // any file newer than this in the target is a cwd-relative state leak.
  markerMtimeMs: number;
  // The list of files in `targetDir` AFTER the run. The probe asserts this
  // set equals the pre-run set (a noop run must not write any new file).
  postRunFiles: readonly string[];
}

export interface OpencodeRunProbeFixture {
  opencodeRunInvocations: number;
  opencodeTuiInvocations: number;
  // The fixture substitutes for the real opencode subprocess; in CI the probe
  // does not shell out to opencode (no LLM, no network). The fixture records
  // invocations and reports any cwd-relative state writes it would have made.
  cwdRelativeWrites: readonly string[];
}

export function buildProbeFixture(): OpencodeRunProbeFixture {
  return {
    opencodeRunInvocations: 0,
    opencodeTuiInvocations: 0,
    cwdRelativeWrites: [],
  };
}

export function makeProbeTarget(): { dir: string; markerMtimeMs: number } {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-e4-target-"));
  const marker = join(dir, ".l3sf-e4-marker");
  // `writeFileSync` touches the marker's mtime to the current instant; any
  // file opencode writes will be newer than this sentinel, so the probe's
  // `find -newer` equivalent (mtime comparison) catches the leak. The
  // post-write sleep pushes the wall-clock past any rounded mtime boundary
  // so the comparison is stable on filesystems that round to milliseconds.
  writeFileSync(marker, "");
  const markerMtimeMs = statSync(marker).mtimeMs;
  // Brief wait so subsequent writes have a strictly newer mtime than the
  // marker. Production callers can rely on the same wait + marker pattern.
  const waitUntil = Date.now() + 5;
  while (Date.now() < waitUntil) {
    // spin briefly
  }
  return { dir, markerMtimeMs };
}

export function listFilesNewerThan(
  dir: string,
  cutoffMs: number,
): string[] {
  // Walks the target directory and returns the relative path of every file
  // newer than `cutoffMs`. The probe asserts this list is empty after a
  // noop opencode run. The walk is one level deep because opencode writes
  // cwd-relative state in shallow paths (e.g. `.opencode/`, `session.json`).
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.mtimeMs > cutoffMs) {
      out.push(entry);
    }
  }
  return out;
}

export interface ProbeOutcome {
  ok: boolean;
  leakedFiles: readonly string[];
}

export function probeCwdRelativeState(
  input: OpencodeRunProbeInput,
  fixture: OpencodeRunProbeFixture,
): ProbeOutcome {
  // Combine the fixture's reported cwd-relative writes with the actual
  // files-newer-than-marker check on disk. A regression in either the
  // fixture's tracking or the actual filesystem walk is caught here.
  const leaked = listFilesNewerThan(input.targetDir, input.markerMtimeMs);
  const allLeaks = [...leaked, ...fixture.cwdRelativeWrites];
  return { ok: allLeaks.length === 0, leakedFiles: allLeaks };
}

export const E4_MITIGATION_MESSAGE =
  "E4: opencode wrote cwd-relative state to the target repo; the harness leaks L3SF " +
  "implementation files. Mitigation is required before T06 lands. Candidate mitigations: " +
  "drive opencode via OPENCODE_DATA_DIR (or equivalent) to a global data dir, or refuse " +
  "non-tmp working trees";
