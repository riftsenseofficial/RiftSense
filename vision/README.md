# riftsense-vision

Local analysis of completed recordings. What it does, what was checked and all licenses: `docs/RIFTSENSE_VISION.md`.

```
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.lock pytest
python -m pytest                                    # about 3 minutes
```

One command, one line of JSON in, lines of JSON out. Closing the input stops the job.

```
(echo '{"path": "game.mp4", "game": "tft", "id": "test", "data_dir": "data"}'; cat) | python -m riftsense_vision analyze
```

Commands: `info`, `probe`, `calibrate`, `analyze`, `frame`, `thumbs`, `clip`, `playable`, `assets`, `dataset`.

A development build of the app uses this folder's Python when `RIFTSENSE_VISION_PYTHON` points to it.
Pictures in `tests/` are drawn by `tests/synth.py`. They prove the logic, never the accuracy, and do not get into the program.

NVIDIA: install `onnxruntime-gpu` instead of `onnxruntime`.

Package: `pip install pyinstaller && python packaging/build.py out`, then `python packaging/smoke.py out/riftsense-vision/riftsense-vision`.
