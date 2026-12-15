"""Amazon Polly multilingual neural voice synthesis with browser TTS fallback."""

from __future__ import annotations

import base64
from typing import Any

from ..config import Settings


class PollyService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def synthesize(self, text: str, voice_id: str | None = None) -> dict[str, Any]:
        cleaned = (text or "").strip()
        chosen_voice = (voice_id or self.settings.polly_voice_id).strip() or self.settings.polly_voice_id
        if not cleaned:
            return {
                "audio_base64": None,
                "content_type": None,
                "voice_id": chosen_voice,
                "engine": "none",
                "fallback": "browser_tts",
            }

        if self.settings.is_aws:
            import boto3

            polly = boto3.client("polly", region_name=self.settings.aws_region)
            for engine in ("neural", "standard"):
                try:
                    resp = polly.synthesize_speech(
                        Text=cleaned[:2800],
                        OutputFormat="mp3",
                        VoiceId=chosen_voice,
                        Engine=engine,
                    )
                    audio_bytes = resp["AudioStream"].read()
                    return {
                        "audio_base64": base64.b64encode(audio_bytes).decode("ascii"),
                        "content_type": "audio/mpeg",
                        "voice_id": chosen_voice,
                        "engine": f"Amazon Polly ({chosen_voice}/{engine})",
                        "fallback": None,
                    }
                except Exception:
                    continue

        return {
            "audio_base64": None,
            "content_type": None,
            "voice_id": chosen_voice,
            "engine": f"Web Speech Fallback (Polly/{chosen_voice})",
            "fallback": "browser_tts",
        }
