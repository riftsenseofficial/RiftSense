"""Checks a packaged module on this computer: python packaging/smoke.py <program>

Makes a short drawn TFT recording, analyses it with the program and compares what it reads.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2

sys.path[:0] = [str(Path(__file__).parents[1] / "tests"), str(Path(__file__).parents[1])]
import synth  # noqa: E402


def call(program: str, command: str, **q) -> dict:
    p = subprocess.Popen([program, command], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
    p.stdin.write(json.dumps(q) + "\n")
    p.stdin.flush()  # stays open: closing it means "stop"
    last = [json.loads(line) for line in p.stdout][-1]
    p.stdin.close()
    if last["type"] != "result":
        raise SystemExit(f"{command}: {last}")
    return last["data"]


with tempfile.TemporaryDirectory() as d:
    video = Path(d) / "drawn.avi"
    out = cv2.VideoWriter(str(video), cv2.VideoWriter_fourcc(*"MJPG"), 10, (1920, 1080))
    for gold in (50, 34):
        img = synth.tft(gold=gold)
        for _ in range(60):
            out.write(img)
    out.release()
    print("info", json.dumps(call(sys.argv[1], "info", data_dir=d)["hardware"]))
    r = call(sys.argv[1], "analyze", path=str(video), data_dir=d, id="smoke", game="tft")
    report = json.loads(Path(r["reports"][0]["file"]).read_text("utf-8"))
    changes = [(e["before"], e["after"]) for e in report["events"] if e["kind"] == "gold_change"]
    if changes != [(50, 34)]:
        raise SystemExit(f"wrong result: {changes}")
    print("ok: reads the drawn recording")
