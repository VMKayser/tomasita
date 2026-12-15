"""Domain models and JSON serialization helpers for Tomasita."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import uuid
from typing import Any


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


@dataclass
class PatientProfile:
    patient_id: str
    patient_name: str
    patient_age_label: str
    caregiver_name: str
    caregiver_email: str
    caregiver_phone: str
    demo_wait_seconds: int = 25
    patient_language: str = "es"
    updated_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class PrescriptionRecord:
    prescription_id: str
    patient_id: str
    specialty: str
    doctor_name: str
    clinic_name: str
    issued_date: str
    s3_key: str
    ocr_text: str
    easy_read_summary: str
    medication_ids: list[str] = field(default_factory=list)
    unrecognized_segments: list[str] = field(default_factory=list)
    created_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class Medication:
    medication_id: str
    patient_id: str
    prescription_id: str
    name: str
    active_ingredient: str
    dosage: str
    frequency_label: str
    schedule_times: list[str]
    instructions_easy: str
    take_with_food: bool
    packaging_description: str
    doctor_name: str
    specialty: str
    box_color_hint: str
    # APPROVED: programado y con llamadas. PENDING_REVIEW: retenido hasta que el cuidador lo apruebe
    # (alerta clínica grave o datos que no se leyeron de la receta).
    review_status: str = "APPROVED"
    review_reasons: list[str] = field(default_factory=list)
    as_needed: bool = False
    duration_days: int | None = None
    missing_fields: list[str] = field(default_factory=list)
    created_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class InteractionAlert:
    alert_id: str
    patient_id: str
    severity: str  # "HIGH" | "MEDIUM" | "INFO"
    title: str
    medication_a: str
    medication_b: str
    specialty_a: str
    specialty_b: str
    easy_explanation: str
    recommended_action: str
    disclaimer: str
    created_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class DoseEvent:
    dose_id: str
    patient_id: str
    medication_id: str
    medication_name: str
    dosage: str
    scheduled_time: str
    packaging_description: str
    instructions_easy: str
    spoken_prompt: str
    status: str = "SCHEDULED"  # SCHEDULED | ON_HOLD | AS_NEEDED | RINGING | CONFIRMED | ESCALATED | HELP_REQUESTED
    confirmation_method: str | None = None
    confirmation_transcript: str | None = None
    confirmed_by: str | None = None
    as_needed: bool = False
    wait_seconds: int = 25
    call_started_at: str | None = None
    confirmed_at: str | None = None
    escalated_at: str | None = None
    scheduler_name: str | None = None
    step_function_execution_arn: str | None = None
    updated_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class CaregiverAlert:
    caregiver_alert_id: str
    patient_id: str
    dose_id: str
    alert_type: str  # "MISSED_DOSE" | "HELP_REQUESTED" | "INTERACTION_DETECTED"
    severity: str  # "CRITICAL" | "HIGH"
    title: str
    message: str
    channel: str  # "Amazon SNS + Panel Familiar" | "Simulador Local SNS"
    sns_message_id: str | None = None
    acknowledged: bool = False
    created_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class PillVerificationResult:
    verification_id: str
    patient_id: str
    dose_id: str | None
    verdict: str  # "MATCH" | "MISMATCH" | "UNCLEAR_LOOSE_PILL"
    expected_medication: str
    detected_medication: str
    confidence: float
    easy_read_message: str
    safety_note: str
    s3_key: str
    ocr_text: str
    created_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class TelemetryEvent:
    event_id: str
    patient_id: str
    service: str
    action: str
    detail: str
    mode: str
    created_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def default_patient_profile(patient_id: str) -> PatientProfile:
    return PatientProfile(
        patient_id=patient_id,
        patient_name="Doña Rosa Martínez (Ejemplo)",
        patient_age_label="74 años",
        caregiver_name="María Martínez (Hija / Cuidadora)",
        caregiver_email="cuidadora.demo@example.com",
        caregiver_phone="+520000000000",
        demo_wait_seconds=25,
    )
