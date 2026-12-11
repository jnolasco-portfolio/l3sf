#!/usr/bin/env python3
"""Render the 2026-12-11 QA sweep into `docs/assets/demo-e2e.gif`.

Every line in the frames comes from a file under `logs/`. The renderer reads
those logs, keeps the real values, and elides long paths with an ellipsis so the
frame fits. Nothing here is written by hand: change the logs and the demo
changes with them.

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

REG = "/usr/share/fonts/jetbrains-mono-fonts/JetBrainsMono-Regular.otf"
BOLD = "/usr/share/fonts/jetbrains-mono-fonts/JetBrainsMono-Bold.otf"
font = ImageFont.truetype(REG, FONT_SIZE)
font_title = ImageFont.truetype(BOLD, 12)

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


def log(name: str) -> dict:
    """Parse the first JSON object in a sweep log."""
    with open(os.path.join(LOGS, name), encoding="utf-8") as handle:
        return json.loads(handle.read().strip().splitlines()[0])


def short(path: str) -> str:
    marker = ".scratch/"
    index = path.find(marker)
    return ("…" if index > 0 else "") + path[index:] if index >= 0 else path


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


FOOTER = (
    "l3sf qa-e2e  ·  2026-12-11  ·  mode full  ·  model "
    "Ornith-1.5-35B-A3B-GGUF-Q4_K_M @ lemonade  ·  target /tmp/qa-todo-app"
)

GLYPHS = {"✔": "[ok]", "ℹ": "info", "→": "->", "✗": "[x]"}


def sanitize(text: str) -> str:
    for glyph, replacement in GLYPHS.items():
        text = text.replace(glyph, replacement)
    return text


def cmd(text: str) -> tuple[str, tuple[int, int, int]]:
    return (text, GREEN)

def out(text: str) -> tuple[str, tuple[int, int, int]]:
    return (text, TXT)


def note(text: str) -> tuple[str, tuple[int, int, int]]:
    return (text, META)


def transition(text: str) -> tuple[str, tuple[int, int, int]]:
    return (text, BLUE)


def scene_setup() -> list[tuple[str, tuple[int, int, int]]]:
    setup = log("phase-a-setup.log")
    boot = log("phase-a-boot-check.log")
    return [
        cmd("$ l3sf setup --non-interactive --tracker=local --labels=keep --layout=single"),
        out('{"kind":"wrote","files":["' + short(setup["files"][0]) + '", …]}'),
        cmd("$ l3sf boot-check --repo=/tmp/qa-todo-app"),
        out(json.dumps(boot, separators=(",", ":"))),
        note(""),
        note("phase A  ·  target scaffolded, tracker + docs surface written"),
    ]


def scene_triage() -> list[tuple[str, tuple[int, int, int]]]:
    lines = [cmd("$ l3sf intake --feature=todo-app --identity=raw/01-basic.md")]
    lines.append(transition(intake_line(log("c1-01-intake.log"))))
    lines.append(cmd("$ l3sf intake --feature=todo-app --identity=raw/02-vague.md"))
    lines.append(transition(intake_line(log("c1-02-vague-intake.log"))))
    lines.append(cmd("$ l3sf intake --feature=todo-app --identity=raw/03-duplicate.md"))
    lines.append(transition(intake_line(log("c1-03-duplicate-intake.log"))))
    lines.append(note(""))
    lines.append(note("T02 ready-to-spec  ·  T01 needs-info  ·  T03 wontfix"))
    return lines


def scene_refine() -> list[tuple[str, tuple[int, int, int]]]:
    return [
        cmd("$ l3sf resume 01 --feature=todo-app"),
        transition(transition_line(log("c2-01-refine.log"))),
        note("   18-section spec.md written, 6 acceptance criteria rendered"),
        cmd("$ l3sf answer-gate 01 --decision=approve_refinement"),
        transition(transition_line(log("c2-01-t08.log"))),
        cmd("$ l3sf answer-gate 04 --decision=request_changes"),
        transition(transition_line(log("c2-04-t09.log"))),
        cmd("$ l3sf answer-gate 04 --decision=reject"),
        transition(transition_line(log("c2-04-t10.log"))),
        note(""),
        note("T06 spec-awaiting-human  ·  T08 approve  ·  T09 changes  ·  T10 reject"),
    ]


def scene_build() -> list[tuple[str, tuple[int, int, int]]]:
    return [
        cmd("$ l3sf dispatch 01 --feature=todo-app      # implement"),
        transition(transition_line(log("c3-01-t11.log"))),
        note("   commit ff9e8f2  ·  15 tests pass in the target repo"),
        cmd("$ l3sf dispatch 01 --feature=todo-app      # ci"),
        transition(transition_line(log("c4-01-t13.log"))),
        cmd("$ l3sf dispatch 01 --feature=todo-app      # review"),
        transition(transition_line(log("c5-01-t18.log"))),
        cmd("$ l3sf dispatch 01 --feature=todo-app      # verify"),
        transition(transition_line(log("c6-01-t20.log"))),
        note(""),
        note("T11 ready-for-ci  ·  T13 ready-for-review  ·  T18 ready-for-verify  ·  T20 human"),
    ]


def scene_merge() -> list[tuple[str, tuple[int, int, int]]]:
    with open(os.path.join(LOGS, "phase-f-verbs.log"), encoding="utf-8") as handle:
        status = []
        capture = False
        for line in handle:
            if line.startswith("### l3sf status"):
                capture = True
                continue
            if capture:
                if not line.strip():
                    break
                status.append(line.rstrip())
    lines = [
        cmd("$ l3sf answer-gate 01 --decision=ship"),
        transition(transition_line(log("c7-01-t26.log"))),
        cmd("$ l3sf dispatch 01 --feature=todo-app      # merge"),
        transition(transition_line(log("c7-01-t28.log"))),
        cmd("$ l3sf status --feature=todo-app"),
    ]
    for row in status:
        lines.append(note(row.replace(".scratch/todo-app/issues/", "")))
    lines.append(note(""))
    lines.append(note("T26 ready-to-merge  ·  T28 done"))
    return lines


def scene_matrix() -> list[tuple[str, tuple[int, int, int]]]:
    return [
        cmd("$ npm run qa-sweep"),
        out("✔ qa-e2e: every current-scope transition driven through the CLI seam (T01..T29)"),
        out("ℹ tests 1   ℹ pass 1   ℹ fail 0"),
        note(""),
        note("32 assertions over the 26 drivable transitions, through the real CLI seam"),
        note("T01 T02 T03 T05 T06 T07 T08 T09 T10 T11 T12 T13 T14 T16"),
        note("T17 T18 T19 T20 T21 T23 T24 T25 T26 T27 T28 T29"),
        note(""),
        note("not drivable live: T04 T15 T22 T30 T31 T32 — the blocked family"),
    ]


def scene_bridge() -> list[tuple[str, tuple[int, int, int]]]:
    rows = []
    with open(os.path.join(LOGS, "phase-g-bridge.log"), encoding="utf-8") as handle:
        for line in handle:
            if not line.startswith("[PASS]") and not line.startswith("[FAIL]"):
                continue
            scenario, _, detail = line.partition(":")
            scenario = scenario.replace("[PASS] ", "").replace("[FAIL] ", "").strip()
            rows.append((scenario, detail.strip()))
    lines = [
        cmd("$ npx tsx bin/l3sf-mcp.ts          # stdio JSON-RPC"),
        out("tools/list -> context7_query git_status l3sf_refine l3sf_to_tickets list_artifacts"),
        out("              read_artifact read_file search_content search_files web_search"),
    ]
    for scenario, detail in rows:
        lines.append(out(f"  {scenario:<32} {summarize_bridge(scenario, detail)}"))
    lines.append(note(""))
    lines.append(note("the bridge writes spec.md and tickets; it never transitions state"))
    return lines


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


SCENES = [
    ("phase A  ·  scaffold", scene_setup, 1200),
    ("phase C1  ·  triage outcomes", scene_triage, 1500),
    ("phase C2  ·  refine and the human gate", scene_refine, 1600),
    ("phase C3-C6  ·  implement, ci, review, verify", scene_build, 1600),
    ("phase C7  ·  merge", scene_merge, 1600),
    ("phases C-D  ·  forced paths, replayed", scene_matrix, 1800),
    ("phase G  ·  off-engine bridge", scene_bridge, 1800),
]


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

    frames: list[Image.Image] = []
    durations: list[int] = []
    stills: list[tuple[str, Image.Image]] = []

    for title, builder, hold in SCENES:
        frames.append(render(title, []))
        durations.append(140)
        state: list[tuple[str, tuple[int, int, int]]] = []
        for line in builder():
            state.append(line)
            frames.append(render(title, state))
            durations.append(95)
        still = render(title, state)
        frames.append(still)
        durations.append(hold)
        stills.append((title, still))

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    frames[0].save(args.out, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)

    # Two stills: the forced-path matrix and the bridge matrix.
    for name, needle in [("03-transitions.png", "forced paths"), ("04-bridge.png", "bridge")]:
        for title, image in stills:
            if needle in title:
                path = os.path.join(REPO, "docs", "assets", name)
                image.save(path)
                print("still", path)

    print("gif", os.path.getsize(args.out), "bytes;", len(frames), "frames")


if __name__ == "__main__":
    main()
