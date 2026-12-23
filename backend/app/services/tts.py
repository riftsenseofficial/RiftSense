"""Text to speech for short in-game voice lines and coach answers (Premium)."""

import base64
import logging
from typing import Protocol

import httpx


log = logging.getLogger(__name__)


class TTSProvider(Protocol):
    async def synthesize(self, text: str) -> tuple[bytes, str] | None: ...


class NullTTS:
    """No provider configured: the client gets the text and can speak it locally."""

    async def synthesize(self, text: str) -> tuple[bytes, str] | None:
        return None


class ElevenLabsTTS:
    def __init__(self, http: httpx.AsyncClient, api_key: str, voice_id: str, model: str) -> None:
        self.http, self.api_key, self.voice_id, self.model = http, api_key, voice_id, model

    async def synthesize(self, text: str) -> tuple[bytes, str] | None:
        try:
            r = await self.http.post(
                f"https://api.elevenlabs.io/v1/text-to-speech/{self.voice_id}",
                params={"output_format": "mp3_44100_64"},
                headers={"xi-api-key": self.api_key},
                json={"text": text, "model_id": self.model},
            )
        except httpx.HTTPError as exc:  # no sound for this line: the app speaks the text itself
            log.warning("elevenlabs: %s", type(exc).__name__)
            return None
        if r.status_code != 200:
            return None
        return r.content, "audio/mpeg"


def encode_audio(audio: tuple[bytes, str] | None) -> tuple[str | None, str | None]:
    if audio is None:
        return None, None
    return base64.b64encode(audio[0]).decode(), audio[1]
