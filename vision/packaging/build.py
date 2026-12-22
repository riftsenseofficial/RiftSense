"""Makes the program the app starts: python packaging/build.py <folder>

Needs ``pip install -r requirements.lock pyinstaller``. Works for the system it runs on.
The licenses of everything inside are put next to it, and all of it goes into one zip.
"""
import re
import shutil
import subprocess
import sys
from importlib import metadata
from pathlib import Path

here = Path(__file__).parent
out = Path(sys.argv[1]).resolve()
subprocess.run([
    sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--name", "riftsense-vision", "--paths", str(here.parent),
    "--collect-data", "rapidocr", "--collect-submodules", "rapidocr.inference_engine.onnxruntime",
    "--add-data", f"{here.parent / 'riftsense_vision' / 'layouts'}{';' if sys.platform == 'win32' else ':'}riftsense_vision/layouts",
    *(x for m in ("tkinter", "matplotlib", "pyarrow", "torch", "paddle", "openvino", "pytest") for x in ("--exclude-module", m)),
    "--distpath", str(out), "--workpath", str(out / "build"), "--specpath", str(out / "build"), str(here / "entry.py"),
], check=True)

names = [line.split("==")[0] for line in (here.parent / "requirements.lock").read_text("utf-8").splitlines() if "==" in line]
parts = []
for name in names:
    d = metadata.distribution(name)
    texts = [f.locate().read_text("utf-8", "replace") for f in d.files or [] if f.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "THIRDPARTY"))]
    said = d.metadata.get("License-Expression") or d.metadata.get("License") or "; ".join(c for c in d.metadata.get_all("Classifier") or [] if c.startswith("License"))
    parts.append(f"{'=' * 78}\n{name} {d.version}\n{(said or 'see below').splitlines()[0]}\n\n" + "\n\n".join(texts))
(out / "riftsense-vision" / "THIRD_PARTY_LICENSES.txt").write_text("\n\n".join(parts), "utf-8")

# the app reads this to know which module it has (src-tauri/src/vision_install.rs), then downloads the zip
version = re.search(r'__version__ = "([\d.]+)"', (here.parent / "riftsense_vision" / "__init__.py").read_text("utf-8")).group(1)
(out / "riftsense-vision" / "VERSION").write_text(version, "utf-8")
system = "windows-x64" if sys.platform == "win32" else sys.platform
print(shutil.make_archive(str(out / f"riftsense-vision-{version}-{system}"), "zip", out / "riftsense-vision"))
