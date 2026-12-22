import sys
from pathlib import Path

import pytest

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1])]


@pytest.fixture(scope="session")
def ocr():
    from riftsense_vision.ocr import create
    return create("rapidocr", threads=2)
