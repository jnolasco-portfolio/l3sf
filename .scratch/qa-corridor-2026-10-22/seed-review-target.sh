#!/usr/bin/env bash
# Seed a review-ready target from the corridor's `done` target.
#
# WHY: measuring the review role needs a ticket at `ready-for-review` with a real
# implementation commit, its T11 audit event and an approved spec. Driving the
# whole pipeline to get there costs refine + implement on every attempt and the
# implement role is the unstable one. The corridor's `done` target already holds
# exactly that state; this rewinds it to the moment before review ran.
#
# WHAT IT REWINDS: the ticket's `## Audit` keeps every event up to and including
# T13 (`ready-for-ci` -> `ready-for-review`) and drops the review, verify and
# merge events, and `Status:` goes back to `ready-for-review`. The git history is
# untouched: the implementation commit under review is still HEAD.
#
# Usage: seed-review-target.sh <new-target-dir> [source-target]
set -euo pipefail

DSF_HOME="${DSF_HOME:-/home/jnolasco/code/jnolasco/dark-factory}"
DEST="${1:?usage: seed-review-target.sh <new-target-dir> [source]}"
SRC="${2:-/tmp/qa-todo-app}"
TICKET=".scratch/todo-app/issues/01-static-assets.md"

if [ ! -f "$SRC/$TICKET" ]; then
  echo "source target has no ticket: $SRC/$TICKET" >&2
  exit 1
fi

rm -rf "$DEST"
cp -a "$SRC" "$DEST"
cd "$DEST"

# Rewrite the driver: the copy would otherwise drive the source target.
cat > dsf.sh <<DRIVER
#!/usr/bin/env bash
set -euo pipefail
set -a
. "$DSF_HOME/.env"
set +a
exec node --experimental-strip-types "$DSF_HOME/bin/dsf.ts" "\$@" --repo="$DEST"
DRIVER
chmod +x dsf.sh

# Keep the events up to and including T13, drop the rest, and set the status.
node --experimental-strip-types - "$TICKET" <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
const path = process.argv[2];
const text = readFileSync(path, "utf8");
const lines = text.split("\n");
const kept = [];
let sawT13 = false;
for (const line of lines) {
  if (line.startsWith("{")) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.transition_id === "T13") sawT13 = true;
    if (!sawT13 && event.transition_id !== "T13") { kept.push(line); continue; }
    if (event.transition_id === "T13") { kept.push(line); continue; }
    // Everything after T13 is review/verify/merge history: dropped.
    continue;
  }
  if (line.startsWith("Status:")) { kept.push("Status: ready-for-review"); continue; }
  kept.push(line);
}
if (!sawT13) { console.error("seed: the ticket has no T13 event; cannot rewind"); process.exit(1); }
writeFileSync(path, kept.join("\n"), "utf8");
NODE

grep -q "^Status: ready-for-review$" "$TICKET" || { echo "seed: status not rewound" >&2; exit 1; }
echo "review-ready target: $DEST"
echo "  head:   $(git log --oneline -1)"
echo "  status: $(grep '^Status:' "$TICKET")"
echo "  events: $(grep -c '^{' "$TICKET")"
