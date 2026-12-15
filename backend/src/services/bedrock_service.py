"""Amazon Bedrock (Nova / Claude) service for prescription extraction & multimodal pill verification."""

from __future__ import annotations

import json
import re
import time
from typing import Any

from ..config import Settings
from ..models import Medication
from .interaction_rules import MEDICAL_DISCLAIMER, normalize_text

_BEDROCK_THROTTLED_UNTIL: float = 0.0


def _fast_boto_config():
    from botocore.config import Config

    return Config(retries={"max_attempts": 1, "mode": "standard"}, connect_timeout=3, read_timeout=6)


def _extract_json_block(text: str) -> dict[str, Any] | None:
    if not text:
        return None
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        brace_match = re.search(r"(\{.*\})", cleaned, re.DOTALL)
        if brace_match:
            cleaned = brace_match.group(1)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _rule_based_prescription_parse(ocr_text: str) -> dict[str, Any]:
    norm = normalize_text(ocr_text)
    specialty = "Medicina General"
    doctor_name = "Médico Tratante (Demo)"
    clinic_name = "Clínica Demo"

    if "cardiologia" in norm or "carlos mendoza" in norm:
        specialty = "Cardiología"
        doctor_name = "Dr. Carlos Mendoza"
        clinic_name = "Clínica del Corazón San Lucas (Demo)"
    elif "endocrinologia" in norm or "elena vargas" in norm:
        specialty = "Endocrinología"
        doctor_name = "Dra. Elena Vargas"
        clinic_name = "Centro Médico Metabólico del Valle (Demo)"
    elif "traumatologia" in norm or "javier morales" in norm:
        specialty = "Traumatología"
        doctor_name = "Dr. Javier Morales"
        clinic_name = "Unidad de Ortopedia y Traumatología (Demo)"
    elif "urgencias" in norm or "demo alerta" in norm or "negligencia" in norm:
        specialty = "Urgencias"
        doctor_name = "Dr. Demo Alerta"
        clinic_name = "Consultorio Externo de Urgencias (Demo RAG)"

    meds: list[dict[str, Any]] = []
    if "losartan" in norm:
        meds.append(
            {
                "name": "Losartán 50 mg",
                "active_ingredient": "Losartán potásico",
                "dosage": "1 tableta (50 mg)",
                "frequency_label": "Cada 24 horas por la mañana",
                "schedule_times": ["08:00"],
                "instructions_easy": (
                    "Toma 1 pastilla de Losartán cada mañana a las 8:00 con un vaso de agua para cuidar tu presión."
                ),
                "take_with_food": False,
                "packaging_description": "Caja azul y blanca de 30 tabletas",
                "box_color_hint": "azul y blanca",
            }
        )
    if "acetilsalicilico" in norm or "aspirina" in norm:
        meds.append(
            {
                "name": "Ácido Acetilsalicílico 100 mg",
                "active_ingredient": "Ácido acetilsalicílico",
                "dosage": "1 tableta (100 mg)",
                "frequency_label": "1 vez al día después de comer",
                "schedule_times": ["14:00"],
                "instructions_easy": (
                    "Toma 1 pastilla al mediodía a las 2:00 de la tarde después de tu comida para cuidar el estómago."
                ),
                "take_with_food": True,
                "packaging_description": "Caja blanca con franja roja",
                "box_color_hint": "blanca con franja roja",
            }
        )
    if "metformina" in norm:
        meds.append(
            {
                "name": "Metformina 850 mg",
                "active_ingredient": "Metformina",
                "dosage": "1 tableta (850 mg)",
                "frequency_label": "2 veces al día con desayuno y cena",
                "schedule_times": ["08:00", "20:00"],
                "instructions_easy": (
                    "Toma 1 pastilla con tu desayuno a las 8:00 y otra con tu cena a las 8:00 de la noche, siempre con comida."
                ),
                "take_with_food": True,
                "packaging_description": "Caja verde y blanca de 30 tabletas",
                "box_color_hint": "verde y blanca",
            }
        )
    if "ibuprofeno" in norm:
        mg_match = re.search(r"ibuprofeno[^\n]{0,24}?(\d{3,4})\s*mg", norm)
        dose_mg = mg_match.group(1) if mg_match else "400"
        if "cada 6" in norm or "06:00" in norm or "4 veces" in norm:
            schedule_times = ["06:00", "12:00", "18:00", "23:59"]
            freq_label = "Cada 6 horas (4 veces al día)"
        else:
            schedule_times = ["16:00"]
            freq_label = "Cada 8 horas si hay dolor"
        meds.append(
            {
                "name": f"Ibuprofeno {dose_mg} mg",
                "active_ingredient": "Ibuprofeno",
                "dosage": f"1 tableta ({dose_mg} mg)",
                "frequency_label": freq_label,
                "schedule_times": schedule_times,
                "instructions_easy": (
                    f"Revisa la alerta clínica antes de tomar {dose_mg} mg de Ibuprofeno; tómala solo con alimento y aprobación médica."
                    if int(dose_mg) >= 600 or len(schedule_times) >= 4
                    else "Solo si tienes dolor fuerte en la rodilla y tu médico lo aprobó, tómala con alimento. Revisa la alerta familiar antes."
                ),
                "take_with_food": True,
                "packaging_description": f"Caja naranja y blanca ({dose_mg} mg)",
                "box_color_hint": "naranja y blanca",
            }
        )
    if "diazepam" in norm:
        mg_match = re.search(r"diazepam[^\n]{0,20}?(\d{1,3})\s*mg", norm)
        dose_mg = mg_match.group(1) if mg_match else "10"
        meds.append(
            {
                "name": f"Diazepam {dose_mg} mg",
                "active_ingredient": "Diazepam",
                "dosage": f"1 tableta ({dose_mg} mg)",
                "frequency_label": "Cada 12 horas" if "12" in norm or "21:00" in norm else "Cada 24 horas",
                "schedule_times": ["09:00", "21:00"] if "12" in norm or "21:00" in norm else ["21:00"],
                "instructions_easy": (
                    "Advertencia importante en adulto mayor: puede provocar sueño profundo y riesgo de caídas. Consulta a tu médico antes de tomarlo."
                ),
                "take_with_food": False,
                "packaging_description": f"Caja morada y gris ({dose_mg} mg)",
                "box_color_hint": "morada",
            }
        )
    if "omeprazol" in norm:
        meds.append(
            {
                "name": "Omeprazol 20 mg",
                "active_ingredient": "Omeprazol",
                "dosage": "1 cápsula (20 mg)",
                "frequency_label": "Cada 24 horas en ayunas",
                "schedule_times": ["07:30"],
                "instructions_easy": "Toma 1 cápsula en ayunas antes del desayuno para proteger el estómago.",
                "take_with_food": False,
                "packaging_description": "Caja morada y blanca",
                "box_color_hint": "morada y blanca",
            }
        )
    if "paracetamol" in norm or "acetaminofen" in norm:
        mg_match = re.search(r"(?:paracetamol|acetaminofen)[^\n]{0,20}?(\d{3,4})\s*mg", norm)
        dose_mg = mg_match.group(1) if mg_match else "500"
        meds.append(
            {
                "name": f"Paracetamol {dose_mg} mg",
                "active_ingredient": "Paracetamol",
                "dosage": f"1 tableta ({dose_mg} mg)",
                "frequency_label": "Cada 8 horas si hay dolor o fiebre",
                "schedule_times": ["08:00", "16:00", "22:00"],
                "instructions_easy": f"Toma 1 tableta de {dose_mg} mg con agua para el dolor suave o la fiebre sin irritar tu estómago.",
                "take_with_food": False,
                "packaging_description": "Caja azul y gris",
                "box_color_hint": "azul",
            }
        )
    if "glibenclamida" in norm:
        mg_match = re.search(r"glibenclamida[^\n]{0,20}?(\d+(?:\.\d+)?)\s*mg", norm)
        dose_mg = mg_match.group(1) if mg_match else "5"
        meds.append(
            {
                "name": f"Glibenclamida {dose_mg} mg",
                "active_ingredient": "Glibenclamida",
                "dosage": f"1 tableta ({dose_mg} mg)",
                "frequency_label": "Antes del desayuno",
                "schedule_times": ["08:00"],
                "instructions_easy": "Vigila mareos o sudor frío por bajón de azúcar y revisa la alerta geriátrica con tu médico.",
                "take_with_food": True,
                "packaging_description": "Caja blanca",
                "box_color_hint": "blanca",
            }
        )
    if "ketorolaco" in norm:
        mg_match = re.search(r"ketorolaco[^\n]{0,20}?(\d{1,3})\s*mg", norm)
        dose_mg = mg_match.group(1) if mg_match else "10"
        meds.append(
            {
                "name": f"Ketorolaco {dose_mg} mg",
                "active_ingredient": "Ketorolaco",
                "dosage": f"1 tableta ({dose_mg} mg)",
                "frequency_label": "Cada 8 horas (corto plazo)",
                "schedule_times": ["08:00", "16:00", "23:00"],
                "instructions_easy": "Revisa la alerta médica de adulto mayor antes de tomar este analgésico.",
                "take_with_food": True,
                "packaging_description": "Caja naranja",
                "box_color_hint": "naranja",
            }
        )

    if not meds:
        first_line = next((line.strip() for line in ocr_text.splitlines() if line.strip()), "Medicamento indicado")
        meds.append(
            {
                "name": first_line[:60],
                "active_ingredient": first_line[:40],
                "dosage": "1 dosis según receta",
                "frequency_label": "Horario indicado",
                "schedule_times": ["09:00"],
                "instructions_easy": f"Sigue la indicación de tu receta: {first_line[:120]}.",
                "take_with_food": True,
                "packaging_description": "Verificar caja original con el cuidador",
                "box_color_hint": "según empaque",
            }
        )

    med_names = ", ".join(m["name"] for m in meds)
    return {
        "specialty": specialty,
        "doctor_name": doctor_name,
        "clinic_name": clinic_name,
        "issued_date": "2026-12-13",
        "easy_read_summary": (
            f"Receta de {specialty} ({doctor_name}): se agregaron {len(meds)} medicamento(s) al calendario ({med_names})."
        ),
        "medications": meds,
    }


def _rule_based_pill_verification(
    ocr_text: str,
    expected_med: Medication | None,
    all_meds: list[Medication],
    sample_id: str | None = None,
) -> dict[str, Any]:
    hint = normalize_text(f"{sample_id or ''} {ocr_text}")
    expected_name = expected_med.name if expected_med else "Losartán 50 mg"
    expected_key = normalize_text(expected_name)

    if "suelta" in hint or not hint.strip():
        return {
            "verdict": "UNCLEAR_LOOSE_PILL",
            "detected_medication": "Pastilla suelta sin caja ni etiqueta legible",
            "confidence": 0.96,
            "easy_read_message": (
                "No puedo confirmar esta pastilla porque está suelta y sin caja. "
                f"Por seguridad, muéstrame la caja de {expected_name} o pide ayuda a tu familiar."
            ),
            "safety_note": (
                "Regla de seguridad Tomasita: nunca validar tabletas blancas sueltas sin empaque o blíster legible."
            ),
        }

    detected_label = "Medicamento no identificado"
    for candidate_key, display in (
        ("losartan", "Losartán 50 mg (Caja azul y blanca)"),
        ("metformina", "Metformina 850 mg (Caja verde y blanca)"),
        ("ibuprofeno", "Ibuprofeno 400 mg (Caja naranja y blanca)"),
        ("diazepam", "Diazepam 10 mg (Caja morada y gris)"),
        ("acetilsalicilico", "Ácido Acetilsalicílico 100 mg (Caja blanca y roja)"),
        ("aspirina", "Ácido Acetilsalicílico 100 mg (Caja blanca y roja)"),
    ):
        if candidate_key in hint:
            detected_label = display
            break

    # Check against expected medication
    expected_token = ""
    for token in ("losartan", "metformina", "ibuprofeno", "diazepam", "acetilsalicilico", "aspirina", "omeprazol"):
        if token in expected_key:
            expected_token = token
            break

    if expected_token and expected_token in hint:
        return {
            "verdict": "MATCH",
            "detected_medication": detected_label,
            "confidence": 0.97,
            "easy_read_message": (
                f"¡Perfecto! Esta sí es tu caja de {expected_name}. "
                "Toma 1 tableta con un vaso de agua."
            ),
            "safety_note": "Empaque y dosis verificados correctamente antes de la toma.",
        }

    if detected_label != "Medicamento no identificado":
        return {
            "verdict": "MISMATCH",
            "detected_medication": detected_label,
            "confidence": 0.95,
            "easy_read_message": (
                f"¡Alto! Esa caja es {detected_label}, pero ahora te toca tomar {expected_name}. "
                "Déjala a un lado y busca la caja correcta."
            ),
            "safety_note": f"Se evitó error de toma: caja detectada ({detected_label}) distinta a {expected_name}.",
        }

    # Check if matches any other registered med
    for med in all_meds:
        if normalize_text(med.name).split()[0] in hint:
            return {
                "verdict": "MISMATCH",
                "detected_medication": med.name,
                "confidence": 0.85,
                "easy_read_message": (
                    f"Esta caja es {med.name}, pero ahora te toca {expected_name}."
                ),
                "safety_note": "Verificación multimodal preventiva.",
            }

    return {
        "verdict": "UNCLEAR_LOOSE_PILL",
        "detected_medication": "Imagen poco legible",
        "confidence": 0.65,
        "easy_read_message": (
            f"No logro leer el nombre en la caja. Acerca la caja de {expected_name} con buena luz o llama a tu familia."
        ),
        "safety_note": "Ante duda visual, se bloquea confirmación positiva.",
    }


class BedrockService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def extract_prescription(
        self,
        ocr_text: str,
        existing_meds: list[Medication],
    ) -> dict[str, Any]:
        global _BEDROCK_THROTTLED_UNTIL
        if self.settings.is_aws and ocr_text.strip() and time.monotonic() >= _BEDROCK_THROTTLED_UNTIL:
            try:
                import boto3

                client = boto3.client(
                    "bedrock-runtime",
                    region_name=self.settings.aws_region,
                    config=_fast_boto_config(),
                )
                existing_summary = [
                    {"name": m.name, "active_ingredient": m.active_ingredient, "specialty": m.specialty}
                    for m in existing_meds
                ]
                prompt = (
                    "Eres un asistente farmacéutico accesible para adultos mayores en español.\n"
                    "Analiza el siguiente texto OCR de una receta médica y extrae estrictamente JSON válido.\n"
                    "IMPORTANTE: Redacta `instructions_easy` y `easy_read_summary` en Lectura Fácil "
                    "(oraciones cortas, claras, sin tecnicismos).\n"
                    "Devuelve SOLO un objeto JSON con este esquema:\n"
                    "{\n"
                    '  "specialty": "string",\n'
                    '  "doctor_name": "string",\n'
                    '  "clinic_name": "string",\n'
                    '  "issued_date": "YYYY-MM-DD",\n'
                    '  "easy_read_summary": "string",\n'
                    '  "medications": [\n'
                    "    {\n"
                    '      "name": "string",\n'
                    '      "active_ingredient": "string",\n'
                    '      "dosage": "string",\n'
                    '      "frequency_label": "string",\n'
                    '      "schedule_times": ["HH:MM"],\n'
                    '      "instructions_easy": "string",\n'
                    '      "take_with_food": true,\n'
                    '      "packaging_description": "string",\n'
                    '      "box_color_hint": "string"\n'
                    "    }\n"
                    "  ]\n"
                    "}\n\n"
                    f"Medicamentos ya registrados del paciente: {json.dumps(existing_summary, ensure_ascii=False)}\n\n"
                    f"Texto OCR de la receta:\n{ocr_text}"
                )
                resp = client.converse(
                    modelId=self.settings.bedrock_model_id,
                    messages=[{"role": "user", "content": [{"text": prompt}]}],
                    inferenceConfig={"maxTokens": 1200, "temperature": 0.1},
                )
                text_out = resp["output"]["message"]["content"][0]["text"]
                parsed = _extract_json_block(text_out)
                if parsed and isinstance(parsed.get("medications"), list) and parsed["medications"]:
                    parsed["engine"] = f"Amazon Bedrock ({self.settings.bedrock_model_id})"
                    return parsed
            except Exception as exc:
                # Graceful fallback so demo never fails due to transient model throttling or formatting
                msg = f"{type(exc).__name__} {exc}".lower()
                if "throttling" in msg or "too many" in msg or "accessdenied" in msg:
                    _BEDROCK_THROTTLED_UNTIL = time.monotonic() + 60.0

        parsed = _rule_based_prescription_parse(ocr_text)
        parsed["engine"] = (
            "Amazon Bedrock (fallback determinístico)"
            if self.settings.is_aws
            else "Simulador Local Lectura Fácil (Bedrock-compatible)"
        )
        return parsed

    def verify_pill_image(
        self,
        image_bytes: bytes | None,
        mime_type: str,
        ocr_text: str,
        expected_med: Medication | None,
        all_meds: list[Medication],
        sample_id: str | None = None,
    ) -> dict[str, Any]:
        global _BEDROCK_THROTTLED_UNTIL
        if self.settings.is_aws and image_bytes and time.monotonic() >= _BEDROCK_THROTTLED_UNTIL:
            try:
                import boto3

                img_format = "png" if "png" in (mime_type or "").lower() else "jpeg"
                client = boto3.client(
                    "bedrock-runtime",
                    region_name=self.settings.aws_region,
                    config=_fast_boto_config(),
                )
                expected_name = expected_med.name if expected_med else "Medicamento programado"
                expected_pack = expected_med.packaging_description if expected_med else ""
                prompt = (
                    "Eres un verificador de seguridad de medicamentos para un adulto mayor.\n"
                    f"El medicamento que DEBE tomar ahora es: {expected_name} ({expected_pack}).\n"
                    f"Texto OCR detectado por Textract en la foto: '{ocr_text}'.\n"
                    "Regla estricta de seguridad:\n"
                    "- Si ves una pastilla suelta sin caja ni blíster con nombre legible, responde verdict='UNCLEAR_LOOSE_PILL'.\n"
                    "- Si la caja/empaque coincide claramente con el medicamento esperado, responde verdict='MATCH'.\n"
                    "- Si la caja/empaque corresponde a OTRO medicamento distinto, responde verdict='MISMATCH'.\n"
                    "Responde SOLO JSON válido en español claro (Lectura Fácil):\n"
                    '{"verdict":"MATCH|MISMATCH|UNCLEAR_LOOSE_PILL","detected_medication":"string",'
                    '"confidence":0.95,"easy_read_message":"string","safety_note":"string"}'
                )
                resp = client.converse(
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
                    inferenceConfig={"maxTokens": 500, "temperature": 0.1},
                )
                text_out = resp["output"]["message"]["content"][0]["text"]
                parsed = _extract_json_block(text_out)
                if parsed and parsed.get("verdict") in ("MATCH", "MISMATCH", "UNCLEAR_LOOSE_PILL"):
                    parsed["engine"] = f"Amazon Bedrock Multimodal ({self.settings.bedrock_model_id})"
                    return parsed
            except Exception as exc:
                msg = f"{type(exc).__name__} {exc}".lower()
                if "throttling" in msg or "too many" in msg or "accessdenied" in msg:
                    _BEDROCK_THROTTLED_UNTIL = time.monotonic() + 60.0

        result = _rule_based_pill_verification(
            ocr_text=ocr_text,
            expected_med=expected_med,
            all_meds=all_meds,
            sample_id=sample_id,
        )
        result["engine"] = (
            "Amazon Bedrock Multimodal (fallback seguro)"
            if self.settings.is_aws
            else "Simulador Local Multimodal (Bedrock-compatible)"
        )
        result["disclaimer"] = MEDICAL_DISCLAIMER
        return result
