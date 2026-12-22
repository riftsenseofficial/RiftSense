"""Reading completed recordings: metadata, frames, thumbnails and clips.

Decoding uses the FFmpeg libraries inside OpenCV, so an installed ffmpeg is not
required. When ffmpeg/ffprobe are on the machine they are used for exact
metadata and for clips with sound.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterator, Optional

import cv2
import numpy as np

from .models import VideoInfo

CONTAINERS = {".mp4", ".mkv", ".mov", ".avi"}
_NO_WINDOW = {"creationflags": 0x08000000} if os.name == "nt" else {}


class VideoError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class Cancelled(Exception):
    pass


def ensure_completed(path: str | Path, wait: float = 1.5, sleep: Callable[[float], None] = time.sleep) -> Path:
    """Only finished recordings. A file that is still being written is refused."""
    p = Path(path)
    if not p.is_file():
        raise VideoError("not_found", "The recording was not found.")
    if p.suffix.lower() not in CONTAINERS:
        raise VideoError("unsupported", f"Only {', '.join(sorted(c[1:].upper() for c in CONTAINERS))} files can be opened.")
    before = p.stat()
    if before.st_size == 0:
        raise VideoError("empty", "The recording is empty.")
    if time.time() - before.st_mtime < 120:
        sleep(wait)
        after = p.stat()
        if (after.st_size, after.st_mtime_ns) != (before.st_size, before.st_mtime_ns):
            raise VideoError("still_recording", "This file is still being recorded. Finish the recording first.")
    return p


def _run(cmd: list[str], timeout: float) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL, **_NO_WINDOW)


def _ffprobe(p: Path) -> Optional[dict]:
    exe = shutil.which("ffprobe")
    if not exe:
        return None
    try:
        out = _run([exe, "-v", "error", "-of", "json", "-show_format", "-show_streams", "-select_streams", "v:0", str(p)], 30)
        return json.loads(out.stdout) if out.returncode == 0 else None
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None


def _rate(text: Optional[str]) -> Optional[float]:
    try:
        n, _, d = (text or "").partition("/")
        v = float(n) / float(d or 1)
        return round(v, 3) if 0 < v < 1000 else None
    except (ValueError, ZeroDivisionError):
        return None


def probe(path: str | Path) -> VideoInfo:
    p = Path(path)
    cap = cv2.VideoCapture(str(p))
    try:
        ok, frame = cap.read()
        if not ok:
            raise VideoError("unreadable", "No picture could be read from this file. It may be damaged or use a codec that is not supported.")
        h, w = frame.shape[:2]
        fps = cap.get(cv2.CAP_PROP_FPS) or None
        n = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        four = int(cap.get(cv2.CAP_PROP_FOURCC))
        codec = "".join(chr((four >> 8 * i) & 0xFF) for i in range(4)).strip("\0 ").lower() or None
        info = VideoInfo(
            path=str(p), container=p.suffix.lower()[1:], codec=codec, width=w, height=h,
            fps=round(fps, 3) if fps and fps < 1000 else None,
            duration=round(n / fps, 3) if fps and n and n > 0 else None,
            size_bytes=p.stat().st_size, probed_with="opencv",
        )
    finally:
        cap.release()
    meta = _ffprobe(p)
    if meta and meta.get("streams"):
        s, f = meta["streams"][0], meta.get("format", {})
        tags = {**f.get("tags", {}), **s.get("tags", {})}
        rec = tags.get("creation_time")
        info.codec = s.get("codec_name") or info.codec
        info.fps = _rate(s.get("avg_frame_rate")) or info.fps
        if f.get("duration"):
            info.duration = round(float(f["duration"]), 3)
        info.recorded_at, info.recorded_at_source = rec, "container" if rec else None
        info.probed_with = "ffprobe"
    return info


def frame_at(path: str | Path, t: float) -> Optional[np.ndarray]:
    cap = cv2.VideoCapture(str(path))
    try:
        if t > 0:
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, frame = cap.read()
        return frame if ok else None
    finally:
        cap.release()


@dataclass
class Sampler:
    """Walks through a recording once, forward, and decides which frames to look at.

    The interval is changed by the caller while it runs: closer together when
    something is happening, further apart when no game is on screen.
    """

    path: str
    start: float = 0.0
    end: Optional[float] = None
    interval: float = 1.0
    max_bad_frames: int = 300
    errors: int = 0

    def __iter__(self) -> Iterator[tuple[float, np.ndarray]]:
        cap = cv2.VideoCapture(self.path)
        if not cap.isOpened():
            raise VideoError("unreadable", "The recording could not be opened.")
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        try:
            if self.start > 0:
                cap.set(cv2.CAP_PROP_POS_MSEC, self.start * 1000)
            due, bad, last = self.start, 0, -1.0
            while True:
                t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
                if t <= last:  # files without good timestamps
                    t = last + 1 / fps
                if not cap.grab():
                    total = cap.get(cv2.CAP_PROP_FRAME_COUNT) / fps
                    if bad >= self.max_bad_frames or total <= 0 or t >= total - 1:
                        return
                    # damaged part of the file: step over it and go on
                    bad += 1
                    self.errors += 1
                    last = t + 1
                    cap.set(cv2.CAP_PROP_POS_MSEC, last * 1000)
                    continue
                last = t
                if self.end is not None and t > self.end:
                    return
                if t + 0.5 / fps < due:
                    continue
                ok, frame = cap.retrieve()
                if not ok or frame is None:
                    self.errors += 1
                    continue
                yield round(t, 3), frame
                due = t + self.interval
        finally:
            cap.release()


def save_image(path: str | Path, frame: np.ndarray, width: Optional[int] = None) -> str:
    """cv2.imwrite cannot write to paths with letters like č or ž on Windows."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    if width and frame.shape[1] > width:
        frame = cv2.resize(frame, (width, round(frame.shape[0] * width / frame.shape[1])), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(p.suffix or ".jpg", frame)
    if not ok:
        raise VideoError("write_failed", "The picture could not be saved.")
    p.write_bytes(buf.tobytes())
    return str(p)


def load_image(path: str | Path) -> Optional[np.ndarray]:
    try:
        return cv2.imdecode(np.frombuffer(Path(path).read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    except (OSError, cv2.error):
        return None


def extract_clip(path: str | Path, start: float, end: float, out: str | Path,
                 cancelled: Callable[[], bool] = lambda: False) -> dict:
    """Saves a part of the recording as a file next to the other local data."""
    if not end > start >= 0:
        raise VideoError("bad_range", "The end of the clip must come after its start.")
    if end - start > 600:
        raise VideoError("bad_range", "A clip can be at most 10 minutes long.")
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    exe = shutil.which("ffmpeg")
    if exe:
        dst = out.with_suffix(".mp4")
        tmp = dst.with_suffix(".part.mp4")
        base = [exe, "-v", "error", "-y", "-ss", f"{start:.3f}", "-i", str(path), "-t", f"{end - start:.3f}", "-map", "0:v:0", "-map", "0:a:0?"]
        for enc in (["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"], ["-c:v", "h264_mf"], []):
            proc = subprocess.Popen([*base, *enc, "-movflags", "+faststart", str(tmp)], stdin=subprocess.DEVNULL,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **_NO_WINDOW)
            while proc.poll() is None:
                if cancelled():
                    proc.kill()
                    proc.wait()
                    tmp.unlink(missing_ok=True)
                    raise Cancelled()
                time.sleep(0.05)
            if proc.returncode == 0 and tmp.exists() and tmp.stat().st_size:
                tmp.replace(dst)
                return {"path": str(dst), "start": start, "end": end, "sound": True, "encoder": "ffmpeg"}
        tmp.unlink(missing_ok=True)
    # without ffmpeg: WebM, which the app window can play, but without sound
    dst = out.with_suffix(".webm")
    tmp = dst.with_suffix(".part.webm")
    # The file has 30 pictures a second whatever the recording has, so a picture is repeated until the next one is due.
    writer, prev, n, last, gap = None, None, 0, start, 1 / 30

    def fill(until: float) -> None:
        nonlocal n
        while n < round((until - start) * 30):
            writer.write(prev)
            n += 1

    try:
        for t, frame in Sampler(str(path), start, end, 1 / 30):
            if cancelled():
                raise Cancelled()
            if writer is None:
                h, w = (d // 2 * 2 for d in frame.shape[:2])
                writer = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"VP80"), 30, (w, h))
                if not writer.isOpened():
                    raise VideoError("write_failed", "The clip could not be saved on this computer.")
            frame = frame[: frame.shape[0] // 2 * 2, : frame.shape[1] // 2 * 2]
            if prev is None:
                prev = frame
            else:
                gap = t - last
            fill(t)
            prev, last = frame, t
        if writer:
            fill(max(start + 1 / 30, min(end, last + gap)))
    except BaseException:
        if writer:
            writer.release()
        tmp.unlink(missing_ok=True)
        raise
    if writer is None:
        raise VideoError("bad_range", "There is no picture in this part of the recording.")
    writer.release()
    tmp.replace(dst)
    return {"path": str(dst), "start": start, "end": end, "sound": False, "encoder": "opencv"}


def make_playable(path: str | Path, out: str | Path, cancelled: Callable[[], bool] = lambda: False) -> dict:
    """Puts the same video into an MP4 file without encoding it again. Needs ffmpeg."""
    exe = shutil.which("ffmpeg")
    if not exe:
        raise VideoError("needs_ffmpeg", "This format cannot be played in the app without ffmpeg. The analysis works anyway.")
    dst = Path(out)
    src = Path(path)
    if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime and dst.stat().st_size:
        return {"path": str(dst)}
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".part.mp4")
    proc = subprocess.Popen([exe, "-v", "error", "-y", "-i", str(src), "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy", "-c:a", "aac", "-movflags", "+faststart", str(tmp)],
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **_NO_WINDOW)
    while proc.poll() is None:
        if cancelled():
            proc.kill()
            proc.wait()
            tmp.unlink(missing_ok=True)
            raise Cancelled()
        time.sleep(0.05)
    if proc.returncode != 0 or not tmp.exists():
        tmp.unlink(missing_ok=True)
        raise VideoError("not_playable", "This recording cannot be played in the app. The analysis works anyway.")
    tmp.replace(dst)
    return {"path": str(dst)}
