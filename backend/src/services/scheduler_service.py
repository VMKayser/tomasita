"""Autonomous call & escalation orchestration via EventBridge Scheduler + Step Functions (or local runner)."""

from __future__ import annotations

import json
import threading
import time
from typing import Any

from ..config import Settings
from ..models import TelemetryEvent, new_id, utc_now_iso
from ..store import DataStore
from .connect_service import ConnectService
from .sns_service import SNSService


class AutonomousWorkflowService:
    def __init__(self, settings: Settings, store: DataStore) -> None:
        self.settings = settings
        self.store = store
        self.sns_service = SNSService(settings)
        self.connect_service = ConnectService(settings)

    def schedule_daily_reminder(self, dose_id: str, patient_id: str, scheduled_time: str, wait_seconds: int) -> str | None:
        """Register an Amazon EventBridge Scheduler rule for the dose in AWS mode."""
        if not (self.settings.is_aws and self.settings.step_function_arn and self.settings.scheduler_role_arn):
            return None

        try:
            import boto3

            hour_str, minute_str = (scheduled_time.split(":") + ["00"])[:2]
            hour = int(hour_str)
            minute = int(minute_str)
            scheduler_name = f"cuidavoz-{dose_id}"[:64]

            scheduler = boto3.client("scheduler", region_name=self.settings.aws_region)
            payload = {
                "dose_id": dose_id,
                "patient_id": patient_id,
                "waitSeconds": wait_seconds,
            }
            scheduler.create_schedule(
                Name=scheduler_name,
                ScheduleExpression=f"cron({minute} {hour} * * ? *)",
                ScheduleExpressionTimezone="America/Mexico_City",
                FlexibleTimeWindow={"Mode": "OFF"},
                Target={
                    "Arn": self.settings.step_function_arn,
                    "RoleArn": self.settings.scheduler_role_arn,
                    "Input": json.dumps(payload),
                },
                ActionAfterCompletion="NONE",
            )
            return scheduler_name
        except Exception:
            return None

    def delete_daily_reminder(self, scheduler_name: str | None) -> bool:
        """Delete an EventBridge Scheduler rule when a medication is suspended."""
        if not (self.settings.is_aws and scheduler_name):
            return False
        try:
            import boto3

            scheduler = boto3.client("scheduler", region_name=self.settings.aws_region)
            scheduler.delete_schedule(Name=scheduler_name)
            return True
        except Exception:
            return False

    def update_daily_reminder(
        self,
        scheduler_name: str | None,
        dose_id: str,
        patient_id: str,
        new_time: str,
        wait_seconds: int,
    ) -> str | None:
        if scheduler_name:
            self.delete_daily_reminder(scheduler_name)
        return self.schedule_daily_reminder(dose_id, patient_id, new_time, wait_seconds)

    def start_autonomous_call(self, dose_id: str, wait_seconds: int | None = None) -> dict[str, Any]:
        dose = self.store.get_dose(dose_id)
        if not dose:
            raise ValueError(f"Dose not found: {dose_id}")

        patient = self.store.get_patient(dose.patient_id)
        effective_wait = int(wait_seconds if wait_seconds is not None else patient.demo_wait_seconds or 25)
        effective_wait = max(1, min(effective_wait, 1800))

        # Reset status so demo can re-run any dose cleanly and capture call_started_at token
        call_token = utc_now_iso()
        dose.status = "RINGING"
        dose.wait_seconds = effective_wait
        dose.call_started_at = call_token
        dose.confirmed_at = None
        dose.escalated_at = None
        dose.confirmation_method = None
        dose.confirmation_transcript = None

        if self.settings.is_aws and self.settings.step_function_arn:
            import boto3

            sfn = boto3.client("stepfunctions", region_name=self.settings.aws_region)
            sfn_input = {
                "dose_id": dose.dose_id,
                "patient_id": dose.patient_id,
                "waitSeconds": effective_wait,
                "call_started_at": call_token,
            }
            exec_resp = sfn.start_execution(
                stateMachineArn=self.settings.step_function_arn,
                input=json.dumps(sfn_input),
            )
            dose.step_function_execution_arn = exec_resp.get("executionArn")
            self.store.save_dose(dose)

            self.store.append_telemetry(
                TelemetryEvent(
                    event_id=new_id("tel"),
                    patient_id=dose.patient_id,
                    service="AWS Step Functions",
                    action="Ejecución autónoma iniciada",
                    detail=(
                        f"Llamada proactiva por {dose.medication_name}. "
                        f"Espera configurada: {effective_wait}s antes de escalar a SNS."
                    ),
                    mode="aws",
                )
            )
            return {
                "dose": dose.to_dict(),
                "wait_seconds": effective_wait,
                "execution_arn": dose.step_function_execution_arn,
            }

        # Local mode: trigger call immediately and run timed state machine on background thread
        self.store.save_dose(dose)
        self.trigger_patient_call(dose.dose_id, wait_seconds=effective_wait, call_token=call_token)

        worker = threading.Thread(
            target=self._local_wait_and_escalate,
            args=(dose.dose_id, effective_wait, call_token),
            daemon=True,
        )
        worker.start()

        return {
            "dose": (self.store.get_dose(dose.dose_id) or dose).to_dict(),
            "wait_seconds": effective_wait,
            "execution_arn": None,
        }

    def _local_wait_and_escalate(self, dose_id: str, wait_seconds: int, call_token: str) -> None:
        deadline = time.monotonic() + wait_seconds
        while time.monotonic() < deadline:
            current = self.store.get_dose(dose_id)
            if not current or current.call_started_at != call_token:
                return
            if current.status in ("CONFIRMED", "HELP_REQUESTED", "ESCALATED"):
                return
            time.sleep(min(0.25, max(0.05, deadline - time.monotonic())))
        self.check_and_maybe_escalate(dose_id, expected_call_token=call_token)

    def trigger_patient_call(
        self,
        dose_id: str,
        wait_seconds: int | None = None,
        call_token: str | None = None,
    ) -> dict[str, Any]:
        dose = self.store.get_dose(dose_id)
        if not dose:
            return {"status": "NOT_FOUND", "dose_id": dose_id}

        if dose.status == "CONFIRMED":
            return {"status": "CONFIRMED", "dose_id": dose_id, "already_confirmed": True}

        dose.status = "RINGING"
        if wait_seconds is not None:
            dose.wait_seconds = int(wait_seconds)
        if call_token:
            dose.call_started_at = call_token
        elif not dose.call_started_at:
            dose.call_started_at = utc_now_iso()
        self.store.save_dose(dose)

        patient = self.store.get_patient(dose.patient_id)
        connect_result = self.connect_service.try_outbound_call(patient, dose)

        mode_label = "aws" if self.settings.is_aws else "local"
        self.store.append_telemetry(
            TelemetryEvent(
                event_id=new_id("tel"),
                patient_id=dose.patient_id,
                service="EventBridge + Step Functions" if self.settings.is_aws else "Motor Autónomo (EventBridge/SFN)",
                action=f"Llamada proactiva activada: {dose.medication_name}",
                detail=(
                    f"Estado=RINGING para toma de las {dose.scheduled_time}. "
                    f"Ventana de confirmación: {dose.wait_seconds}s."
                    + (f" Connect ContactId={connect_result.get('contact_id')}" if connect_result.get("triggered") else "")
                ),
                mode=mode_label,
            )
        )
        return {
            "status": dose.status,
            "dose_id": dose.dose_id,
            "patient_id": dose.patient_id,
            "waitSeconds": dose.wait_seconds,
            "call_started_at": dose.call_started_at,
            "connect": connect_result,
        }

    def check_dose_status(self, dose_id: str) -> dict[str, Any]:
        dose = self.store.get_dose(dose_id)
        if not dose:
            return {"status": "NOT_FOUND", "dose_id": dose_id, "confirmed": False}
        return {
            "status": dose.status,
            "dose_id": dose.dose_id,
            "patient_id": dose.patient_id,
            "confirmed": dose.status == "CONFIRMED",
            "call_started_at": dose.call_started_at,
        }

    def check_and_maybe_escalate(
        self,
        dose_id: str,
        expected_call_token: str | None = None,
    ) -> dict[str, Any]:
        dose = self.store.get_dose(dose_id)
        if not dose:
            return {"status": "NOT_FOUND", "escalated": False}

        if expected_call_token and dose.call_started_at != expected_call_token:
            return {"status": dose.status, "escalated": False, "stale_execution": True}

        if dose.status == "CONFIRMED":
            return {"status": "CONFIRMED", "escalated": False, "dose_id": dose_id}

        if dose.status != "RINGING":
            return {"status": dose.status, "escalated": False, "dose_id": dose_id}

        dose.status = "ESCALATED"
        dose.escalated_at = utc_now_iso()
        self.store.save_dose(dose)

        patient = self.store.get_patient(dose.patient_id)
        alert, telemetry = self.sns_service.notify_caregiver(
            patient=patient,
            dose=dose,
            alert_type="MISSED_DOSE",
            title=f"Sin confirmación de {dose.medication_name} ({dose.scheduled_time})",
            message=(
                f"{patient.patient_name} no confirmó su toma de {dose.medication_name} ({dose.dosage}) "
                f"después de {dose.wait_seconds} segundos de llamada proactiva."
            ),
        )
        self.store.save_caregiver_alert(alert)
        self.store.append_telemetry(telemetry)

        return {
            "status": "ESCALATED",
            "escalated": True,
            "dose_id": dose.dose_id,
            "caregiver_alert": alert.to_dict(),
        }
