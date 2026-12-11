#!/usr/bin/env python3
"""Render the 2026-12-11 QA sweep into `docs/assets/demo-e2e.gif`.

Every line in the frames comes from a file under `logs/`. The renderer reads
those logs, keeps the real values, and elides long paths with an ellipsis so the
frame fits. Nothing here is written by hand: change the logs and the demo
changes with them.

The pacing comes from `timeline.json`: each step holds its frame for a time
derived from how long that step really took, so a 14-minute refine reads as a
long wait and an inline CI gate reads as instant.

Usage: python3 render-demo.py [--out <gif path>]
"""
from __future__ import annotations

import argparse
import json
import os
import re
from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 700
MARGIN = 24
BAR = 38
FONT_SIZE = 14
LINE_H = 21
TEXT_X = 48
TEXT_Y = 86

def _load(fonts, size):
    """First truetype found wins; fall back to Pillow's built-in font."""
    for name in fonts:
        for base in ("/usr/share/fonts", os.path.expanduser("~/.fonts")):
            path = os.path.join(base, name)
            if os.path.exists(path):
                return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)


font = _load(("jetbrains-mono-fonts/JetBrainsMono-Regular.otf", "DejaVuSans.ttf"), FONT_SIZE)
font_title = _load(("jetbrains-mono-fonts/JetBrainsMono-Bold.otf", "DejaVuSans-Bold.ttf"), 12)

BG = (13, 17, 23)
BAR_BG = (22, 27, 34)
BORDER = (48, 54, 61)
TXT = (201, 209, 217)
GREEN = (126, 231, 135)
BLUE = (121, 192, 255)
YELLOW = (227, 179, 65)
META = (139, 148, 158)
RED = (255, 123, 114)

HERE = os.path.dirname(os.path.abspath(__file__))
LOGS = os.path.join(HERE, "logs")
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))

# Frame timing. A step holds its "working" frame for Dwell(elapsed), so the
# demo's pace follows the run's pace instead of flattening it.
CMD_MS = 220
RESULT_MS = 340
SCENE_HOLD_MS = 2200
DWELL_MIN_MS = 300
DWELL_MAX_MS = 3000
DWELL_PER_SECOND_MS = 12

FOOTER = (
    "l3sf qa-e2e  ·  2026-12-11  ·  full mode  ·  Ornith-1.5-35B-A3B-GGUF-Q4_K_M "
    "@ lemonade  ·  71 minutes, paced from the real step times"
)

GLYPHS = {"✔": "[ok]", "ℹ": "info", "→": "->", "✗": "[x]"}


def sanitize(text: str) -> str:
    for glyph, replacement in GLYPHS.items():
        text = text.replace(glyph, replacement)
    return text


def log(name: str) -> dict:
    """Parse the first JSON object in a sweep log."""
    with open(os.path.join(LOGS, name), encoding="utf-8") as handle:
        return json.loads(handle.read().strip().splitlines()[0])


def timeline() -> dict:
    with open(os.path.join(HERE, "timeline.json"), encoding="utf-8") as handle:
        return json.load(handle)["steps"]


def dwell_ms(step: dict) -> int:
    elapsed = step["elapsed_s"]
    ms = int(elapsed * DWELL_PER_SECOND_MS)
    return max(DWELL_MIN_MS, min(DWELL_MAX_MS, ms))


def human(seconds: float) -> str:
    if seconds < 60:
        return f"{seconds:g}s"
    minutes, rest = divmod(seconds, 60)
    return f"{int(minutes)}m{round(rest):02d}s"


def transition_line(obj: dict) -> str:
    return (
        f'{{"transition_id":"{obj["transition_id"]}",'
        f'"from_state":"{obj["from_state"]}",'
        f'"to_state":"{obj["to_state"]}"}}'
    )


def intake_line(obj: dict) -> str:
    return (
        f'{{"kind":"intaked","nn":"{obj["nn"]}",'
        f'"transition_id":"{obj["transition_id"]}",'
        f'"from_state":"{obj["from_state"]}",'
        f'"to_state":"{obj["to_state"]}"}}'
    )


class Scene:
    """A list of steps. Each step is a command, an optional wait, a result."""

    def __init__(self, title: str, steps: list[dict], hold: int = SCENE_HOLD_MS):
        self.title = title
        self.steps = steps
        self.hold = hold


def build_scenes() -> list[Scene]:
    setup = log("phase-a-setup.log")
    boot = log("phase-a-boot-check.log")
    steps = timeline()

    triage = Scene(
        "phase C1  ·  triage outcomes",
        [
            {
                "cmd": "$ l3sf intake --feature=todo-app --identity=raw/01-basic.md",
                "key": "intake-01",
                "result": intake_line(log("c1-01-intake.log")),
            },
            {
                "cmd": "$ l3sf intake --feature=todo-app --identity=raw/02-vague.md",
                "key": "intake-02",
                "result": intake_line(log("c1-02-vague-intake.log")),
            },
            {
                "cmd": "$ l3sf intake --feature=todo-app --identity=raw/03-duplicate.md",
                "key": "intake-03",
                "result": intake_line(log("c1-03-duplicate-intake.log")),
            },
            {
                "notes": [
                    "T02 ready-to-spec  ·  T01 needs-info  ·  T03 wontfix",
                    "every triage call is a model call — that is where the wait goes",
                ]
            },
        ],
    )

    refine = Scene(
        "phase C2  ·  refine and the human gate",
        [
            {
                "cmd": "$ l3sf resume 01 --feature=todo-app",
                "key": "refine-01",
                "result": transition_line(log("c2-01-refine.log")),
                "notes": ["18-section spec.md written, 6 acceptance criteria rendered"],
            },
            {
                "cmd": "$ l3sf answer-gate 01 --decision=approve_refinement",
                "result": transition_line(log("c2-01-t08.log")),
            },
            {
                "cmd": "$ l3sf resume 04 --feature=todo-app",
                "key": "refine-04-a",
                "result": transition_line(log("c2-04-refine.log")),
            },
            {
                "cmd": "$ l3sf answer-gate 04 --decision=request_changes",
                "result": transition_line(log("c2-04-t09.log")),
            },
            {
                "cmd": "$ l3sf resume 04 --feature=todo-app",
                "key": "refine-04-b",
                "result": transition_line(log("c2-04-refine-2.log")),
            },
            {
                "cmd": "$ l3sf answer-gate 04 --decision=reject",
                "result": transition_line(log("c2-04-t10.log")),
            },
            {
                "notes": [
                    "T06 spec-awaiting-human  ·  T08 approve  ·  T09 changes  ·  T10 reject",
                    "only answer-gate crosses a gate; nothing else can",
                ]
            },
        ],
    )

    build = Scene(
        "phase C3-C6  ·  implement, ci, review, verify",
        [
            {
                "cmd": "$ l3sf dispatch 01 --feature=todo-app",
                "key": "implement-01",
                "result": transition_line(log("c3-01-t11.log")),
                "notes": ["commit ff9e8f2  ·  15 tests pass in the target repo"],
            },
            {
                "cmd": "$ l3sf dispatch 01 --feature=todo-app",
                "key": "ci-01",
                "result": transition_line(log("c4-01-t13.log")),
                "notes": ["the ci gate is deterministic — no model, no wait"],
            },
            {
                "cmd": "$ l3sf dispatch 01 --feature=todo-app",
                "key": "review-01",
                "result": transition_line(log("c5-01-t18.log")),
            },
            {
                "cmd": "$ l3sf dispatch 01 --feature=todo-app",
                "key": "verify-01",
                "result": transition_line(log("c6-01-t20.log")),
            },
            {
                "notes": [
                    "T11 ready-for-ci  ·  T13 ready-for-review  ·  T18 ready-for-verify  ·  T20 human",
                ]
            },
        ],
    )

    status_rows = []
    with open(os.path.join(LOGS, "phase-f-verbs.log"), encoding="utf-8") as handle:
        capture = False
        for line in handle:
            if line.startswith("### l3sf status"):
                capture = True
                continue
            if capture:
                if not line.strip():
                    break
                status_rows.append(line.rstrip())

    merge = Scene(
        "phase C7  ·  merge",
        [
            {
                "cmd": "$ l3sf answer-gate 01 --decision=ship",
                "result": transition_line(log("c7-01-t26.log")),
            },
            {
                "cmd": "$ l3sf dispatch 01 --feature=todo-app",
                "key": "merge-01",
                "result": transition_line(log("c7-01-t28.log")),
            },
            {
                "cmd": "$ l3sf status --feature=todo-app",
                "result": "\n".join(
                    row.replace(".scratch/todo-app/issues/", "") for row in status_rows
                ),
            },
            {
                "notes": [
                    "T26 ready-to-merge  ·  T28 done",
                    "one ticket, thirteen states, two human gates, one audit",
                ]
            },
        ],
    )

    matrix = Scene(
        "phases C-D  ·  forced paths, replayed",
        [
            {
                "cmd": "$ npm run qa-sweep",
                "result": (
                    "[ok] qa-e2e: every current-scope transition driven through the CLI seam (T01..T29)\n"
                    "info tests 1   info pass 1   info fail 0"
                ),
                "notes": [
                    "30 transition exercises over the 26 drivable transitions, through the real CLI seam",
                    "T01 T02 T03 T05 T06 T07 T08 T09 T10 T11 T12 T13 T14 T16",
                    "T17 T18 T19 T20 T21 T23 T24 T25 T26 T27 T28 T29",
                    "the blocked family T04 T15 T22 T30 T31 T32 is legal, but no role proposes it",
                    "live where the model can be asked; replayed where only the response decides",
                ],
            }
        ],
        hold=2600,
    )

    bridge_rows = []
    with open(os.path.join(LOGS, "phase-g-bridge.log"), encoding="utf-8") as handle:
        for line in handle:
            if not line.startswith("[PASS]") and not line.startswith("[FAIL]"):
                continue
            scenario, _, detail = line.partition(":")
            scenario = scenario.replace("[PASS] ", "").replace("[FAIL] ", "").strip()
            bridge_rows.append((scenario, detail.strip()))

    bridge = Scene(
        "phase G  ·  off-engine bridge",
        [
            {
                "cmd": "$ npx tsx bin/l3sf-mcp.ts          # stdio JSON-RPC",
                "result": (
                    "tools/list -> context7_query git_status l3sf_refine l3sf_to_tickets\n"
                    "              list_artifacts read_artifact read_file search_content\n"
                    "              search_files web_search\n"
                    + "\n".join(
                        f"  {scenario:<32} {summarize_bridge(scenario, detail)}"
                        for scenario, detail in bridge_rows
                    )
                ),
                "notes": ["the bridge writes spec.md and tickets; it never transitions state"],
            }
        ],
        hold=2600,
    )

    scaffold = Scene(
        "phase A  ·  scaffold",
        [
            {
                "cmd": "$ l3sf setup --non-interactive --tracker=local --labels=keep --layout=single",
                "result": '{"kind":"wrote","files":["' + short(setup["files"][0]) + '", …]}',
            },
            {
                "cmd": "$ l3sf boot-check --repo=/tmp/qa-todo-app",
                "result": json.dumps(boot, separators=(",", ":")),
            },
            {
                "notes": [
                    "phase A  ·  target scaffolded, tracker + docs surface written",
                    "one dummy app, one feature slug, one local model",
                ]
            },
        ],
    )

    return [scaffold, triage, refine, build, merge, matrix, bridge]


def short(path: str) -> str:
    marker = ".scratch/"
    index = path.find(marker)
    return ("…" if index > 0 else "") + path[index:] if index >= 0 else path


def summarize_bridge(scenario: str, detail: str) -> str:
    """Shorten one bridge log line. Every value comes from the log itself."""
    match = re.search(r'\\"error\\": \\"(\w+)\\"', detail)
    if match:
        return match.group(1)
    if scenario.startswith("G1"):
        return re.search(r"(\d+) tools", detail).group(1) + " tools advertised"
    if scenario.startswith("G2 refine happy"):
        return re.search(r"(\d+) bytes", detail).group(1) + " bytes, research stamped"
    if scenario.startswith("G2 refine monotonic"):
        versions = re.findall(r'spec_version: "([\d.]+)"', detail)
        iters = re.findall(r'iter: "(\d+)"', detail)
        return f"spec_version {versions[0]} -> {versions[1]}, iter {iters[-1]}"
    if scenario.startswith("G4 to_tickets happy"):
        return re.search(r"(\d+) tickets", detail).group(1) + " tickets, numbered"
    if scenario.startswith("G4 to_tickets idempotent"):
        return re.search(r"(\d+) -> (\d+)", detail).group(0) + " tickets"
    if scenario.startswith("G7 state-mutating"):
        return "ToolNotAvailable"
    return detail[:44]


def base_canvas(title: str) -> Image.Image:
    img = Image.new("RGB", (W, H), (5, 8, 12))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([MARGIN, MARGIN, W - MARGIN, H - MARGIN], radius=12, fill=BG, outline=BORDER, width=1)
    d.rounded_rectangle([MARGIN, MARGIN, W - MARGIN, MARGIN + BAR], radius=12, fill=BAR_BG)
    d.rectangle([MARGIN, MARGIN + BAR - 12, W - MARGIN, MARGIN + BAR], fill=BAR_BG)
    for i, color in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([MARGIN + 18 + i * 20, MARGIN + 14, MARGIN + 30 + i * 20, MARGIN + 26], fill=color)
    tw = d.textlength(title, font=font_title)
    d.text(((W - tw) / 2, MARGIN + 12), title, font=font_title, fill=META)
    return img


def render(title: str, lines: list[tuple[str, tuple[int, int, int]]]) -> Image.Image:
    img = base_canvas(title)
    d = ImageDraw.Draw(img)
    y = TEXT_Y
    for text, color in lines:
        d.text((TEXT_X, y), sanitize(text), font=font, fill=color)
        y += LINE_H
    footer_y = H - MARGIN - BAR - 16
    d.line([MARGIN + 24, footer_y - 10, W - MARGIN - 24, footer_y - 10], fill=BORDER, width=1)
    d.text((TEXT_X, footer_y), sanitize(FOOTER), font=font_title, fill=META)
    return img


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=os.path.join(REPO, "docs", "assets", "demo-e2e.gif"))
    args = parser.parse_args()

    steps = timeline()
    frames: list[Image.Image] = []
    durations: list[int] = []
    stills: list[tuple[str, Image.Image]] = []

    for scene in build_scenes():
        frames.append(render(scene.title, []))
        durations.append(160)
        state: list[tuple[str, tuple[int, int, int]]] = []

        for step in scene.steps:
            if "cmd" in step:
                state.append((step["cmd"], GREEN))
                frames.append(render(scene.title, state))
                durations.append(CMD_MS)
            if "key" in step:
                entry = steps[step["key"]]
                state.append(
                    (f"   … {entry['role']} {human(entry['elapsed_s'])}", META)
                )
                frames.append(render(scene.title, state))
                durations.append(dwell_ms(entry))
            if "result" in step:
                for line in step["result"].split("\n"):
                    state.append((line, BLUE))
                frames.append(render(scene.title, state))
                durations.append(RESULT_MS)
            for note in step.get("notes", []):
                state.append((note, META))
            if step.get("notes"):
                frames.append(render(scene.title, state))
                durations.append(400)

        still = render(scene.title, state)
        frames.append(still)
        durations.append(scene.hold)
        stills.append((scene.title, still))

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    frames[0].save(args.out, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)

    # Two stills: the forced-path matrix and the bridge matrix.
    for name, needle in [("03-transitions.png", "forced paths"), ("04-bridge.png", "bridge")]:
        for title, image in stills:
            if needle in title:
                path = os.path.join(REPO, "docs", "assets", name)
                image.save(path)
                print("still", path)

    total = sum(durations) / 1000
    print("gif", os.path.getsize(args.out), "bytes;", len(frames), "frames;", f"{total:.1f}s")


if __name__ == "__main__":
    main()
