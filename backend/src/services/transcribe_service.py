"""Amazon Transcribe integration & multilingual voice intent parser."""

from __future__ import annotations

import json
import time
import urllib.request
from typing import Any

from ..config import Settings
from .interaction_rules import normalize_text
from .s3_service import S3MediaService

CONFIRM_PHRASES = (
    "si",
    "ya la tome",
    "ya me la tome",
    "ya tome",
    "listo",
    "tomada",
    "confirmar",
    "confirmo",
    "claro",
    "ya esta",
    "hecho",
    "yes",
    "i took it",
    "taken",
    "done",
    "confirm",
    "sim",
    "ja tomei",
    "tomei",
    "oui",
    "je l ai prise",
    "pris",
)
HELP_PHRASES = (
    "ayuda",
    "no se",
    "no encuentro",
    "llama",
    "familia",
    "hija",
    "hijo",
    "socorro",
    "auxilio",
    "me siento mal",
    "mareo",
    "help",
    "family",
    "ajuda",
    "aide",
)
REPEAT_PHRASES = (
    "repite",
    "repetir",
    "otra vez",
    "no escuche",
    "mas despacio",
    "que pastilla",
    "repeat",
    "again",
    "repita",
    "repete",
)


def parse_voice_intent(transcript: str) -> dict[str, Any]:
    norm = normalize_text(transcript)
    if not norm:
        return {
            "intent": "UNKNOWN",
            "confidence": 0.0,
            "normalized_text": "",
            "reply_text": "No alcancé a escucharte bien. Puedes decir 'sí, ya la tomé' o tocar el botón verde.",
        }

    for phrase in HELP_PHRASES:
        if phrase in norm:
            return {
                "intent": "HELP",
                "confidence": 0.95,
                "normalized_text": norm,
                "reply_text": "Entendido, estoy avisando ahora mismo a tu familiar para que te ayude.",
            }

    for phrase in REPEAT_PHRASES:
        if phrase in norm:
            return {
                "intent": "REPEAT",
                "confidence": 0.92,
                "normalized_text": norm,
                "reply_text": "Con gusto te repito las indicaciones de tu medicamento.",
            }

    for phrase in CONFIRM_PHRASES:
        if phrase == norm or f" {phrase} " in f" {norm} " or phrase in norm:
            return {
                "intent": "CONFIRM",
                "confidence": 0.96,
                "normalized_text": norm,
                "reply_text": "¡Excelente! Quedó registrada tu toma. Que tengas un buen día.",
            }

    return {
        "intent": "UNKNOWN",
        "confidence": 0.4,
        "normalized_text": norm,
        "reply_text": "No entendí con claridad. Di 'sí, ya la tomé', 'repite' o 'ayuda'.",
    }


class TranscribeService:
    def __init__(self, settings: Settings, s3_service: S3MediaService) -> None:
        self.settings = settings
        self.s3_service = s3_service

    def transcribe_and_parse(
        self,
        transcript: str | None = None,
        audio_bytes: bytes | None = None,
        media_format: str = "webm",
        language_code: str = "es-US",
    ) -> dict[str, Any]:
        resolved_text = (transcript or "").strip()
        engine = "Web Speech API + Parser Multilingüe"
        audio_received = bool(audio_bytes)

        if not resolved_text and audio_bytes:
            if self.settings.is_aws and self.settings.s3_media_bucket:
                resolved_text = self._run_aws_transcribe(audio_bytes, media_format, language_code)
                engine = f"Amazon Transcribe ({language_code})"
            else:
                self.s3_service.store_bytes(
                    data=audio_bytes,
                    prefix="voice-confirmations",
                    filename=f"voice.{media_format}",
                    content_type=f"audio/{media_format}",
                )
                return {
                    "intent": "UNKNOWN",
                    "confidence": 0.0,
                    "normalized_text": "",
                    "transcript": "[Audio recibido en modo local — en AWS lo transcribe Amazon Transcribe]",
                    "audio_received": True,
                    "engine": "Grabación de micrófono (listo para Amazon Transcribe en AWS)",
                    "reply_text": (
                        "Audio recibido correctamente. En AWS se transcribirá con Amazon Transcribe; "
                        "en modo local puedes confirmar tocando el botón verde o escribiendo la frase."
                    ),
                }

        parsed = parse_voice_intent(resolved_text)
        parsed["transcript"] = resolved_text
        parsed["audio_received"] = audio_received
        parsed["engine"] = engine
        return parsed

    def _run_aws_transcribe(
        self,
        audio_bytes: bytes,
        media_format: str,
        language_code: str = "es-US",
    ) -> str:
        import boto3

        key = self.s3_service.store_bytes(
            data=audio_bytes,
            prefix="voice-confirmations",
            filename=f"voice.{media_format}",
            content_type=f"audio/{media_format}",
        )
        job_name = f"cuidavoz-{int(time.time() * 1000)}"
        transcribe = boto3.client("transcribe", region_name=self.settings.aws_region)
        s3_uri = f"s3://{self.settings.s3_media_bucket}/{key}"
        valid_lang = language_code if language_code in ("es-US", "en-US", "pt-BR", "fr-FR") else "es-US"

        try:
            transcribe.start_transcription_job(
                TranscriptionJobName=job_name,
                Media={"MediaFileUri": s3_uri},
                MediaFormat=media_format if media_format in ("mp3", "mp4", "wav", "flac", "ogg", "webm") else "webm",
                LanguageCode=valid_lang,
            )
            deadline = time.time() + 18
            while time.time() < deadline:
                status_resp = transcribe.get_transcription_job(TranscriptionJobName=job_name)
                job = status_resp["TranscriptionJob"]
                status = job["TranscriptionJobStatus"]
                if status == "COMPLETED":
                    uri = job["Transcript"]["TranscriptFileUri"]
                    with urllib.request.urlopen(uri, timeout=5) as resp:
                        payload = json.loads(resp.read().decode("utf-8"))
                    transcripts = payload.get("results", {}).get("transcripts", [])
                    return transcripts[0].get("transcript", "") if transcripts else ""
                if status == "FAILED":
                    return ""
                time.sleep(1.5)
        except Exception:
            return ""
        return ""
