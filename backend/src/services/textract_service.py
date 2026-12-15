"""Amazon Textract OCR adapter with deterministic local fallback for synthetic demos."""

from __future__ import annotations

import time

from ..config import Settings

_TEXTRACT_BLOCKED_UNTIL: float = 0.0
_BEDROCK_OCR_THROTTLED_UNTIL: float = 0.0


def _fast_boto_config():
    from botocore.config import Config

    return Config(retries={"max_attempts": 1, "mode": "standard"}, connect_timeout=3, read_timeout=6)


SAMPLE_PRESCRIPTION_OCR: dict[str, str] = {
    "cardiologia": (
        "CLINICA DEL CORAZON SAN LUCAS (DEMO)\n"
        "Especialidad: Cardiologia\n"
        "Medico: Dr. Carlos Mendoza | Ced. Prof. DEMO-48210\n"
        "Paciente: Rosa Martinez (Ejemplo Ficticio) | Edad: 74 anos\n"
        "Fecha de emision: 12 de diciembre de 2026\n"
        "1. LOSARTAN 50 mg - Tomar 1 tableta cada 24 horas por la manana para controlar la presion arterial.\n"
        "   Horario: 08:00 AM (todos los dias). Caja azul y blanca de 30 tabletas.\n"
        "2. ACIDO ACETILSALICILICO 100 mg - Tomar 1 tableta al mediodia junto con alimento.\n"
        "   Horario: 14:00 PM (despues de comer). Caja blanca con franja roja."
    ),
    "endocrinologia": (
        "CENTRO MEDICO METABOLICO DEL VALLE (DEMO)\n"
        "Especialidad: Endocrinologia\n"
        "Medico: Dra. Elena Vargas | Ced. Prof. DEMO-73914\n"
        "Paciente: Rosa Martinez (Ejemplo Ficticio) | Edad: 74 anos\n"
        "Fecha de emision: 12 de diciembre de 2026\n"
        "1. METFORMINA 850 mg - Tomar 1 tableta con el desayuno y 1 tableta con la cena.\n"
        "   Horario: 08:00 AM y 20:00 PM (con alimentos). Caja verde y blanca de 30 tabletas."
    ),
    "traumatologia": (
        "UNIDAD DE ORTOPEDIA Y TRAUMATOLOGIA (DEMO)\n"
        "Especialidad: Traumatologia\n"
        "Medico: Dr. Javier Morales | Ced. Prof. DEMO-91502\n"
        "Paciente: Rosa Martinez (Ejemplo Ficticio) | Edad: 74 anos\n"
        "Fecha de emision: 13 de diciembre de 2026\n"
        "1. IBUPROFENO 400 mg - Tomar 1 tableta cada 8 horas si hay dolor articular en rodilla.\n"
        "   Horario: 08:00 AM, 16:00 PM y 23:00 PM (si hay dolor). Caja naranja y blanca de 20 tabletas."
    ),
    "negligencia": (
        "CONSULTORIO EXTERNO DE URGENCIAS (DEMO RAG)\n"
        "Especialidad: Urgencias\n"
        "Medico: Dr. Demo Alerta | Ced. Prof. DEMO-00099\n"
        "Paciente: Rosa Martinez (Ejemplo Ficticio) | Edad: 74 anos\n"
        "Fecha de emision: 14 de diciembre de 2026\n"
        "1. IBUPROFENO 800 mg - Tomar 1 tableta cada 6 horas por dolor lumbar fuerte (4 veces al dia).\n"
        "   Horario: 06:00 AM, 12:00 PM, 18:00 PM y 23:59 PM. Caja naranja y blanca 800 mg.\n"
        "2. DIAZEPAM 10 mg - Tomar 1 tableta cada 12 horas para dormir y relajar musculos.\n"
        "   Horario: 09:00 AM y 21:00 PM. Caja morada y gris 10 mg."
    ),
}

SAMPLE_BOX_OCR: dict[str, str] = {
    "caja-losartan": "USO ORAL | LOSARTAN | Losartan Potasico | 50 mg x 30 tab | Caja azul y blanca",
    "caja-metformina": "USO ORAL | METFORMINA | Clorhidrato de Metformina | 850 mg x 30 tab | Caja verde y blanca",
    "caja-ibuprofeno": "USO ORAL | IBUPROFENO | Ibuprofeno Antiinflamatorio | 400 mg x 20 tab | Caja naranja y blanca",
    "caja-aspirina": "USO ORAL | ACIDO ACETILSALICILICO | Aspirina Baja Dosis | 100 mg x 30 tab | Caja blanca con franja roja",
    "caja-diazepam": "USO ORAL | DIAZEPAM | Benzodiacepina | 10 mg x 20 tab | Caja morada y gris",
    "pastilla-suelta": "",
}


class TextractService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def extract_text(
        self,
        image_bytes: bytes | None,
        sample_id: str | None = None,
        manual_text: str | None = None,
        kind: str = "prescription",
        filename_hint: str | None = None,
    ) -> dict[str, str]:
        if manual_text and manual_text.strip():
            return {"text": manual_text.strip(), "engine": "manual-text"}

        if self.settings.is_aws and image_bytes:
            global _TEXTRACT_BLOCKED_UNTIL, _BEDROCK_OCR_THROTTLED_UNTIL
            import boto3

            if time.monotonic() >= _TEXTRACT_BLOCKED_UNTIL:
                try:
                    client = boto3.client("textract", region_name=self.settings.aws_region, config=_fast_boto_config())
                    resp = client.detect_document_text(Document={"Bytes": image_bytes})
                    lines = [
                        block.get("Text", "")
                        for block in resp.get("Blocks", [])
                        if block.get("BlockType") == "LINE" and block.get("Text")
                    ]
                    extracted = "\n".join(lines).strip()
                    if extracted:
                        return {"text": extracted, "engine": "Amazon Textract"}
                except Exception as exc:
                    if "accessdenied" in f"{type(exc).__name__} {exc}".lower():
                        _TEXTRACT_BLOCKED_UNTIL = time.monotonic() + 300.0

            # Fallback OCR via Amazon Bedrock Multimodal when Textract is restricted in Free Tier
            if time.monotonic() >= _BEDROCK_OCR_THROTTLED_UNTIL:
                try:
                    img_format = "png" if image_bytes[:8].startswith(b"\x89PNG") else "jpeg"
                    bedrock = boto3.client(
                        "bedrock-runtime",
                        region_name=self.settings.aws_region,
                        config=_fast_boto_config(),
                    )
                    prompt = (
                        "Transcribe exactamente todo el texto visible en esta imagen medica o caja de medicamento, "
                        "linea por linea, sin inventar informacion que no aparezca en la imagen."
                    )
                    resp = bedrock.converse(
                        modelId=self.settings.bedrock_model_id,
                        messages=[
                            {
                                "role": "user",
                                "content": [
                                    {"image": {"format": img_format, "source": {"bytes": image_bytes}}},
                                    {"text": prompt},
                                ],
                            }
                        ],
                        inferenceConfig={"maxTokens": 600, "temperature": 0.0},
                    )
                    extracted = resp["output"]["message"]["content"][0]["text"].strip()
                    if extracted:
                        return {"text": extracted, "engine": f"Amazon Bedrock OCR ({self.settings.bedrock_model_id})"}
                except Exception as exc:
                    msg = f"{type(exc).__name__} {exc}".lower()
                    if "throttling" in msg or "too many" in msg or "accessdenied" in msg:
                        _BEDROCK_OCR_THROTTLED_UNTIL = time.monotonic() + 60.0

        lookup = SAMPLE_PRESCRIPTION_OCR if kind == "prescription" else SAMPLE_BOX_OCR
        if sample_id and sample_id in lookup:
            return {"text": lookup[sample_id], "engine": "Simulador OCR Local (Textract-compatible)"}

        # Heuristic fallback if user uploaded an image in local mode or Free Tier Bedrock quota is throttled
        if image_bytes:
            lower_hint = f"{sample_id or ''} {filename_hint or ''}".lower()
            alias_map = (
                ("negligenc", "negligencia"),
                ("riesgo", "negligencia"),
                ("diazepam", "negligencia" if kind == "prescription" else "caja-diazepam"),
                ("traumatolog", "traumatologia"),
                ("endocrinolog", "endocrinologia"),
                ("cardiolog", "cardiologia"),
                ("losartan", "caja-losartan" if kind == "box" else "cardiologia"),
                ("metformina", "caja-metformina" if kind == "box" else "endocrinologia"),
                ("ibuprofeno", "caja-ibuprofeno" if kind == "box" else "traumatologia"),
                ("aspirina", "caja-aspirina" if kind == "box" else "cardiologia"),
                ("acetilsalicilico", "caja-aspirina" if kind == "box" else "cardiologia"),
                ("suelta", "pastilla-suelta"),
            )
            for token, matched_key in alias_map:
                if token in lower_hint and matched_key in lookup:
                    return {"text": lookup[matched_key], "engine": "Simulador OCR Local (Textract-compatible)"}
            for key, text in lookup.items():
                if key in lower_hint:
                    return {"text": text, "engine": "Simulador OCR Local (Textract-compatible)"}
            if kind == "prescription":
                return {
                    "text": SAMPLE_PRESCRIPTION_OCR["cardiologia"],
                    "engine": "Simulador OCR Local (Textract-compatible)",
                }
            return {
                "text": "",
                "engine": "Simulador OCR Local (sin texto legible en imagen)",
            }

        return {"text": "", "engine": "none"}
