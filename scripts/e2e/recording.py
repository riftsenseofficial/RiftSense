"""recording.py <lol|tft> <file>: a drawn recording for the end-to-end test, not real gameplay.

It proves that a recording can be imported and read. It says nothing about accuracy on real games.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "vision/tests"))
import synth  # noqa: E402

game, out = sys.argv[1:3]
if game == "lol":
    frames = [(1, synth.lol(clock=600 + 2 * i, cs=80 + i, gold=900 + 40 * i, kda=(3, 1 if i < 12 else 2, 0), hp=(1430 if i != 12 else 0, 1890))) for i in range(24)]
else:
    frames = [(3, synth.tft(stage=s, gold=g, health=h)) for s, g, h in (("3-2", 50, 80), ("3-3", 54, 72), ("3-5", 58, 72), ("4-1", 60, 61))]
synth.video(Path(out), frames)
