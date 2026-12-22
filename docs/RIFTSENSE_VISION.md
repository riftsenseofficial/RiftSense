# RiftSense Vision (Phase 5)

Reads recordings of **finished** League of Legends and Teamfight Tactics games on the player's own computer: finds the
interface, reads the numbers, rebuilds the TFT board, finds moments worth watching and opens them in a review player.

Screens: **Teamfight Tactics > Video Review**, and the tab **Video Review** in the LoL match history.

## What it never does

- No live tracking. A file that is still growing is refused, every job stops when a match starts, and the screen is
  closed from the loading screen to the end of a match. The analysis continues from the same place afterwards.
- No mouse or keyboard control, no reading of the game's memory, no contact with the game or its anti-cheat.
- No list of opponents, no guess about boards that were not on the screen.
- No frame is sent to a language model or to a server. The only download is the official item pictures (Data Dragon,
  about 50 MB), and only after the user presses the button.

Riot's published policies do not mention analysis of recordings (read on 2026-12-22). That is our reading, not an
approval: the feature should be described in the product's entry on the Riot Developer Portal before it is released.

## Parts

| Part | Place |
| --- | --- |
| Python module (separate program, one JSON line in, JSON lines out) | `vision/riftsense_vision/` |
| Start, stop, "not during a game", files by id only | `src-tauri/src/vision.rs` |
| Checks of the answer, clips, link to official matches, wording, notes | `src/intelligence/vision/` |
| Review screen | `src/components/vision/` |

Files are in `%APPDATA%\com.dukz.gamingcompanion\vision` (reports, calibration profiles, clips, dataset). The recording
stays where it is and is never changed. The window gets access to a chosen video, not to folders.

## Models and licenses

| Name | Purpose | License | Size |
| --- | --- | --- | --- |
| PP-OCRv6 det small (PaddlePaddle, ONNX) | finds text | Apache-2.0 | 9.9 MB |
| PP-OCRv6 rec small (PaddlePaddle, ONNX) | reads text | Apache-2.0 | 21.2 MB |
| PP-OCR mobile v2.0 cls | text direction, switched off | Apache-2.0 | 0.6 MB |

They are inside the `rapidocr` package (Apache-2.0); nothing is downloaded when the module runs. Licenses of the
PP-OCRv6 models were checked on PaddlePaddle's Hugging Face pages on 2026-12-22.

Other parts: onnxruntime (MIT), OpenCV (Apache-2.0, with FFmpeg libraries under LGPL-2.1), Shapely (BSD, with GEOS
under LGPL-2.1), NumPy, Pillow, Pydantic. The build puts all license texts in `THIRD_PARTY_LICENSES.txt`. PyTorch is not
used. An installed `ffmpeg` is used when there is one (exact clips with sound, playable copies of MKV); it is not shipped.
Tesseract can be used instead of RapidOCR (`ocr.py`).

**No model names units on the TFT board.** We found none with a license that allows selling the app, so the unit stays
unknown until the user names some (see Dataset).

Inference runs on the processor. With an onnxruntime build for CUDA or DirectML the graphics card is found by itself
(`hardware.py`); this was not tested on a graphics card.

## How a value becomes a fact

1. **Interface.** Texts with a known shape (`3-2`, `18/36`, `12:34`) give one scale and place for each group of the
   interface. This works for other resolutions, HUD scales, black bars and a game in a window, in any language. The user can
   correct every region; a correction always wins and is kept for that recording.
2. **Reading.** Every value keeps raw text, parsed value, confidence, time, region and method.
3. **Checks.** Impossible values are rejected, values that contradict their neighbours are marked `inconsistent`. Both
   become null. Nothing is filled in.
4. **Events** name the fields they come from. At 0.6 or less an event is only likely and the text says "Probably".
5. **Edited videos.** When values move faster than a game can, every event becomes "likely" and the recording is not
   connected with an official match.

A board has a unit's row (1 = front), column, stars, items and confidence; what was not seen is null. The format is
`BoardState` in `models.py`.

## What was checked, and on what

| | Checked on | Result |
| --- | --- | --- |
| TFT round, level, XP, gold, health | 48 random pictures of one real recording (1080p, 5:46 min, PC, 2026 set), compared by eye | no wrong value; hidden ones were null |
| TFT units, hexes, stars, items | 5 pictures of the same recording by eye | right on all 5; same units at 720p and 1440p |
| TFT place at the end | one real picture | right |
| Speed | that recording, 2 processor threads | about 90 s for 5:46 min at one picture a second |
| Everything for **LoL** | drawn test pictures only (6 resolutions, HUD 75% and 100%) | **not checked on any real recording** |
| Champions and items on the minimap, ability states, shop open (LoL) | drawn pictures | experiment, not used in the review |
| Which augment was taken, objective indicators | | not read: always unknown |

One recording is a small sample. The numbers say that the method works there, not how often it is right in general. The
recording is not in the repository. The app shows this table's state under "How well each part is checked", and the LoL
review carries a warning.

Known limits: TFT on mobile and older interfaces are not supported; set, augment and trait names are read as written in
the client's language; units that stand very close can hide each other's health bar.

## Official matches

`link.ts` connects a recording with a saved match only when one match fits without doubt, and the user confirms:

- LoL: at least three kills, deaths or assists at the same game time (5 seconds), at most one that does not fit, the same champion.
- TFT: same place, level and last round, in exactly one saved match.

Otherwise the user picks the match. Official events next to a LoL clip are marked when the player may not have known them.
From a TFT recording the rounds can be put into the economy review; what the user typed there is never replaced.

## Review

Clips start and end around an event: 15 s before and 10 s after a death, 20 s before an objective, a whole TFT fight.
The lengths can be changed. A clip is only a place in the recording; a file is written when the user asks for it. There is
no cloud storage. The player has pause, seeking, 0.25x to 1x, single pictures (`,` and `.`), markers, drawing, notes, and for TFT
a second board on which the units can be placed differently. The questions next to a clip are prompts, not verdicts.

## Dataset

"Teach unit names" takes a picture, offers the units it found and stores the names the user gives. Rules in `dataset.py`:

- only labels made or confirmed by a person count, and a correction keeps the old value;
- **one recording belongs to one split** (train, validation or test), because pictures of one game look alike;
- drawn pictures are always training data, never accuracy;
- a published version cannot change and is checked by its hash;
- export (YOLO) needs a stated right to use each recording.

A model learned from it is used only when it was right in at least 95% of 30 or more test pictures from recordings it
never saw. Everything can also be done from the command line (`dataset` command).

## Building and installing

The module is about 350 MB unpacked and 200 MB as a zip (measured on Linux), so it is **not** in the installer. Who wants video review
presses **Download the video module** on that screen; nobody gets it without asking. Without it the rest of the app works as before.

**Publishing** (by hand, once per module version): Actions > **Vision module** > Run workflow on `main` with *publish* ticked. It
builds the Windows program, tests it, signs the zip with the key of the app updates and puts it on the release
`module-vision-<version>`. That release is marked as a pre-release and never as "latest", because the app looks for its own updates
under "latest". Without *publish* the zip is only attached to the run. Until the first publishing the button says that the module is not
published yet. A new module version means raising `__version__` in `vision/riftsense_vision/__init__.py` and `VERSION` in
`src-tauri/src/vision_install.rs` (a test compares them); an app with an older module then offers the update.

**Installing** (`src-tauri/src/vision_install.rs`): fixed HTTPS address, never one from the window; size limits; an interrupted download
goes on from the same place; the signature **and the signed file name** are checked before anything is unpacked; no path may leave the
folder; the old module stays until the new one is in place. It goes to `%LOCALAPPDATA%\com.dukz.gamingcompanion\vision-module\`. It
does not run during a match and stops when one starts. **Remove the video module** deletes only that folder.

The program inside has no Windows (Authenticode) signature, so an antivirus may warn about it. The Windows build, the publishing job and
the app window on Windows have not been run yet.

Development: see `vision/README.md`.
