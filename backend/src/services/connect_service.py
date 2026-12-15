"""Optional Amazon Connect outbound PSTN voice call adapter."""

from __future__ import annotations

from typing import Any

from ..config import Settings
from ..models import DoseEvent, PatientProfile


class ConnectService:
    """Optional PSTN outbound call hook via Amazon Connect.

    Only executes if CONNECT_INSTANCE_ID, CONNECT_CONTACT_FLOW_ID, and CONNECT_SOURCE_PHONE
    are configured and caregiver/patient phone is a valid E.164 destination.
    Never blocks the core web + SNS autonomous flow when unconfigured.
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    @property
    def is_enabled(self) -> bool:
        return self.settings.has_connect

    def try_outbound_call(self, patient: PatientProfile, dose: DoseEvent) -> dict[str, Any]:
        if not self.is_enabled:
            return {"triggered": False, "reason": "connect_not_configured"}

        dest_phone = (patient.caregiver_phone or "").strip()
        if not dest_phone.startswith("+") or dest_phone.endswith("00000000"):
            return {"triggered": False, "reason": "no_real_phone_configured"}

        try:
            import boto3

            connect = boto3.client("connect", region_name=self.settings.aws_region)
            resp = connect.start_outbound_voice_contact(
                DestinationPhoneNumber=dest_phone,
                ContactFlowId=self.settings.connect_contact_flow_id,
                InstanceId=self.settings.connect_instance_id,
                SourcePhoneNumber=self.settings.connect_source_phone,
                Attributes={
                    "patientName": patient.patient_name,
                    "medicationName": dose.medication_name,
                    "spokenPrompt": dose.spoken_prompt[:1000],
                    "doseId": dose.dose_id,
                },
            )
            return {"triggered": True, "contact_id": resp.get("ContactId")}
        except Exception as exc:
            return {"triggered": False, "reason": str(exc)}
