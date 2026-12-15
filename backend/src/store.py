"""Data persistence abstraction supporting Local JSON and Amazon DynamoDB."""

from __future__ import annotations

from abc import ABC, abstractmethod
from decimal import Decimal
import json
import os
from pathlib import Path
import threading
from typing import Any

from .config import Settings
from .models import (
    CaregiverAlert,
    DoseEvent,
    InteractionAlert,
    Medication,
    PatientProfile,
    PillVerificationResult,
    PrescriptionRecord,
    TelemetryEvent,
    default_patient_profile,
    utc_now_iso,
)


def _to_dynamo(value: Any) -> Any:
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _to_dynamo(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    return value


def _from_dynamo(value: Any) -> Any:
    if isinstance(value, Decimal):
        if value == int(value):
            return int(value)
        return float(value)
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    return value


def _safe_construct(cls: type[Any], data: dict[str, Any]) -> Any:
    allowed = cls.__dataclass_fields__
    filtered = {k: v for k, v in data.items() if k in allowed}
    return cls(**filtered)


class DataStore(ABC):
    @abstractmethod
    def get_patient(self, patient_id: str) -> PatientProfile: ...

    @abstractmethod
    def save_patient(self, patient: PatientProfile) -> None: ...

    @abstractmethod
    def list_prescriptions(self, patient_id: str) -> list[PrescriptionRecord]: ...

    @abstractmethod
    def save_prescription(self, prescription: PrescriptionRecord) -> None: ...

    @abstractmethod
    def list_medications(self, patient_id: str) -> list[Medication]: ...

    @abstractmethod
    def save_medication(self, medication: Medication) -> None: ...

    @abstractmethod
    def delete_medication(self, patient_id: str, medication_id: str) -> Medication | None: ...

    @abstractmethod
    def delete_doses_for_medication(self, patient_id: str, medication_id: str) -> list[DoseEvent]: ...

    @abstractmethod
    def list_interaction_alerts(self, patient_id: str) -> list[InteractionAlert]: ...

    @abstractmethod
    def replace_interaction_alerts(self, patient_id: str, alerts: list[InteractionAlert]) -> None: ...

    @abstractmethod
    def list_doses(self, patient_id: str) -> list[DoseEvent]: ...

    @abstractmethod
    def get_dose(self, dose_id: str) -> DoseEvent | None: ...

    @abstractmethod
    def save_dose(self, dose: DoseEvent) -> None: ...

    @abstractmethod
    def list_caregiver_alerts(self, patient_id: str) -> list[CaregiverAlert]: ...

    @abstractmethod
    def save_caregiver_alert(self, alert: CaregiverAlert) -> None: ...

    @abstractmethod
    def list_telemetry(self, patient_id: str) -> list[TelemetryEvent]: ...

    @abstractmethod
    def append_telemetry(self, event: TelemetryEvent) -> None: ...

    @abstractmethod
    def list_verifications(self, patient_id: str) -> list[PillVerificationResult]: ...

    @abstractmethod
    def save_verification(self, verification: PillVerificationResult) -> None: ...

    @abstractmethod
    def reset_patient_data(self, patient_id: str) -> PatientProfile: ...


class LocalJsonStore(DataStore):
    """Thread-safe local JSON state store for local execution & unit testing."""

    _locks_guard = threading.Lock()
    _locks_by_path: dict[str, threading.RLock] = {}

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.state_path = self.data_dir / "state.json"
        key = str(self.state_path.resolve())
        with self._locks_guard:
            if key not in self._locks_by_path:
                self._locks_by_path[key] = threading.RLock()
            self._lock = self._locks_by_path[key]

    def _read_raw(self) -> dict[str, Any]:
        if not self.state_path.exists():
            return {"patients": {}}
        try:
            with self.state_path.open("r", encoding="utf-8") as fh:
                data = json.load(fh)
            if not isinstance(data, dict) or "patients" not in data:
                return {"patients": {}}
            return data
        except (json.JSONDecodeError, OSError):
            return {"patients": {}}

    def _write_raw(self, data: dict[str, Any]) -> None:
        tmp_path = self.state_path.with_suffix(".tmp")
        with tmp_path.open("w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, self.state_path)

    def _ensure_patient_bucket(self, raw: dict[str, Any], patient_id: str) -> dict[str, Any]:
        patients = raw.setdefault("patients", {})
        if patient_id not in patients:
            patients[patient_id] = {
                "profile": default_patient_profile(patient_id).to_dict(),
                "prescriptions": [],
                "medications": [],
                "interaction_alerts": [],
                "doses": [],
                "caregiver_alerts": [],
                "telemetry": [],
                "verifications": [],
            }
        return patients[patient_id]

    def get_patient(self, patient_id: str) -> PatientProfile:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            self._write_raw(raw)
            return _safe_construct(PatientProfile, bucket["profile"])

    def save_patient(self, patient: PatientProfile) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient.patient_id)
            patient.updated_at = utc_now_iso()
            bucket["profile"] = patient.to_dict()
            self._write_raw(raw)

    def list_prescriptions(self, patient_id: str) -> list[PrescriptionRecord]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            items = [_safe_construct(PrescriptionRecord, item) for item in bucket.get("prescriptions", [])]
            items.sort(key=lambda r: r.created_at, reverse=True)
            return items

    def save_prescription(self, prescription: PrescriptionRecord) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, prescription.patient_id)
            items = [p for p in bucket["prescriptions"] if p["prescription_id"] != prescription.prescription_id]
            items.append(prescription.to_dict())
            bucket["prescriptions"] = items
            self._write_raw(raw)

    def list_medications(self, patient_id: str) -> list[Medication]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            return [_safe_construct(Medication, item) for item in bucket.get("medications", [])]

    def save_medication(self, medication: Medication) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, medication.patient_id)
            items = [m for m in bucket["medications"] if m["medication_id"] != medication.medication_id]
            items.append(medication.to_dict())
            bucket["medications"] = items
            self._write_raw(raw)

    def delete_medication(self, patient_id: str, medication_id: str) -> Medication | None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            removed: Medication | None = None
            kept: list[dict[str, Any]] = []
            for item in bucket.get("medications", []):
                if item.get("medication_id") == medication_id and removed is None:
                    removed = _safe_construct(Medication, item)
                else:
                    kept.append(item)
            bucket["medications"] = kept
            self._write_raw(raw)
            return removed

    def delete_doses_for_medication(self, patient_id: str, medication_id: str) -> list[DoseEvent]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            removed: list[DoseEvent] = []
            kept: list[dict[str, Any]] = []
            for item in bucket.get("doses", []):
                if item.get("medication_id") == medication_id:
                    removed.append(_safe_construct(DoseEvent, item))
                else:
                    kept.append(item)
            bucket["doses"] = kept
            self._write_raw(raw)
            return removed

    def list_interaction_alerts(self, patient_id: str) -> list[InteractionAlert]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            return [_safe_construct(InteractionAlert, item) for item in bucket.get("interaction_alerts", [])]

    def replace_interaction_alerts(self, patient_id: str, alerts: list[InteractionAlert]) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            bucket["interaction_alerts"] = [a.to_dict() for a in alerts]
            self._write_raw(raw)

    def list_doses(self, patient_id: str) -> list[DoseEvent]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            doses = [_safe_construct(DoseEvent, item) for item in bucket.get("doses", [])]
            doses.sort(key=lambda d: d.scheduled_time)
            return doses

    def get_dose(self, dose_id: str) -> DoseEvent | None:
        with self._lock:
            raw = self._read_raw()
            for bucket in raw.get("patients", {}).values():
                for item in bucket.get("doses", []):
                    if item.get("dose_id") == dose_id:
                        return _safe_construct(DoseEvent, item)
            return None

    def save_dose(self, dose: DoseEvent) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, dose.patient_id)
            dose.updated_at = utc_now_iso()
            items = [d for d in bucket["doses"] if d["dose_id"] != dose.dose_id]
            items.append(dose.to_dict())
            bucket["doses"] = items
            self._write_raw(raw)

    def list_caregiver_alerts(self, patient_id: str) -> list[CaregiverAlert]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            alerts = [_safe_construct(CaregiverAlert, item) for item in bucket.get("caregiver_alerts", [])]
            alerts.sort(key=lambda a: a.created_at, reverse=True)
            return alerts

    def save_caregiver_alert(self, alert: CaregiverAlert) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, alert.patient_id)
            items = [a for a in bucket["caregiver_alerts"] if a["caregiver_alert_id"] != alert.caregiver_alert_id]
            items.append(alert.to_dict())
            bucket["caregiver_alerts"] = items
            self._write_raw(raw)

    def list_telemetry(self, patient_id: str) -> list[TelemetryEvent]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            events = [_safe_construct(TelemetryEvent, item) for item in bucket.get("telemetry", [])]
            events.sort(key=lambda t: t.created_at, reverse=True)
            return events[:40]

    def append_telemetry(self, event: TelemetryEvent) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, event.patient_id)
            bucket["telemetry"].append(event.to_dict())
            bucket["telemetry"] = bucket["telemetry"][-60:]
            self._write_raw(raw)

    def list_verifications(self, patient_id: str) -> list[PillVerificationResult]:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, patient_id)
            items = [_safe_construct(PillVerificationResult, item) for item in bucket.get("verifications", [])]
            items.sort(key=lambda v: v.created_at, reverse=True)
            return items[:20]

    def save_verification(self, verification: PillVerificationResult) -> None:
        with self._lock:
            raw = self._read_raw()
            bucket = self._ensure_patient_bucket(raw, verification.patient_id)
            bucket["verifications"].append(verification.to_dict())
            bucket["verifications"] = bucket["verifications"][-30:]
            self._write_raw(raw)

    def reset_patient_data(self, patient_id: str) -> PatientProfile:
        with self._lock:
            raw = self._read_raw()
            existing = raw.get("patients", {}).get(patient_id, {}).get("profile")
            profile = (
                _safe_construct(PatientProfile, existing) if existing else default_patient_profile(patient_id)
            )
            profile.patient_language = "es"
            profile.updated_at = utc_now_iso()
            raw.setdefault("patients", {})[patient_id] = {
                "profile": profile.to_dict(),
                "prescriptions": [],
                "medications": [],
                "interaction_alerts": [],
                "doses": [],
                "caregiver_alerts": [],
                "telemetry": [],
                "verifications": [],
            }
            self._write_raw(raw)
            return profile


class DynamoDBStore(DataStore):
    """Amazon DynamoDB-backed store across Patients, Medications (multi-entity), and DoseEvents."""

    def __init__(self, settings: Settings) -> None:
        import boto3  # lazy import so local mode doesn't require boto3

        dynamo = boto3.resource("dynamodb", region_name=settings.aws_region)
        self.patients_tbl = dynamo.Table(settings.patients_table)
        self.records_tbl = dynamo.Table(settings.medications_table)
        self.doses_tbl = dynamo.Table(settings.dose_events_table)

    def _query_records(self, patient_id: str, prefix: str) -> list[dict[str, Any]]:
        from boto3.dynamodb.conditions import Key

        items: list[dict[str, Any]] = []
        resp = self.records_tbl.query(
            KeyConditionExpression=Key("patient_id").eq(patient_id) & Key("record_key").begins_with(prefix)
        )
        items.extend(resp.get("Items", []))
        while "LastEvaluatedKey" in resp:
            resp = self.records_tbl.query(
                KeyConditionExpression=Key("patient_id").eq(patient_id) & Key("record_key").begins_with(prefix),
                ExclusiveStartKey=resp["LastEvaluatedKey"],
            )
            items.extend(resp.get("Items", []))
        return [_from_dynamo(item) for item in items]

    def _put_record(self, patient_id: str, record_key: str, payload: dict[str, Any]) -> None:
        item = dict(payload)
        item["patient_id"] = patient_id
        item["record_key"] = record_key
        self.records_tbl.put_item(Item=_to_dynamo(item))

    @staticmethod
    def _strip_key(item: dict[str, Any]) -> dict[str, Any]:
        cleaned = dict(item)
        cleaned.pop("record_key", None)
        return cleaned

    def get_patient(self, patient_id: str) -> PatientProfile:
        resp = self.patients_tbl.get_item(Key={"patient_id": patient_id})
        item = resp.get("Item")
        if not item:
            profile = default_patient_profile(patient_id)
            self.save_patient(profile)
            return profile
        return _safe_construct(PatientProfile, _from_dynamo(item))

    def save_patient(self, patient: PatientProfile) -> None:
        patient.updated_at = utc_now_iso()
        self.patients_tbl.put_item(Item=_to_dynamo(patient.to_dict()))

    def list_prescriptions(self, patient_id: str) -> list[PrescriptionRecord]:
        items = self._query_records(patient_id, "RX#")
        records = [_safe_construct(PrescriptionRecord, self._strip_key(i)) for i in items]
        records.sort(key=lambda r: r.created_at, reverse=True)
        return records

    def save_prescription(self, prescription: PrescriptionRecord) -> None:
        self._put_record(
            prescription.patient_id,
            f"RX#{prescription.prescription_id}",
            prescription.to_dict(),
        )

    def list_medications(self, patient_id: str) -> list[Medication]:
        items = self._query_records(patient_id, "MED#")
        return [_safe_construct(Medication, self._strip_key(i)) for i in items]

    def save_medication(self, medication: Medication) -> None:
        self._put_record(
            medication.patient_id,
            f"MED#{medication.medication_id}",
            medication.to_dict(),
        )

    def delete_medication(self, patient_id: str, medication_id: str) -> Medication | None:
        record_key = f"MED#{medication_id}"
        resp = self.records_tbl.get_item(Key={"patient_id": patient_id, "record_key": record_key})
        item = resp.get("Item")
        if not item:
            return None
        self.records_tbl.delete_item(Key={"patient_id": patient_id, "record_key": record_key})
        return _safe_construct(Medication, self._strip_key(_from_dynamo(item)))

    def delete_doses_for_medication(self, patient_id: str, medication_id: str) -> list[DoseEvent]:
        doses = self.list_doses(patient_id)
        removed = [d for d in doses if d.medication_id == medication_id]
        if removed:
            with self.doses_tbl.batch_writer() as batch:
                for dose in removed:
                    batch.delete_item(Key={"dose_id": dose.dose_id})
        return removed

    def list_interaction_alerts(self, patient_id: str) -> list[InteractionAlert]:
        items = self._query_records(patient_id, "INT#")
        return [_safe_construct(InteractionAlert, self._strip_key(i)) for i in items]

    def replace_interaction_alerts(self, patient_id: str, alerts: list[InteractionAlert]) -> None:
        existing = self._query_records(patient_id, "INT#")
        with self.records_tbl.batch_writer() as batch:
            for item in existing:
                batch.delete_item(Key={"patient_id": patient_id, "record_key": item["record_key"]})
            for alert in alerts:
                payload = alert.to_dict()
                payload["record_key"] = f"INT#{alert.alert_id}"
                batch.put_item(Item=_to_dynamo(payload))

    def list_doses(self, patient_id: str) -> list[DoseEvent]:
        from boto3.dynamodb.conditions import Key

        resp = self.doses_tbl.query(
            IndexName="PatientIndex",
            KeyConditionExpression=Key("patient_id").eq(patient_id),
        )
        items = [_from_dynamo(i) for i in resp.get("Items", [])]
        doses = [_safe_construct(DoseEvent, i) for i in items]
        doses.sort(key=lambda d: d.scheduled_time)
        return doses

    def get_dose(self, dose_id: str) -> DoseEvent | None:
        resp = self.doses_tbl.get_item(Key={"dose_id": dose_id})
        item = resp.get("Item")
        if not item:
            return None
        return _safe_construct(DoseEvent, _from_dynamo(item))

    def save_dose(self, dose: DoseEvent) -> None:
        dose.updated_at = utc_now_iso()
        self.doses_tbl.put_item(Item=_to_dynamo(dose.to_dict()))

    def list_caregiver_alerts(self, patient_id: str) -> list[CaregiverAlert]:
        items = self._query_records(patient_id, "ALERT#")
        alerts = [_safe_construct(CaregiverAlert, self._strip_key(i)) for i in items]
        alerts.sort(key=lambda a: a.created_at, reverse=True)
        return alerts

    def save_caregiver_alert(self, alert: CaregiverAlert) -> None:
        self._put_record(
            alert.patient_id,
            f"ALERT#{alert.created_at}#{alert.caregiver_alert_id}",
            alert.to_dict(),
        )

    def list_telemetry(self, patient_id: str) -> list[TelemetryEvent]:
        items = self._query_records(patient_id, "TEL#")
        events = [_safe_construct(TelemetryEvent, self._strip_key(i)) for i in items]
        events.sort(key=lambda t: t.created_at, reverse=True)
        return events[:40]

    def append_telemetry(self, event: TelemetryEvent) -> None:
        self._put_record(
            event.patient_id,
            f"TEL#{event.created_at}#{event.event_id}",
            event.to_dict(),
        )

    def list_verifications(self, patient_id: str) -> list[PillVerificationResult]:
        items = self._query_records(patient_id, "VER#")
        results = [_safe_construct(PillVerificationResult, self._strip_key(i)) for i in items]
        results.sort(key=lambda v: v.created_at, reverse=True)
        return results[:20]

    def save_verification(self, verification: PillVerificationResult) -> None:
        self._put_record(
            verification.patient_id,
            f"VER#{verification.created_at}#{verification.verification_id}",
            verification.to_dict(),
        )

    def reset_patient_data(self, patient_id: str) -> PatientProfile:
        profile = self.get_patient(patient_id)
        profile.patient_language = "es"
        self.save_patient(profile)
        for prefix in ("RX#", "MED#", "INT#", "ALERT#", "TEL#", "VER#"):
            items = self._query_records(patient_id, prefix)
            with self.records_tbl.batch_writer() as batch:
                for item in items:
                    batch.delete_item(Key={"patient_id": patient_id, "record_key": item["record_key"]})
        doses = self.list_doses(patient_id)
        with self.doses_tbl.batch_writer() as batch:
            for dose in doses:
                batch.delete_item(Key={"dose_id": dose.dose_id})
        return profile


def create_store(settings: Settings) -> DataStore:
    if settings.is_aws:
        return DynamoDBStore(settings)
    return LocalJsonStore(settings.local_data_dir)
