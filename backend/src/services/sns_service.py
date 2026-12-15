"""Amazon SNS caregiver notification service (Email + SMS + in-app alert)."""

from __future__ import annotations

from typing import Any

from ..config import Settings
from ..models import CaregiverAlert, DoseEvent, PatientProfile, TelemetryEvent, new_id


class SNSService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def notify_caregiver(
        self,
        patient: PatientProfile,
        dose: DoseEvent,
        alert_type: str,
        title: str,
        message: str,
    ) -> tuple[CaregiverAlert, TelemetryEvent]:
        sns_message_id: str | None = None
        channel = "Simulador Local SNS + Panel Familiar"
        mode_label = "aws" if self.settings.is_aws else "local"

        if self.settings.is_aws:
            import boto3

            sns = boto3.client("sns", region_name=self.settings.aws_region)
            if self.settings.sns_topic_arn:
                try:
                    resp = sns.publish(
                        TopicArn=self.settings.sns_topic_arn,
                        Subject=f"[CuidaVoz ALERTA] {title}"[:100],
                        Message=(
                            f"{title}\n\n"
                            f"Paciente: {patient.patient_name}\n"
                            f"Medicamento: {dose.medication_name} ({dose.dosage})\n"
                            f"Hora programada: {dose.scheduled_time}\n\n"
                            f"Detalle: {message}\n\n"
                            "Por favor comuniquese con su familiar o revise el panel CuidaVoz."
                        ),
                    )
                    sns_message_id = resp.get("MessageId")
                    channel = "Amazon SNS (Topic Email/SMS) + Panel Familiar"
                except Exception:
                    channel = "Panel Familiar (SNS fallback)"

            # Optional direct SMS if caregiver provided a valid E.164 non-placeholder phone
            phone = (patient.caregiver_phone or "").strip()
            if phone.startswith("+") and len(phone) >= 10 and not phone.endswith("00000000"):
                try:
                    sms_resp = sns.publish(
                        PhoneNumber=phone,
                        Message=f"CuidaVoz ALERTA: {patient.patient_name} - {title}. {message}"[:155],
                    )
                    if not sns_message_id:
                        sns_message_id = sms_resp.get("MessageId")
                    channel = "Amazon SNS (SMS + Topic) + Panel Familiar"
                except Exception:
                    pass

        alert = CaregiverAlert(
            caregiver_alert_id=new_id("calert"),
            patient_id=patient.patient_id,
            dose_id=dose.dose_id,
            alert_type=alert_type,
            severity="CRITICAL" if alert_type in ("MISSED_DOSE", "HELP_REQUESTED") else "HIGH",
            title=title,
            message=message,
            channel=channel,
            sns_message_id=sns_message_id,
        )
        telemetry = TelemetryEvent(
            event_id=new_id("tel"),
            patient_id=patient.patient_id,
            service="Amazon SNS",
            action=f"Alerta enviada al cuidador ({alert_type})",
            detail=f"{title} — Canal: {channel}" + (f" (MessageId: {sns_message_id})" if sns_message_id else ""),
            mode=mode_label,
        )
        return alert, telemetry
