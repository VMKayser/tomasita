"""Core HTTP router and business orchestration shared by Lambda and local server."""

from __future__ import annotations

import base64
import json
import re
from typing import Any

from .config import Settings
from .models import (
    DoseEvent,
    Medication,
    PillVerificationResult,
    PrescriptionRecord,
    TelemetryEvent,
    new_id,
    utc_now_iso,
)
from .services.bedrock_service import BedrockService
from .services.clinical_rag_service import ClinicalRAGService
from .services.interaction_rules import MEDICAL_DISCLAIMER, detect_interactions, normalize_text
from .services.polly_service import PollyService
from .services.s3_service import S3MediaService
from .services.scheduler_service import AutonomousWorkflowService
from .services.sns_service import SNSService
from .services.textract_service import TextractService
from .services.transcribe_service import TranscribeService
from .services.translate_service import TranslateService, get_language_meta
from .store import DataStore, create_store

SAMPLE_PRESCRIPTION_FILES = {
    "cardiologia": "receta-cardiologia.png",
    "endocrinologia": "receta-endocrinologia.png",
    "traumatologia": "receta-traumatologia.png",
    "negligencia": "receta-riesgo-negligencia.png",
}

SAMPLE_BOX_FILES = {
    "caja-losartan": "caja-losartan.png",
    "caja-metformina": "caja-metformina.png",
    "caja-ibuprofeno": "caja-ibuprofeno.png",
    "caja-aspirina": "caja-aspirina.png",
    "caja-diazepam": "caja-diazepam.png",
    "pastilla-suelta": "pastilla-suelta.png",
}


def decode_base64_payload(raw_b64: str) -> tuple[bytes, str]:
    text = (raw_b64 or "").strip()
    mime_type = "image/png"
    if text.startswith("data:") and ";base64," in text:
        header, text = text.split(";base64,", 1)
        mime_type = header[5:] or "image/png"
    return base64.b64decode(text), mime_type


class CuidaVozApp:
    def __init__(self, settings: Settings | None = None, store: DataStore | None = None) -> None:
        self.settings = settings or Settings.from_env()
        self.store = store or create_store(self.settings)
        self.s3 = S3MediaService(self.settings)
        self.textract = TextractService(self.settings)
        self.bedrock = BedrockService(self.settings)
        self.polly = PollyService(self.settings)
        self.transcribe = TranscribeService(self.settings, self.s3)
        self.translate = TranslateService(self.settings)
        self.sns = SNSService(self.settings)
        self.workflow = AutonomousWorkflowService(self.settings, self.store)
        self.clinical_rag = ClinicalRAGService(self.settings)

    @staticmethod
    def _build_spoken_prompt(patient_name: str, time_slot: str, med: Medication) -> str:
        first_name = (patient_name or "Paciente").split("(")[0].strip()
        return (
            f"Hola {first_name}. Son las {time_slot}. Te toca tomar {med.name}, {med.dosage}. "
            f"Es la {med.packaging_description}. {med.instructions_easy} "
            "Cuando la tomes, dime: 'sí, ya la tomé'."
        )

    @property
    def mode(self) -> str:
        return "aws" if self.settings.is_aws else "local"

    def _log(self, patient_id: str, service: str, action: str, detail: str) -> None:
        self.store.append_telemetry(
            TelemetryEvent(
                event_id=new_id("tel"),
                patient_id=patient_id,
                service=service,
                action=action,
                detail=detail,
                mode=self.mode,
            )
        )

    def handle_request(self, method: str, path: str, body: dict[str, Any] | None = None) -> tuple[int, dict[str, Any]]:
        clean_path = "/" + path.strip("/")
        verb = method.upper()
        payload = body or {}

        try:
            if verb == "GET" and clean_path == "/api/health":
                return 200, self.get_health()
            if verb == "GET" and clean_path == "/api/dashboard":
                return 200, self.get_dashboard()
            if verb == "GET" and clean_path == "/api/rag/audit":
                return 200, self.get_rag_audit()
            if verb == "POST" and clean_path == "/api/rag/ask":
                return 200, self.ask_rag_question(payload)
            if verb == "POST" and clean_path == "/api/prescriptions/analyze":
                return 200, self.analyze_prescription(payload)
            if verb == "POST" and clean_path == "/api/medications":
                return 200, self.create_manual_medication(payload)
            if verb == "POST" and clean_path == "/api/pills/verify":
                return 200, self.verify_pill(payload)
            if verb == "POST" and clean_path == "/api/voice/speak":
                return 200, self.speak_text(payload)
            if verb == "POST" and clean_path == "/api/voice/parse-confirmation":
                return 200, self.parse_voice_confirmation(payload)
            if verb == "POST" and clean_path == "/api/translate/dose":
                return 200, self.translate_dose(payload)
            if verb == "PUT" and clean_path == "/api/caregiver/settings":
                return 200, self.update_caregiver_settings(payload)
            if verb == "POST" and clean_path == "/api/caregiver/alerts/ack":
                return 200, self.acknowledge_alerts(payload)
            if verb == "POST" and clean_path == "/api/demo/load-scenario":
                return 200, self.load_demo_scenario()
            if verb == "POST" and clean_path == "/api/demo/reset":
                return 200, self.reset_demo()

            med_delete_match = re.fullmatch(r"/api/medications/([^/]+)", clean_path)
            if verb == "DELETE" and med_delete_match:
                return 200, self.delete_medication(med_delete_match.group(1), payload)

            reschedule_match = re.fullmatch(r"/api/doses/([^/]+)/reschedule", clean_path)
            if verb == "PUT" and reschedule_match:
                return 200, self.reschedule_dose(reschedule_match.group(1), payload)

            # Dynamic dose routes: /api/doses/{doseId}/{action}
            match = re.fullmatch(r"/api/doses/([^/]+)/(trigger-call|confirm|help)", clean_path)
            if verb == "POST" and match:
                dose_id, action = match.group(1), match.group(2)
                if action == "trigger-call":
                    return 200, self.trigger_dose_call(dose_id, payload)
                if action == "confirm":
                    return 200, self.confirm_dose(dose_id, payload)
                if action == "help":
                    return 200, self.request_help(dose_id, payload)

            return 404, {"error": f"Ruta no encontrada: {verb} {clean_path}"}
        except ValueError as exc:
            return 400, {"error": str(exc)}
        except Exception as exc:
            return 500, {"error": f"Error interno del servidor: {exc}"}

    def get_health(self) -> dict[str, Any]:
        return {
            "status": "ok",
            "service": "CuidaVoz API",
            "mode": self.mode,
            "region": self.settings.aws_region,
            "bedrock_model": self.settings.bedrock_model_id,
            "bedrock_embed_model": self.settings.bedrock_embed_model_id,
            "rag_knowledge_base": "s3-clinical-vademecum",
            "polly_voice": self.settings.polly_voice_id,
            "translate_enabled": True,
            "connect_enabled": self.settings.has_connect,
            "timestamp": utc_now_iso(),
        }

    def get_dashboard(self, patient_id: str | None = None) -> dict[str, Any]:
        pid = patient_id or self.settings.default_patient_id
        patient = self.store.get_patient(pid)
        prescriptions = self.store.list_prescriptions(pid)
        medications = self.store.list_medications(pid)
        interactions = self.store.list_interaction_alerts(pid)
        doses = self.store.list_doses(pid)
        caregiver_alerts = self.store.list_caregiver_alerts(pid)
        verifications = self.store.list_verifications(pid)
        telemetry = self.store.list_telemetry(pid)

        ringing_dose = next((d for d in doses if d.status == "RINGING"), None)
        next_dose = ringing_dose or next((d for d in doses if d.status == "SCHEDULED"), None) or (doses[0] if doses else None)

        confirmed_count = sum(1 for d in doses if d.status == "CONFIRMED")
        escalated_count = sum(1 for d in doses if d.status in ("ESCALATED", "HELP_REQUESTED"))
        clinical_audit = self.clinical_rag.audit_regimen(patient, medications, interactions)

        prescriptions_out = []
        for p in prescriptions:
            pd = p.to_dict()
            pd["image_url"] = self.s3.resolve_preview_url(p.s3_key)
            prescriptions_out.append(pd)

        verifications_out = []
        for v in verifications:
            vd = v.to_dict()
            vd["image_url"] = self.s3.resolve_preview_url(v.s3_key)
            verifications_out.append(vd)

        return {
            "mode": self.mode,
            "patient": patient.to_dict(),
            "prescriptions": prescriptions_out,
            "medications": [m.to_dict() for m in medications],
            "interaction_alerts": [a.to_dict() for a in interactions],
            "clinical_audit": clinical_audit,
            "doses": [d.to_dict() for d in doses],
            "caregiver_alerts": [c.to_dict() for c in caregiver_alerts],
            "verifications": verifications_out,
            "telemetry": [t.to_dict() for t in telemetry],
            "active_call_dose": ringing_dose.to_dict() if ringing_dose else None,
            "next_dose": next_dose.to_dict() if next_dose else None,
            "summary": {
                "total_prescriptions": len(prescriptions),
                "total_medications": len(medications),
                "total_interactions": len(interactions),
                "rag_critical_alerts": clinical_audit["critical_count"],
                "rag_safety_score": clinical_audit["safety_score"],
                "total_doses": len(doses),
                "confirmed_doses": confirmed_count,
                "escalated_doses": escalated_count,
                "unread_caregiver_alerts": sum(1 for a in caregiver_alerts if not a.acknowledged),
            },
            "disclaimer": MEDICAL_DISCLAIMER,
        }

    def analyze_prescription(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        patient = self.store.get_patient(pid)

        sample_id = (payload.get("sample_id") or "").strip().lower() or None
        manual_text = (payload.get("manual_text") or "").strip() or None
        image_b64 = payload.get("image_base64")
        filename = payload.get("filename") or (
            SAMPLE_PRESCRIPTION_FILES.get(sample_id or "", "receta.png")
        )

        image_bytes: bytes | None = None
        mime_type = "image/png"
        if image_b64:
            image_bytes, mime_type = decode_base64_payload(image_b64)
        elif sample_id and sample_id in SAMPLE_PRESCRIPTION_FILES:
            image_bytes = self.s3.load_sample_bytes(SAMPLE_PRESCRIPTION_FILES[sample_id])

        if not image_bytes and not manual_text and not sample_id:
            raise ValueError("Debes subir una imagen de receta, elegir una muestra o escribir el texto.")

        s3_key = "manual-input"
        if image_bytes:
            s3_key = self.s3.store_bytes(
                data=image_bytes,
                prefix=f"prescriptions/{pid}",
                filename=filename,
                content_type=mime_type,
            )
            self._log(
                pid,
                "Amazon S3",
                "Receta almacenada de forma privada",
                f"Objeto guardado en {s3_key}",
            )

        ocr_result = self.textract.extract_text(
            image_bytes=image_bytes,
            sample_id=sample_id,
            manual_text=manual_text,
            kind="prescription",
            filename_hint=filename,
        )
        ocr_text = ocr_result["text"]
        self._log(
            pid,
            ocr_result["engine"],
            "Texto médico extraído de la receta",
            f"{len(ocr_text.splitlines())} líneas procesadas",
        )

        existing_meds = self.store.list_medications(pid)
        extracted = self.bedrock.extract_prescription(ocr_text=ocr_text, existing_meds=existing_meds)
        self._log(
            pid,
            extracted.get("engine", "Amazon Bedrock"),
            "Estructuración y traducción a Lectura Fácil",
            extracted.get("easy_read_summary", "Receta procesada"),
        )

        prescription_id = new_id("rx")
        existing_by_key = {
            (normalize_text(m.name), normalize_text(m.specialty)): m for m in existing_meds
        }
        existing_doses = self.store.list_doses(pid)
        existing_dose_keys = {(d.medication_id, d.scheduled_time) for d in existing_doses}

        added_med_ids: list[str] = []
        created_doses: list[DoseEvent] = []
        for raw_med in extracted.get("medications", []):
            med_name = str(raw_med.get("name", "Medicamento")).strip()
            specialty = str(extracted.get("specialty", "Medicina General")).strip()
            dedup_key = (normalize_text(med_name), normalize_text(specialty))

            if dedup_key in existing_by_key:
                med = existing_by_key[dedup_key]
            else:
                med = Medication(
                    medication_id=new_id("med"),
                    patient_id=pid,
                    prescription_id=prescription_id,
                    name=med_name,
                    active_ingredient=str(raw_med.get("active_ingredient", med_name)).strip(),
                    dosage=str(raw_med.get("dosage", "1 tableta")).strip(),
                    frequency_label=str(raw_med.get("frequency_label", "Cada 24 horas")).strip(),
                    schedule_times=[str(t).strip() for t in raw_med.get("schedule_times", ["08:00"]) if str(t).strip()]
                    or ["08:00"],
                    instructions_easy=str(raw_med.get("instructions_easy", f"Toma {med_name}")).strip(),
                    take_with_food=bool(raw_med.get("take_with_food", False)),
                    packaging_description=str(raw_med.get("packaging_description", "Caja original")).strip(),
                    doctor_name=str(extracted.get("doctor_name", "Médico")).strip(),
                    specialty=specialty,
                    box_color_hint=str(raw_med.get("box_color_hint", "empaque original")).strip(),
                )
                self.store.save_medication(med)
                existing_by_key[dedup_key] = med

            added_med_ids.append(med.medication_id)

            for time_slot in med.schedule_times:
                if (med.medication_id, time_slot) in existing_dose_keys:
                    continue
                dose_id = new_id("dose")
                spoken_prompt = self._build_spoken_prompt(patient.patient_name, time_slot, med)
                scheduler_name = self.workflow.schedule_daily_reminder(
                    dose_id=dose_id,
                    patient_id=pid,
                    scheduled_time=time_slot,
                    wait_seconds=patient.demo_wait_seconds,
                )
                dose = DoseEvent(
                    dose_id=dose_id,
                    patient_id=pid,
                    medication_id=med.medication_id,
                    medication_name=med.name,
                    dosage=med.dosage,
                    scheduled_time=time_slot,
                    packaging_description=med.packaging_description,
                    instructions_easy=med.instructions_easy,
                    spoken_prompt=spoken_prompt,
                    wait_seconds=patient.demo_wait_seconds,
                    scheduler_name=scheduler_name,
                )
                self.store.save_dose(dose)
                existing_dose_keys.add((med.medication_id, time_slot))
                created_doses.append(dose)

        prescription = PrescriptionRecord(
            prescription_id=prescription_id,
            patient_id=pid,
            specialty=str(extracted.get("specialty", "Medicina General")),
            doctor_name=str(extracted.get("doctor_name", "Médico Tratante")),
            clinic_name=str(extracted.get("clinic_name", "Clínica Demo")),
            issued_date=str(extracted.get("issued_date", "2026-12-13")),
            s3_key=s3_key,
            ocr_text=ocr_text,
            easy_read_summary=str(extracted.get("easy_read_summary", "")),
            medication_ids=added_med_ids,
        )
        self.store.save_prescription(prescription)

        # Recompute pharmacological interactions across ALL doctors' prescriptions
        all_meds = self.store.list_medications(pid)
        interactions = detect_interactions(pid, all_meds)
        self.store.replace_interaction_alerts(pid, interactions)

        if interactions:
            self._log(
                pid,
                "Amazon Bedrock + Reglas Clínicas",
                f"Cruce multi-receta: {len(interactions)} alerta(s) detectada(s)",
                "; ".join(a.title for a in interactions),
            )

        rag_audit = self.clinical_rag.audit_regimen(patient, all_meds, interactions)
        self._log(
            pid,
            "Amazon S3 Knowledge Base + Bedrock RAG",
            (
                f"Auditoría clínica RAG: {rag_audit['critical_count']} alerta(s) crítica(s)"
                if rag_audit["critical_count"] > 0
                else f"Auditoría clínica RAG completada (Índice {rag_audit['safety_score']}/100)"
            ),
            rag_audit["overall_summary"],
        )

        self._log(
            pid,
            "Amazon DynamoDB + EventBridge Scheduler",
            "Plan diario unificado y tomas programadas",
            f"{len(all_meds)} medicamentos consolidados y {len(created_doses)} toma(s) nueva(s) programadas.",
        )

        return {
            "prescription": prescription.to_dict(),
            "new_interactions": [a.to_dict() for a in interactions],
            "clinical_audit": rag_audit,
            "dashboard": self.get_dashboard(pid),
        }

    def trigger_dose_call(self, dose_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        wait_seconds = payload.get("wait_seconds")
        result = self.workflow.start_autonomous_call(
            dose_id=dose_id,
            wait_seconds=int(wait_seconds) if wait_seconds is not None else None,
        )
        dose = result["dose"]
        polly_result = self.polly.synthesize(dose["spoken_prompt"])
        return {
            "call": result,
            "voice": polly_result,
            "dashboard": self.get_dashboard(dose["patient_id"]),
        }

    def confirm_dose(self, dose_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        dose = self.store.get_dose(dose_id)
        if not dose:
            raise ValueError(f"Toma no encontrada: {dose_id}")

        method = str(payload.get("method") or "button").strip()
        transcript = (payload.get("transcript") or "").strip() or None

        dose.status = "CONFIRMED"
        dose.confirmed_at = utc_now_iso()
        dose.confirmation_method = method
        dose.confirmation_transcript = transcript
        self.store.save_dose(dose)

        self._log(
            dose.patient_id,
            "Amazon Transcribe + DynamoDB" if method == "voice" else "Amazon DynamoDB",
            f"Toma confirmada ({method})",
            f"{dose.medication_name} ({dose.scheduled_time}) confirmada correctamente."
            + (f" Frase: '{transcript}'" if transcript else ""),
        )

        reply_text = f"¡Muy bien! Quedó confirmada tu toma de {dose.medication_name}."
        voice = self.polly.synthesize(reply_text)
        return {
            "dose": dose.to_dict(),
            "reply_text": reply_text,
            "voice": voice,
            "dashboard": self.get_dashboard(dose.patient_id),
        }

    def request_help(self, dose_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        dose = None if dose_id == "general" else self.store.get_dose(dose_id)
        if not dose:
            doses = self.store.list_doses(pid)
            dose = next((d for d in doses if d.status == "RINGING"), None) or (doses[0] if doses else None)

        if not dose:
            dose = DoseEvent(
                dose_id=new_id("dose"),
                patient_id=pid,
                medication_id="general",
                medication_name="Asistencia general del paciente",
                dosage="N/A",
                scheduled_time="Ahora",
                packaging_description="Sin medicamento específico",
                instructions_easy="El paciente solicitó ayuda directa.",
                spoken_prompt="",
                status="HELP_REQUESTED",
            )
        else:
            dose.status = "HELP_REQUESTED"
            dose.escalated_at = utc_now_iso()
            self.store.save_dose(dose)

        patient = self.store.get_patient(dose.patient_id)
        reason = (payload.get("reason") or "").strip() or "El paciente tocó el botón de ayuda o pidió apoyo por voz."
        alert, telemetry = self.sns.notify_caregiver(
            patient=patient,
            dose=dose,
            alert_type="HELP_REQUESTED",
            title=f"Solicitud de ayuda urgente: {patient.patient_name}",
            message=f"{reason} (Medicamento relacionado: {dose.medication_name}).",
        )
        self.store.save_caregiver_alert(alert)
        self.store.append_telemetry(telemetry)

        reply_text = f"Tranquila, ya avisé a {patient.caregiver_name.split('(')[0].strip()} para que te llame ahora mismo."
        voice = self.polly.synthesize(reply_text)
        return {
            "dose": dose.to_dict(),
            "caregiver_alert": alert.to_dict(),
            "reply_text": reply_text,
            "voice": voice,
            "dashboard": self.get_dashboard(dose.patient_id),
        }

    def verify_pill(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        dose_id = (payload.get("dose_id") or "").strip() or None
        sample_id = (payload.get("sample_id") or "").strip().lower() or None
        image_b64 = payload.get("image_base64")

        all_meds = self.store.list_medications(pid)
        doses = self.store.list_doses(pid)
        target_dose = self.store.get_dose(dose_id) if dose_id else None
        if not target_dose and doses:
            target_dose = next((d for d in doses if d.status == "RINGING"), None) or next(
                (d for d in doses if d.status == "SCHEDULED"), doses[0]
            )

        expected_med: Medication | None = None
        if target_dose:
            expected_med = next((m for m in all_meds if m.medication_id == target_dose.medication_id), None)
        if not expected_med and all_meds:
            expected_med = all_meds[0]

        image_bytes: bytes | None = None
        mime_type = "image/png"
        filename = payload.get("filename") or SAMPLE_BOX_FILES.get(sample_id or "", "camara-medicamento.png")
        if image_b64:
            image_bytes, mime_type = decode_base64_payload(image_b64)
        elif sample_id and sample_id in SAMPLE_BOX_FILES:
            image_bytes = self.s3.load_sample_bytes(SAMPLE_BOX_FILES[sample_id])

        if not image_bytes and not sample_id:
            raise ValueError("Captura una foto con la cámara, sube una imagen o elige una muestra.")

        s3_key = "local-camera"
        if image_bytes:
            s3_key = self.s3.store_bytes(
                data=image_bytes,
                prefix=f"verifications/{pid}",
                filename=filename,
                content_type=mime_type,
            )

        ocr_res = self.textract.extract_text(
            image_bytes=image_bytes,
            sample_id=sample_id,
            manual_text=payload.get("ocr_hint"),
            kind="box",
            filename_hint=filename,
        )
        ai_res = self.bedrock.verify_pill_image(
            image_bytes=image_bytes,
            mime_type=mime_type,
            ocr_text=ocr_res["text"],
            expected_med=expected_med,
            all_meds=all_meds,
            sample_id=sample_id or filename,
        )

        expected_name = expected_med.name if expected_med else "Losartán 50 mg"
        verification = PillVerificationResult(
            verification_id=new_id("ver"),
            patient_id=pid,
            dose_id=target_dose.dose_id if target_dose else None,
            verdict=ai_res["verdict"],
            expected_medication=expected_name,
            detected_medication=str(ai_res.get("detected_medication", "No identificado")),
            confidence=float(ai_res.get("confidence", 0.9)),
            easy_read_message=str(ai_res.get("easy_read_message", "")),
            safety_note=str(ai_res.get("safety_note", "")),
            s3_key=s3_key,
            ocr_text=ocr_res["text"],
        )
        self.store.save_verification(verification)
        vision_service = (
            "Amazon S3 + Textract + Bedrock Multimodal"
            if ocr_res["engine"] == "Amazon Textract"
            else "Amazon S3 + Bedrock Multimodal"
        )
        self._log(
            pid,
            vision_service,
            f"Verificación visual: {verification.verdict}",
            f"Esperado: {verification.expected_medication} | Detectado: {verification.detected_medication}",
        )

        voice = self.polly.synthesize(verification.easy_read_message)
        return {
            "verification": verification.to_dict(),
            "voice": voice,
            "dashboard": self.get_dashboard(pid),
        }

    def speak_text(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        text = str(payload.get("text") or "").strip()
        if not text:
            raise ValueError("El texto para sintetizar voz está vacío.")
        lang_code = payload.get("language")
        voice_id = get_language_meta(lang_code)[1]["polly_voice"] if lang_code else None
        voice = self.polly.synthesize(text, voice_id=voice_id)
        self._log(
            pid,
            voice.get("engine", "Amazon Polly"),
            "Lectura en voz alta generada",
            f"'{text[:70]}...'" if len(text) > 70 else f"'{text}'",
        )
        return {"voice": voice, "text": text}

    def create_manual_medication(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        patient = self.store.get_patient(pid)

        name = str(payload.get("name") or "").strip()
        if not name:
            raise ValueError("El nombre del medicamento es obligatorio.")

        active_ingredient = str(payload.get("active_ingredient") or name).strip()
        dosage = str(payload.get("dosage") or "1 tableta").strip()
        raw_times = payload.get("schedule_times")
        if isinstance(raw_times, str):
            schedule_times = [t.strip() for t in raw_times.split(",") if t.strip()]
        elif isinstance(raw_times, list):
            schedule_times = [str(t).strip() for t in raw_times if str(t).strip()]
        else:
            schedule_times = []
        if not schedule_times:
            schedule_times = ["09:00"]

        specialty = str(payload.get("specialty") or "Medicina General").strip()
        doctor_name = str(payload.get("doctor_name") or "Médico Tratante").strip()
        packaging = str(payload.get("packaging_description") or "Caja original").strip()
        instructions_easy = (
            str(payload.get("instructions_easy") or "").strip()
            or f"Toma {dosage} de {name} a la hora indicada."
        )
        take_with_food = bool(payload.get("take_with_food", False))

        med = Medication(
            medication_id=new_id("med"),
            patient_id=pid,
            prescription_id="manual-entry",
            name=name,
            active_ingredient=active_ingredient,
            dosage=dosage,
            frequency_label=str(payload.get("frequency_label") or f"{len(schedule_times)} vez/veces al día"),
            schedule_times=schedule_times,
            instructions_easy=instructions_easy,
            take_with_food=take_with_food,
            packaging_description=packaging,
            doctor_name=doctor_name,
            specialty=specialty,
            box_color_hint=packaging,
        )
        self.store.save_medication(med)

        created_doses: list[DoseEvent] = []
        for time_slot in schedule_times:
            dose_id = new_id("dose")
            spoken_prompt = self._build_spoken_prompt(patient.patient_name, time_slot, med)
            scheduler_name = self.workflow.schedule_daily_reminder(
                dose_id=dose_id,
                patient_id=pid,
                scheduled_time=time_slot,
                wait_seconds=patient.demo_wait_seconds,
            )
            dose = DoseEvent(
                dose_id=dose_id,
                patient_id=pid,
                medication_id=med.medication_id,
                medication_name=med.name,
                dosage=med.dosage,
                scheduled_time=time_slot,
                packaging_description=med.packaging_description,
                instructions_easy=med.instructions_easy,
                spoken_prompt=spoken_prompt,
                wait_seconds=patient.demo_wait_seconds,
                scheduler_name=scheduler_name,
            )
            self.store.save_dose(dose)
            created_doses.append(dose)

        all_meds = self.store.list_medications(pid)
        interactions = detect_interactions(pid, all_meds)
        self.store.replace_interaction_alerts(pid, interactions)

        rag_audit = self.clinical_rag.audit_regimen(patient, all_meds, interactions)
        self._log(
            pid,
            "Amazon S3 Knowledge Base + Bedrock RAG",
            f"Validación clínica RAG para {med.name}",
            rag_audit["overall_summary"],
        )

        self._log(
            pid,
            "Amazon DynamoDB + EventBridge Scheduler",
            f"Medicamento agregado manualmente: {med.name}",
            f"{len(created_doses)} toma(s) programadas ({', '.join(schedule_times)}).",
        )
        return {
            "medication": med.to_dict(),
            "interactions": [a.to_dict() for a in interactions],
            "clinical_audit": rag_audit,
            "dashboard": self.get_dashboard(pid),
        }

    def delete_medication(self, medication_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        removed_med = self.store.delete_medication(pid, medication_id)
        if not removed_med:
            raise ValueError(f"Medicamento no encontrado: {medication_id}")

        removed_doses = self.store.delete_doses_for_medication(pid, medication_id)
        for dose in removed_doses:
            self.workflow.delete_daily_reminder(dose.scheduler_name)

        all_meds = self.store.list_medications(pid)
        interactions = detect_interactions(pid, all_meds)
        self.store.replace_interaction_alerts(pid, interactions)

        self._log(
            pid,
            "Amazon DynamoDB + EventBridge Scheduler",
            f"Medicamento suspendido: {removed_med.name}",
            f"Se eliminaron {len(removed_doses)} toma(s). Alertas activas recalculadas: {len(interactions)}.",
        )
        return {
            "removed_medication": removed_med.to_dict(),
            "removed_doses_count": len(removed_doses),
            "remaining_interactions": [a.to_dict() for a in interactions],
            "dashboard": self.get_dashboard(pid),
        }

    def reschedule_dose(self, dose_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        dose = self.store.get_dose(dose_id)
        if not dose:
            raise ValueError(f"Toma no encontrada: {dose_id}")

        new_time = str(payload.get("scheduled_time") or "").strip()
        if not re.fullmatch(r"\d{2}:\d{2}", new_time):
            raise ValueError("El horario debe tener formato HH:MM (ej. 09:30).")

        patient = self.store.get_patient(dose.patient_id)
        meds = self.store.list_medications(dose.patient_id)
        med = next((m for m in meds if m.medication_id == dose.medication_id), None)

        dose.scheduled_time = new_time
        if med:
            dose.spoken_prompt = self._build_spoken_prompt(patient.patient_name, new_time, med)
        dose.scheduler_name = self.workflow.update_daily_reminder(
            scheduler_name=dose.scheduler_name,
            dose_id=dose.dose_id,
            patient_id=dose.patient_id,
            new_time=new_time,
            wait_seconds=patient.demo_wait_seconds,
        )
        self.store.save_dose(dose)

        self._log(
            dose.patient_id,
            "Amazon EventBridge Scheduler + DynamoDB",
            f"Toma reprogramada: {dose.medication_name}",
            f"Nuevo horario diario: {new_time} hrs.",
        )
        return {"dose": dose.to_dict(), "dashboard": self.get_dashboard(dose.patient_id)}

    def translate_dose(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        dose_id = str(payload.get("dose_id") or "").strip()
        target_language = str(payload.get("target_language") or "es").strip().lower()

        patient = self.store.get_patient(pid)
        doses = self.store.list_doses(pid)
        dose = self.store.get_dose(dose_id) if dose_id else (doses[0] if doses else None)
        if not dose:
            raise ValueError("No hay una toma disponible para traducir.")

        code, meta = get_language_meta(target_language)
        patient.patient_language = code
        self.store.save_patient(patient)

        translated_inst = self.translate.translate_text(dose.instructions_easy, code)
        translated_prompt = self.translate.translate_text(dose.spoken_prompt, code)
        translated_pack = self.translate.translate_text(dose.packaging_description, code)

        voice = self.polly.synthesize(translated_prompt["translated_text"], voice_id=meta["polly_voice"])

        self._log(
            pid,
            translated_prompt["engine"],
            f"Indicaciones traducidas a {meta['label']}",
            f"Dosis {dose.medication_name} con voz Polly {meta['polly_voice']}.",
        )

        return {
            "dose_id": dose.dose_id,
            "target_language": code,
            "language_label": meta["label"],
            "speech_lang": meta["speech_lang"],
            "polly_voice": meta["polly_voice"],
            "translated_instructions": translated_inst["translated_text"],
            "translated_prompt": translated_prompt["translated_text"],
            "translated_packaging": translated_pack["translated_text"],
            "voice": voice,
            "dashboard": self.get_dashboard(pid),
        }

    def parse_voice_confirmation(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        patient = self.store.get_patient(pid)
        dose_id = (payload.get("dose_id") or "").strip() or None
        transcript = payload.get("transcript")
        audio_b64 = payload.get("audio_base64")
        media_format = str(payload.get("media_format") or "webm").strip().lower()
        lang_code = payload.get("language") or patient.patient_language
        _, lang_meta = get_language_meta(lang_code)

        audio_bytes: bytes | None = None
        if audio_b64:
            audio_bytes, _ = decode_base64_payload(audio_b64)

        parsed = self.transcribe.transcribe_and_parse(
            transcript=transcript,
            audio_bytes=audio_bytes,
            media_format=media_format,
            language_code=lang_meta["transcribe_lang"],
        )
        self._log(
            pid,
            parsed.get("engine", "Amazon Transcribe"),
            f"Intención de voz detectada: {parsed['intent']}",
            f"Transcripción: '{parsed.get('transcript', '')}'",
        )

        if parsed["intent"] == "CONFIRM" and dose_id:
            confirmed = self.confirm_dose(
                dose_id,
                {"method": "voice", "transcript": parsed.get("transcript") or "sí, ya la tomé"},
            )
            return {"voice_intent": parsed, **confirmed}

        if parsed["intent"] == "HELP":
            helped = self.request_help(
                dose_id or "general",
                {
                    "patient_id": pid,
                    "reason": f"Paciente pidió ayuda por voz: '{parsed.get('transcript', '')}'",
                },
            )
            return {"voice_intent": parsed, **helped}

        voice = self.polly.synthesize(parsed["reply_text"], voice_id=lang_meta["polly_voice"])
        return {
            "voice_intent": parsed,
            "reply_text": parsed["reply_text"],
            "voice": voice,
            "dashboard": self.get_dashboard(pid),
        }

    def update_caregiver_settings(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        patient = self.store.get_patient(pid)

        if "patient_name" in payload and str(payload["patient_name"]).strip():
            patient.patient_name = str(payload["patient_name"]).strip()
        if "caregiver_name" in payload and str(payload["caregiver_name"]).strip():
            patient.caregiver_name = str(payload["caregiver_name"]).strip()
        if "caregiver_email" in payload:
            patient.caregiver_email = str(payload["caregiver_email"]).strip()
        if "caregiver_phone" in payload:
            patient.caregiver_phone = str(payload["caregiver_phone"]).strip()
        if "demo_wait_seconds" in payload:
            patient.demo_wait_seconds = max(5, min(int(payload["demo_wait_seconds"]), 1800))
        if "patient_language" in payload:
            code, _ = get_language_meta(str(payload["patient_language"]))
            patient.patient_language = code

        self.store.save_patient(patient)
        self._log(
            pid,
            "Amazon DynamoDB",
            "Preferencias de cuidador actualizadas",
            f"Ventana de escalamiento: {patient.demo_wait_seconds}s | Cuidador: {patient.caregiver_name}",
        )
        return {"patient": patient.to_dict(), "dashboard": self.get_dashboard(pid)}

    def acknowledge_alerts(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        alert_id = payload.get("caregiver_alert_id")
        for alert in self.store.list_caregiver_alerts(pid):
            if not alert_id or alert.caregiver_alert_id == alert_id:
                alert.acknowledged = True
                self.store.save_caregiver_alert(alert)
        return {"dashboard": self.get_dashboard(pid)}

    def load_demo_scenario(self) -> dict[str, Any]:
        pid = self.settings.default_patient_id
        self.store.reset_patient_data(pid)
        self.analyze_prescription({"patient_id": pid, "sample_id": "cardiologia"})
        self.analyze_prescription({"patient_id": pid, "sample_id": "endocrinologia"})

        # Seed rich realistic history: 1 confirmed morning dose + 2 camera verification records
        doses = self.store.list_doses(pid)
        met_dose = next((d for d in doses if "Metformina" in d.medication_name), None)
        if met_dose:
            met_dose.status = "CONFIRMED"
            met_dose.confirmed_at = utc_now_iso()
            met_dose.confirmation_method = "button"
            self.store.save_dose(met_dose)

        los_dose = next((d for d in doses if "Losartán" in d.medication_name), None)
        los_dose_id = los_dose.dose_id if los_dose else None
        self.verify_pill({"patient_id": pid, "dose_id": los_dose_id, "sample_id": "caja-losartan"})
        self.verify_pill({"patient_id": pid, "dose_id": los_dose_id, "sample_id": "pastilla-suelta"})

        self._log(
            pid,
            "CuidaVoz Demo",
            "Escenario demo con historial visual cargado",
            "Cardiología + Endocrinología, 1 toma confirmada y 2 verificaciones visuales en S3 listas para explorar.",
        )
        return {"dashboard": self.get_dashboard(pid)}

    def reset_demo(self) -> dict[str, Any]:
        pid = self.settings.default_patient_id
        self.store.reset_patient_data(pid)
        return {"dashboard": self.get_dashboard(pid)}

    def get_rag_audit(self, patient_id: str | None = None) -> dict[str, Any]:
        pid = patient_id or self.settings.default_patient_id
        patient = self.store.get_patient(pid)
        meds = self.store.list_medications(pid)
        interactions = self.store.list_interaction_alerts(pid)
        audit = self.clinical_rag.audit_regimen(patient, meds, interactions)
        return {"clinical_audit": audit, "disclaimer": MEDICAL_DISCLAIMER}

    def ask_rag_question(self, payload: dict[str, Any]) -> dict[str, Any]:
        pid = payload.get("patient_id") or self.settings.default_patient_id
        question = str(payload.get("question") or "").strip()
        patient = self.store.get_patient(pid)
        meds = self.store.list_medications(pid)
        interactions = self.store.list_interaction_alerts(pid)
        audit = self.clinical_rag.audit_regimen(patient, meds, interactions)

        rag_res = self.clinical_rag.ask_clinical_question(
            question=question,
            patient=patient,
            medications=meds,
            audit=audit,
        )
        self._log(
            pid,
            "Amazon S3 Knowledge Base + Bedrock RAG",
            "Consulta clínica fundamentada",
            f"Pregunta: '{question[:80]}' -> {len(rag_res['sources'])} fuente(s) citadas",
        )
        spoken_snippet = rag_res["answer"][:640].strip()
        voice = self.polly.synthesize(spoken_snippet)
        return {
            **rag_res,
            "voice": voice,
            "dashboard": self.get_dashboard(pid),
        }
