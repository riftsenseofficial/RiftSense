"""What this computer can do. CPU always works; a GPU is only used when it is really there."""

from __future__ import annotations

import os
import platform
import shutil


def detect() -> dict:
    import cv2
    try:
        import onnxruntime as ort
        providers, version = ort.get_available_providers(), ort.__version__
    except ImportError:
        providers, version = [], None
    # CUDA for NVIDIA, DirectML for any Windows GPU when such a build is installed
    device = next((d for p, d in (("CUDAExecutionProvider", "cuda"), ("DmlExecutionProvider", "directml")) if p in providers), "cpu")
    return {
        "system": platform.system(), "machine": platform.machine(), "python": platform.python_version(),
        "cpus": os.cpu_count() or 1, "opencv": cv2.__version__, "onnxruntime": version,
        "providers": providers, "device": device,
        "ffmpeg": bool(shutil.which("ffmpeg")), "ffprobe": bool(shutil.which("ffprobe")),
        # leaves room for the rest of the computer; this is background work
        "threads": max(1, min(4, (os.cpu_count() or 2) // 2)),
    }
