"""The job: one completed recording in, one report out.

The video is decoded once from start to end. Text is only recognised again when
the pixels of a field changed. Progress is reported, the job can be stopped at
any moment, and an interrupted job goes on where it stopped.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterator, Optional

import numpy as np

from . import SCHEMA_VERSION, __version__, board as boards, clips, coverage, events, hardware, temporal, tft
from .calibration import Calibration, calibrate, load_profile, save_profile
from .icons import IconMatcher, tft_names
from .lol import LolReader
from .models import BoardState, Event, Reading, Report, Status, VideoInfo
from .ocr import FieldReader, OcrProvider, create
from .video import Cancelled, Sampler, VideoError, ensure_completed, frame_at, probe


@dataclass
class Options:
    game: str
    start: float = 0.0
    end: Optional[float] = None
    interval: float = 1.0
    fast: float = 0.5          # while something is happening
    slow: float = 3.0          # while no game is on screen
    detail_every: float = 3.0  # whole board, or inventory and minimap
    game_index: Optional[int] = None
    hud_scale: Optional[float] = None
    profile: Optional[str] = None
    data_dir: Optional[Path] = None   # profiles, icons and what was already read
    classifier: Any = None
    windows: dict[str, clips.Window] = field(default_factory=dict)


@dataclass
class Sample:
    t: float
    fields: dict[str, Reading]
    phase: Optional[str] = None
    board: Optional[dict] = None
    details: Optional[dict] = None
    augments: Optional[list[str]] = None
    placement: Optional[int] = None

    def dump(self) -> str:
        return json.dumps({"t": self.t, "f": {k: r.model_dump(mode="json", exclude={"t", "field"}) for k, r in self.fields.items()}, "p": self.phase,
                           "b": self.board, "d": self.details, "a": self.augments, "pl": self.placement}, ensure_ascii=False)

    @classmethod
    def load(cls, line: str) -> "Sample":
        d = json.loads(line)
        return cls(d["t"], {k: Reading(field=k, t=d["t"], **v) for k, v in d["f"].items()}, d["p"], d["b"], d["d"], d["a"], d["pl"])


KEEP = 10  # finished readings; one is a few megabytes at most


def _key(info: VideoInfo, o: Options, cal: Calibration) -> str:
    """Everything the readings depend on: the file, the options, the regions, and the pictures and examples that name what is seen."""
    st, data = Path(info.path).stat(), Path(o.data_dir)
    known = sorted((f.relative_to(data).as_posix(), f.stat().st_mtime_ns, f.stat().st_size) for f in [*data.glob("icons/*/index.*.json"), *data.glob("models/*.npz")])
    pictures = sum(1 for _ in data.glob("icons/**/*.png"))
    what = [info.path, st.st_size, st.st_mtime_ns, __version__, SCHEMA_VERSION, o.game, o.start, o.end, o.interval, o.fast, o.slow, o.detail_every, cal.model_dump_json(),
            known, pictures, o.classifier is not None]
    return hashlib.sha256(json.dumps(what).encode()).hexdigest()[:24]


def find_interface(path: str, info: VideoInfo, o: Options, ocr: OcrProvider, tick: Callable[[float], None] = lambda p: None,
                   cancelled: Callable[[], bool] = lambda: False) -> Calibration:
    """Looks at frames from different parts of the recording until the interface is found."""
    a, b = o.start, o.end or info.duration or 600.0
    best: Optional[Calibration] = None
    for round_, count in enumerate((5, 9)):
        frames = []
        for i in range(count):
            if cancelled():
                raise Cancelled()
            f = frame_at(path, a + (b - a) * (i + 0.5 + 0.17 * round_) / count)
            if f is not None:
                frames.append(f)
            tick((round_ * 5 + i) / 14)
        if not frames:
            continue
        cal = calibrate(frames, o.game, ocr, o.hud_scale)
        if best is None or cal.confidence > best.confidence:
            best = cal
        if best.status == "ok":
            break
    if best is None:
        raise VideoError("unreadable", "No picture could be read from this recording.")
    return best


def samples(path: str, o: Options, cal: Calibration, ocr: OcrProvider, start: float, info: VideoInfo) -> Iterator[Sample]:
    reader = FieldReader(ocr)
    icons = Path(o.data_dir) / "icons" if o.data_dir else None
    load = (lambda g: IconMatcher.load(icons, g)) if icons else (lambda g: None)
    sampler = Sampler(path, start, o.end, o.interval)
    if o.game == "tft":
        r = tft.TftReader(cal, reader, load("tft"), tft_names(icons) if icons else None, o.classifier)
        last_board, quiet, last_end, last_stage, phase_before = -1e9, 0, -1e9, None, None
        for t, frame in sampler:
            f = r.fields(frame, t)
            s = Sample(t, f)
            seen = [n for n in ("stage", "level", "gold") if f[n].value is not None]
            if len(seen) < 2:
                quiet += 1
                if f["stage"].value is not None and quiet < 40:
                    s.augments = r.augments_offered(frame, t)
                elif t - last_end >= 5 and quiet >= 2:
                    s.placement, last_end = tft.end_screen(frame, reader, cal), t
                sampler.interval = o.slow if quiet > 10 else o.interval
            else:
                quiet, sampler.interval = 0, o.interval
                known = {k: v.value for k, v in f.items()}
                units = boards.read_units(frame, cal, r.lay)
                s.phase = tft.phase_of(units, known.get("stage"))
                turn = s.phase != phase_before or known.get("stage") != last_stage
                if turn or t - last_board >= o.detail_every:
                    s.board = r.board(frame, t, known).model_dump(mode="json")
                    last_board = t
                last_stage, phase_before = known.get("stage"), s.phase
            yield s
        return
    r = LolReader(cal, reader, load("lol"), load("lol_champions"), load("lol_spells"))
    last_detail, quiet, before, calm_at = -1e9, 0, None, 0.0
    for t, frame in sampler:
        f = r.fields(frame, t)
        s = Sample(t, f)
        if f["clock"].value is None and f["health"].value is None:
            quiet += 1
            sampler.interval = o.slow if quiet > 10 else o.interval
        else:
            quiet = 0
            hp = f["health"].value
            share = hp[0] / hp[1] if hp else None
            if share is not None and before is not None and abs(share - before) > 0.12:
                calm_at = t + 8
            before = share if share is not None else before
            sampler.interval = o.fast if t < calm_at else o.interval
            if t - last_detail >= o.detail_every:
                s.details, last_detail = r.details(frame, t), t
        yield s


def run(path: str, o: Options, ocr: Optional[OcrProvider] = None, progress: Callable[[str, float], None] = lambda stage, p: None,
        cancelled: Callable[[], bool] = lambda: False) -> list[Report]:
    ensure_completed(path)
    hw = hardware.detect()
    info = probe(path)
    ocr = ocr or create("rapidocr", threads=hw["threads"], device=hw["device"])
    progress("calibrating", 0.0)
    cal = load_profile(Path(o.data_dir) / "profiles", o.profile, (info.width, info.height)) if o.profile and o.data_dir else None
    if cal is None:
        cal = find_interface(path, info, o, ocr, lambda p: progress("calibrating", p), cancelled)
    if cal.status == "failed":
        raise VideoError("no_interface", "The game interface was not found in this recording. Set the regions by hand, or check that the right game is chosen.")
    if o.profile and o.data_dir and cal.status == "ok":
        save_profile(Path(o.data_dir) / "profiles", o.profile, cal)

    total = (o.end or info.duration or 0) - o.start
    jobs, name = Path(o.data_dir) / "jobs" if o.data_dir else None, f"{o.profile}.{_key(info, o, cal)}" if o.profile and o.data_dir else _key(info, o, cal) if o.data_dir else None
    part, whole = (jobs / f"{name}.jsonl", jobs / f"{name}.done.jsonl") if jobs else (None, None)
    if whole and (read := _resume(whole)):
        # The same recording with the same settings was read before: only the conclusions are made again.
        whole.touch()
        progress("checking", 1.0)
        return build(read, info, o, cal, hw, ocr.name)
    done: list[Sample] = _resume(part) if part else []
    start = done[-1].t + o.interval if done else o.start
    out = None
    if part:
        part.parent.mkdir(parents=True, exist_ok=True)
        out = part.open("a", encoding="utf-8")
    try:
        for s in samples(path, o, cal, ocr, start, info):
            done.append(s)
            if out:
                out.write(s.dump() + "\n")
                out.flush()
            if total > 0:
                progress("reading", min(0.999, (s.t - o.start) / total))
            if cancelled():
                raise Cancelled()
    finally:
        if out:
            out.close()
    progress("checking", 1.0)
    reports = build(done, info, o, cal, hw, ocr.name)
    if part and o.profile:
        part.replace(whole)
        for old in sorted(jobs.glob("*.done.jsonl"), key=lambda f: f.stat().st_mtime_ns, reverse=True)[KEEP:]:
            old.unlink(missing_ok=True)
    elif part:
        part.unlink(missing_ok=True)  # nobody could find or delete it later
    return reports


def _resume(part: Path) -> list[Sample]:
    if not part.exists():
        return []
    good, size = [], 0
    raw = part.read_bytes()
    for line in raw.splitlines(keepends=True):
        try:
            if not line.endswith(b"\n"):
                break
            good.append(Sample.load(line.decode("utf-8")))
        except (ValueError, KeyError, TypeError):
            break  # the last line was cut off when the job stopped
        size += len(line)
    if size != len(raw):
        part.write_bytes(raw[:size])
    return good


def build(done: list[Sample], info: VideoInfo, o: Options, cal: Calibration, hw: dict, engine: str) -> list[Report]:
    """Splits the recording into games and derives everything else from the checked values."""
    if not done:
        raise VideoError("unreadable", "No picture could be read from this recording.")
    main = "stage" if o.game == "tft" else "clock"
    cuts = temporal.split_games([s.fields[main] for s in done if main in s.fields], main)
    edges = [done[0].t, *cuts, done[-1].t + 1e-6]
    parts = [[s for s in done if a <= s.t < b or (s is done[-1] and b == edges[-1])] for a, b in zip(edges, edges[1:])]
    parts = [p for p in parts if p]
    out = []
    for i, p in enumerate(parts):
        if o.game_index is not None and i != o.game_index:
            continue
        out.append(_report(p, info, o, cal, hw, engine, i, len(parts)))
    return out


def _report(part: list[Sample], info, o, cal, hw, engine, index, count) -> Report:
    names = list(part[0].fields)
    series = {n: temporal.clean(n, [s.fields[n] for s in part if n in s.fields]) for n in names}
    warnings = []
    if cal.status == "partial":
        warnings.append("calibration_partial")
    states: list[BoardState] = []
    if o.game == "tft":
        for s in part:
            if s.board:
                b = BoardState.model_validate(s.board)
                # the board takes over only values that passed the check against other frames
                for n in ("stage", "gold", "health", "level", "xp"):
                    r = next((r for r in series[n] if r.t == s.t), None)
                    setattr(b, n, r.value if r and r.status == Status.ok else None)
                states.append(tft.validate(b))
        place = [(s.t, s.placement) for s in part if s.placement]
        # the same placement twice, or once at the very end
        sure = next((p for i, p in enumerate(place) if any(q[1] == p[1] for q in place[i + 1:]) or i == len(place) - 1), None)
        found = events.tft_events(series, states, [(s.t, s.phase) for s in part if s.phase], [(s.t, s.augments) for s in part if s.augments], sure)
        details: list = []
    else:
        details = [(s.t, s.details) for s in part if s.details]
        found = events.lol_events(series, details)
    fields = {n: temporal.summary(r) for n, r in series.items()}
    for n, f in fields.items():
        if f["share"] < 0.3:
            warnings.append(f"rarely_read:{n}")
    if count > 1:
        warnings.append("several_games")
    if temporal.looks_edited(o.game, series):
        # parts were cut out or several games were joined, so changes between two values may never have happened like that
        warnings.append("edited_recording")
        found = [e.model_copy(update={"confidence": min(e.confidence, events.LIKELY)}) for e in found]
    report = Report(game=o.game, module_version=__version__, video=info, calibration=cal.model_dump(mode="json"), hardware=hw, ocr=engine, game_index=index, games_found=count,
                    range=(part[0].t, part[-1].t), samples=len(part), series={n: temporal.compact(r) for n, r in series.items()}, boards=states, events=found,
                    fields=fields, warnings=warnings)
    report.fields["_coverage"] = coverage.COVERAGE[o.game]
    if details:
        report.fields["_lol"] = _lol_summary(details)
    report.fields["_clips"] = {"list": [c.model_dump(mode="json") for c in clips.plan(found, info.duration, o.windows)]}
    return report


def _lol_summary(details: list[tuple[float, dict]]) -> dict[str, Any]:
    """Whose recording it is, by agreement of many frames."""
    votes: dict[str, float] = {}
    spells: dict[str, int] = {}
    for _, d in details:
        if d["champion"]:
            votes[d["champion"]] = votes.get(d["champion"], 0) + d["champion_confidence"]
        for s in d["summoner_spells"]:
            if s:
                spells[s] = spells.get(s, 0) + 1
    total = sum(votes.values())
    top = max(votes, key=votes.get) if votes else None
    sure = top is not None and votes[top] / total > 0.7 and total >= 2
    return {"champion": top if sure else None, "champion_confidence": round(votes[top] / total, 3) if sure else 0.0,
            "spells": sorted(spells, key=spells.get, reverse=True)[:2],
            "timeline": [{"t": t, "inventory": [s["item"] for s in d["inventory"]], "minimap": d["minimap"]["champions"], "shop_open": d["shop_open"], "abilities": [a["state"] for a in d["abilities"]]} for t, d in details]}
