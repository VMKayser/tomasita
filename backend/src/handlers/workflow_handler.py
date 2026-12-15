"""AWS Lambda handler invoked by AWS Step Functions for autonomous dose escalation."""

from __future__ import annotations

from typing import Any

from ..api_core import CuidaVozApp

_APP: CuidaVozApp | None = None


def get_app() -> CuidaVozApp:
    global _APP
    if _APP is None:
        _APP = CuidaVozApp()
    return _APP


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    action = str(event.get("action") or "").upper()
    dose_id = str(event.get("dose_id") or "")
    wait_seconds = event.get("waitSeconds")
    call_token = event.get("call_started_at")

    app = get_app()
    if action == "TRIGGER_CALL":
        return app.workflow.trigger_patient_call(
            dose_id=dose_id,
            wait_seconds=int(wait_seconds) if wait_seconds is not None else None,
            call_token=call_token,
        )
    if action == "CHECK_STATUS":
        return app.workflow.check_dose_status(dose_id=dose_id)
    if action == "ESCALATE":
        return app.workflow.check_and_maybe_escalate(
            dose_id=dose_id,
            expected_call_token=call_token,
        )

    raise ValueError(f"Acción de Step Functions no soportada: {action}")
