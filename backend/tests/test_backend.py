"""Comprehensive unit & workflow tests for Tomasita backend."""

from __future__ import annotations

import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from src.api_core import TomasitaApp  # noqa: E402
from src.config import Settings  # noqa: E402
from src.handlers import api_handler, workflow_handler  # noqa: E402


class TomasitaBackendTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        os.environ["APP_MODE"] = "local"
        os.environ["LOCAL_DATA_DIR"] = self.temp_dir.name
        # Reset Lambda singletons so handler tests stay isolated
        api_handler._APP = None
        workflow_handler._APP = None
        self.settings = Settings.from_env()
        self.app = TomasitaApp(settings=self.settings)

    def tearDown(self) -> None:
        api_handler._APP = None
        workflow_handler._APP = None
        os.environ.pop("LOCAL_DATA_DIR", None)
        os.environ.pop("APP_MODE", None)
        self.temp_dir.cleanup()

    def test_three_prescriptions_and_multi_doctor_interactions(self) -> None:
        # 1. Cardiology
        status1, res1 = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"}
        )
        self.assertEqual(status1, 200)
        self.assertEqual(len(res1["dashboard"]["medications"]), 2)
        self.assertEqual(len(res1["dashboard"]["interaction_alerts"]), 0)

        # 2. Endocrinology
        status2, res2 = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "endocrinologia"}
        )
        self.assertEqual(status2, 200)
        self.assertEqual(len(res2["dashboard"]["medications"]), 3)
        self.assertEqual(len(res2["dashboard"]["interaction_alerts"]), 0)

        # 3. Traumatology -> should trigger 2 alerts (Ibuprofeno+Losartan & Ibuprofeno+Aspirina)
        status3, res3 = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "traumatologia"}
        )
        self.assertEqual(status3, 200)
        meds = res3["dashboard"]["medications"]
        med_names = [m["name"] for m in meds]
        self.assertEqual(len(meds), 4)
        self.assertTrue(any("Losartán" in n for n in med_names))
        self.assertTrue(any("Acetilsalicílico" in n for n in med_names))
        self.assertTrue(any("Metformina" in n for n in med_names))
        self.assertTrue(any("Ibuprofeno" in n for n in med_names))

        alerts = res3["dashboard"]["interaction_alerts"]
        self.assertEqual(len(alerts), 2)
        titles_joined = " | ".join(a["title"] for a in alerts)
        self.assertIn("Losartán", titles_joined)
        self.assertIn("Acetilsalicílico", titles_joined)

    def test_autonomous_call_path_a_voice_confirmation_prevents_escalation(self) -> None:
        _, rx_res = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"}
        )
        dose_id = rx_res["dashboard"]["doses"][0]["dose_id"]

        status_call, call_res = self.app.handle_request(
            "POST", f"/api/doses/{dose_id}/trigger-call", {"wait_seconds": 2}
        )
        self.assertEqual(status_call, 200)
        self.assertEqual(call_res["call"]["dose"]["status"], "RINGING")

        status_voice, voice_res = self.app.handle_request(
            "POST",
            "/api/voice/parse-confirmation",
            {"dose_id": dose_id, "transcript": "sí, ya la tomé"},
        )
        self.assertEqual(status_voice, 200)
        self.assertEqual(voice_res["voice_intent"]["intent"], "CONFIRM")
        self.assertEqual(voice_res["dose"]["status"], "CONFIRMED")

        # Wait past the 2-second escalation window to confirm no escalation fired
        time.sleep(2.5)
        _, dash = self.app.handle_request("GET", "/api/dashboard")
        confirmed_dose = next(d for d in dash["doses"] if d["dose_id"] == dose_id)
        self.assertEqual(confirmed_dose["status"], "CONFIRMED")
        self.assertEqual(len(dash["caregiver_alerts"]), 0)

    def test_autonomous_call_path_b_timeout_escalates_to_caregiver(self) -> None:
        _, rx_res = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"}
        )
        dose_id = rx_res["dashboard"]["doses"][0]["dose_id"]

        status_call, call_res = self.app.handle_request(
            "POST", f"/api/doses/{dose_id}/trigger-call", {"wait_seconds": 1}
        )
        self.assertEqual(status_call, 200)
        self.assertEqual(call_res["call"]["dose"]["status"], "RINGING")

        # Do NOT confirm; wait past 1s for automatic escalation
        time.sleep(1.7)
        _, dash = self.app.handle_request("GET", "/api/dashboard")
        escalated_dose = next(d for d in dash["doses"] if d["dose_id"] == dose_id)
        self.assertEqual(escalated_dose["status"], "ESCALATED")
        self.assertEqual(len(dash["caregiver_alerts"]), 1)
        self.assertEqual(dash["caregiver_alerts"][0]["alert_type"], "MISSED_DOSE")

    def test_pill_visual_verifier_three_verdicts(self) -> None:
        _, rx_res = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"}
        )
        losartan_dose = next(
            d for d in rx_res["dashboard"]["doses"] if "Losartán" in d["medication_name"]
        )

        # 1. MATCH
        s_match, r_match = self.app.handle_request(
            "POST",
            "/api/pills/verify",
            {"dose_id": losartan_dose["dose_id"], "sample_id": "caja-losartan"},
        )
        self.assertEqual(s_match, 200)
        self.assertEqual(r_match["verification"]["verdict"], "MATCH")

        # 2. MISMATCH
        s_mis, r_mis = self.app.handle_request(
            "POST",
            "/api/pills/verify",
            {"dose_id": losartan_dose["dose_id"], "sample_id": "caja-ibuprofeno"},
        )
        self.assertEqual(s_mis, 200)
        self.assertEqual(r_mis["verification"]["verdict"], "MISMATCH")

        # 3. UNCLEAR_LOOSE_PILL
        s_loose, r_loose = self.app.handle_request(
            "POST",
            "/api/pills/verify",
            {"dose_id": losartan_dose["dose_id"], "sample_id": "pastilla-suelta"},
        )
        self.assertEqual(s_loose, 200)
        self.assertEqual(r_loose["verification"]["verdict"], "UNCLEAR_LOOSE_PILL")

    def test_lambda_api_gateway_and_step_functions_handlers(self) -> None:
        # API Gateway HTTP API v2 GET /api/health
        health_event = {
            "rawPath": "/api/health",
            "requestContext": {"http": {"method": "GET", "path": "/api/health"}},
        }
        health_resp = api_handler.lambda_handler(health_event, None)
        self.assertEqual(health_resp["statusCode"], 200)
        health_body = json.loads(health_resp["body"])
        self.assertEqual(health_body["status"], "ok")

        # API Gateway HTTP API v2 POST /api/prescriptions/analyze
        rx_event = {
            "rawPath": "/api/prescriptions/analyze",
            "requestContext": {"http": {"method": "POST", "path": "/api/prescriptions/analyze"}},
            "body": json.dumps({"sample_id": "cardiologia"}),
        }
        rx_resp = api_handler.lambda_handler(rx_event, None)
        self.assertEqual(rx_resp["statusCode"], 200)
        rx_body = json.loads(rx_resp["body"])
        dose_id = rx_body["dashboard"]["doses"][0]["dose_id"]

        # Step Functions Lambda workflow: TRIGGER_CALL -> CHECK_STATUS -> ESCALATE
        trig = workflow_handler.lambda_handler(
            {"action": "TRIGGER_CALL", "dose_id": dose_id, "waitSeconds": 25}, None
        )
        self.assertEqual(trig["status"], "RINGING")

        chk = workflow_handler.lambda_handler({"action": "CHECK_STATUS", "dose_id": dose_id}, None)
        self.assertEqual(chk["status"], "RINGING")
        self.assertFalse(chk["confirmed"])

        esc = workflow_handler.lambda_handler({"action": "ESCALATE", "dose_id": dose_id}, None)
        self.assertEqual(esc["status"], "ESCALATED")
        self.assertTrue(esc["escalated"])
        self.assertIn("caregiver_alert", esc)

    def test_manual_medication_crud_reschedule_and_interaction_recalc(self) -> None:
        # Load Cardiology first
        self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"})
        # Add Ibuprofeno manually via POST /api/medications
        status_add, res_add = self.app.handle_request(
            "POST",
            "/api/medications",
            {
                "name": "Ibuprofeno 400 mg",
                "dosage": "1 tableta",
                "schedule_times": ["10:00"],
                "packaging_description": "Caja naranja",
                "doctor_name": "Dr. Javier Morales",
                "specialty": "Traumatología",
            },
        )
        self.assertEqual(status_add, 200)
        self.assertEqual(len(res_add["dashboard"]["interaction_alerts"]), 2)
        ibu_med = next(m for m in res_add["dashboard"]["medications"] if "Ibuprofeno" in m["name"])
        ibu_dose = next(d for d in res_add["dashboard"]["doses"] if d["medication_id"] == ibu_med["medication_id"])

        # Reschedule Ibuprofeno dose to 11:30
        status_resch, res_resch = self.app.handle_request(
            "PUT",
            f"/api/doses/{ibu_dose['dose_id']}/reschedule",
            {"scheduled_time": "11:30"},
        )
        self.assertEqual(status_resch, 200)
        self.assertEqual(res_resch["dose"]["scheduled_time"], "11:30")
        self.assertIn("11:30", res_resch["dose"]["spoken_prompt"])

        # Suspend Ibuprofeno via DELETE through API Gateway Lambda handler -> alerts drop to 0
        del_event = {
            "rawPath": f"/api/medications/{ibu_med['medication_id']}",
            "requestContext": {
                "http": {"method": "DELETE", "path": f"/api/medications/{ibu_med['medication_id']}"}
            },
            "body": "{}",
        }
        del_resp = api_handler.lambda_handler(del_event, None)
        self.assertEqual(del_resp["statusCode"], 200)
        self.assertIn("DELETE", del_resp["headers"]["Access-Control-Allow-Methods"])
        del_body = json.loads(del_resp["body"])
        self.assertEqual(len(del_body["dashboard"]["interaction_alerts"]), 0)
        self.assertFalse(
            any(m["medication_id"] == ibu_med["medication_id"] for m in del_body["dashboard"]["medications"])
        )

    def test_translate_dose_and_audio_clip_handling(self) -> None:
        _, rx_res = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"}
        )
        dose_id = rx_res["dashboard"]["doses"][0]["dose_id"]

        # Translate dose to English -> Polly Joanna voice
        s_tr, r_tr = self.app.handle_request(
            "POST",
            "/api/translate/dose",
            {"dose_id": dose_id, "target_language": "en"},
        )
        self.assertEqual(s_tr, 200)
        self.assertEqual(r_tr["target_language"], "en")
        self.assertEqual(r_tr["polly_voice"], "Joanna")
        self.assertIn("Losartan", r_tr["translated_instructions"])

        # Send recorded audio bytes in local mode -> clean handling without fake confirmation
        import base64

        fake_audio = base64.b64encode(b"RIFFdemoWEBMaudio").decode("ascii")
        s_aud, r_aud = self.app.handle_request(
            "POST",
            "/api/voice/parse-confirmation",
            {
                "dose_id": dose_id,
                "audio_base64": f"data:audio/webm;base64,{fake_audio}",
                "media_format": "webm",
            },
        )
        self.assertEqual(s_aud, 200)
        self.assertTrue(r_aud["voice_intent"]["audio_received"])
        self.assertEqual(r_aud["voice_intent"]["intent"], "UNKNOWN")

    def test_clinical_rag_treatment_purpose_and_negligence_detection(self) -> None:
        # 1. Standard Cardiology treatment -> VALIDATED, 0 critical alerts, purpose in Easy Read
        status_card, res_card = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"}
        )
        self.assertEqual(status_card, 200)
        audit_card = res_card["dashboard"]["clinical_audit"]
        self.assertEqual(audit_card["critical_count"], 0)
        losartan_audit = next(
            a for a in audit_card["medication_audits"] if "Losartán" in a["medication_name"]
        )
        self.assertEqual(losartan_audit["validation_status"], "VALIDATED")
        self.assertIn("presión", losartan_audit["purpose_easy_read"].lower())

        # 2. Negligence / Overdose sample -> detects Ibuprofeno 3200 mg/día & Diazepam Beers risk
        status_neg, res_neg = self.app.handle_request(
            "POST", "/api/prescriptions/analyze", {"sample_id": "negligencia"}
        )
        self.assertEqual(status_neg, 200)
        audit_neg = res_neg["dashboard"]["clinical_audit"]
        self.assertEqual(audit_neg["overall_status"], "NEGLIGENCE_RISK_DETECTED")
        self.assertLess(audit_neg["safety_score"], 50)
        self.assertGreaterEqual(audit_neg["critical_count"], 2)

        categories = {f["category"] for f in audit_neg["findings"]}
        self.assertIn("OVERDOSE_NEGLIGENCE", categories)
        self.assertIn("GERIATRIC_BEERS_RISK", categories)
        self.assertIn("MISSING_GASTROPROTECTION", categories)
        joined_titles = " | ".join(f["title"] for f in audit_neg["findings"])
        self.assertIn("Ibuprofeno", joined_titles)
        self.assertIn("Diazepam", joined_titles)

        # GET /api/rag/audit exposes the same audit + disclaimer
        status_audit, rag_audit_res = self.app.handle_request("GET", "/api/rag/audit")
        self.assertEqual(status_audit, 200)
        self.assertEqual(rag_audit_res["clinical_audit"]["overall_status"], "NEGLIGENCE_RISK_DETECTED")
        self.assertIn("no reemplaza la valoración médica", rag_audit_res["disclaimer"].lower())

    def test_clinical_rag_ask_endpoint_with_citations(self) -> None:
        self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"})
        self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "negligencia"})

        # Ask about treatment purpose
        s1, r1 = self.app.handle_request(
            "POST",
            "/api/rag/ask",
            {"question": "¿Para qué sirve el Losartán y cada medicina del plan?"},
        )
        self.assertEqual(s1, 200)
        self.assertIn("Losartán", r1["answer"])
        self.assertGreaterEqual(len(r1["sources"]), 1)
        self.assertTrue(all("doc_id" in src for src in r1["sources"]))
        self.assertIn("no reemplaza la valoración médica", r1["disclaimer"].lower())

        # Ask about overdose / negligence
        s2, r2 = self.app.handle_request(
            "POST",
            "/api/rag/ask",
            {"question": "¿Hay alguna sobredosis o negligencia médica en estas recetas?"},
        )
        self.assertEqual(s2, 200)
        self.assertIn("3200 mg", r2["answer"])
        self.assertIn("KB-", r2["answer"])

    def test_demo_scenario_rich_history_and_stable_rag_ids(self) -> None:
        import base64

        status_load, res_load = self.app.handle_request("POST", "/api/demo/load-scenario", {})
        self.assertEqual(status_load, 200)
        dash = res_load["dashboard"]
        self.assertEqual(len(dash["prescriptions"]), 2)
        self.assertGreaterEqual(len(dash["verifications"]), 2)
        self.assertEqual(dash["summary"]["confirmed_doses"], 1)
        self.assertTrue(all(rx.get("image_url", "").startswith("/samples/") for rx in dash["prescriptions"]))
        self.assertTrue(all(v.get("image_url", "").startswith("/samples/") for v in dash["verifications"]))

        # Upload real PNG bytes via base64 for both prescription and pill box
        rx_b64 = base64.b64encode((BACKEND_DIR / "sample_assets" / "receta-riesgo-negligencia.png").read_bytes()).decode(
            "ascii"
        )
        s_up_rx, r_up_rx = self.app.handle_request(
            "POST",
            "/api/prescriptions/analyze",
            {"image_base64": f"data:image/png;base64,{rx_b64}", "filename": "receta-riesgo-negligencia.png"},
        )
        self.assertEqual(s_up_rx, 200)
        self.assertEqual(r_up_rx["dashboard"]["clinical_audit"]["overall_status"], "NEGLIGENCE_RISK_DETECTED")

        box_b64 = base64.b64encode((BACKEND_DIR / "sample_assets" / "caja-aspirina.png").read_bytes()).decode("ascii")
        s_up_box, r_up_box = self.app.handle_request(
            "POST",
            "/api/pills/verify",
            {"image_base64": f"data:image/png;base64,{box_b64}", "ocr_hint": "ACIDO ACETILSALICILICO 100 mg"},
        )
        self.assertEqual(s_up_box, 200)
        self.assertIn(r_up_box["verification"]["verdict"], ("MATCH", "MISMATCH"))

        # Two consecutive GET /api/dashboard polls must produce identical finding_ids (zero DOM flicker)
        _, dash1 = self.app.handle_request("GET", "/api/dashboard")
        _, dash2 = self.app.handle_request("GET", "/api/dashboard")
        ids1 = [f["finding_id"] for f in dash1["clinical_audit"]["findings"]]
        ids2 = [f["finding_id"] for f in dash2["clinical_audit"]["findings"]]
        self.assertGreaterEqual(len(ids1), 2)
        self.assertEqual(ids1, ids2)
        self.assertEqual(dash1["clinical_audit"], dash2["clinical_audit"])


    def test_critical_alerts_hold_medication_until_caregiver_approves(self) -> None:
        for sample in ("cardiologia", "endocrinologia"):
            self.assertEqual(self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": sample})[0], 200)
        status, res = self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "negligencia"})
        self.assertEqual(status, 200)
        self.assertIn("Diazepam 10 mg", res["held_medications"])

        held = [d for d in res["dashboard"]["doses"] if d["status"] == "ON_HOLD"]
        self.assertTrue(held)
        # Ni llamada ni confirmación mientras esté en pausa
        self.assertEqual(self.app.handle_request("POST", f"/api/doses/{held[0]['dose_id']}/trigger-call", {})[0], 400)
        self.assertEqual(self.app.handle_request("POST", f"/api/doses/{held[0]['dose_id']}/confirm", {})[0], 400)

        med_id = held[0]["medication_id"]
        status, approved = self.app.handle_request("POST", f"/api/medications/{med_id}/approve", {})
        self.assertEqual(status, 200)
        self.assertGreaterEqual(approved["scheduled_doses"], 1)
        statuses = {d["status"] for d in approved["dashboard"]["doses"] if d["medication_id"] == med_id}
        self.assertEqual(statuses, {"SCHEDULED"})

    def test_free_text_reports_unread_items_and_invents_nothing(self) -> None:
        status, res = self.app.handle_request(
            "POST",
            "/api/prescriptions/analyze",
            {"manual_text": "Rosuvastatina 10 mg en la noche. Omeprazol 20 mg en ayunas"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(res["unrecognized_items"], ["Rosuvastatina 10 mg"])
        self.assertEqual(res["prescription"]["doctor_name"], "Sin indicar")
        omeprazol = next(m for m in res["dashboard"]["medications"] if m["name"].startswith("Omeprazol"))
        self.assertEqual(omeprazol["review_status"], "PENDING_REVIEW")
        self.assertTrue(omeprazol["packaging_description"].startswith("Sin indicar"))

    def test_manual_medication_rejects_impossible_hours(self) -> None:
        for bad in ("25:00", "8 de la mañana"):
            status, res = self.app.handle_request(
                "POST", "/api/medications", {"name": "Prueba", "dosage": "1 tableta", "schedule_times": bad}
            )
            self.assertEqual(status, 400, bad)
        status, res = self.app.handle_request(
            "POST", "/api/medications", {"name": "Prueba", "dosage": "1 tableta", "schedule_times": "8:00"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(res["medication"]["schedule_times"], ["08:00"])
        self.assertEqual(res["medication"]["frequency_label"], "1 vez al día")

    def test_camera_rejects_box_with_another_dose(self) -> None:
        self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "negligencia"})
        dashboard = self.app.get_dashboard()
        ibu800 = next(d for d in dashboard["doses"] if d["medication_name"].startswith("Ibuprofeno 800"))
        status, res = self.app.handle_request(
            "POST", "/api/pills/verify", {"dose_id": ibu800["dose_id"], "sample_id": "caja-ibuprofeno"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(res["verification"]["verdict"], "MISMATCH")
        self.assertIn("400 mg", res["verification"]["easy_read_message"])

    def test_preview_and_enalapril_omeprazol_duplication_with_duration(self) -> None:
        self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"})
        text = "Enalapril 10 mg cada 12 horas por 30 días. Omeprazol 20 mg en ayunas"
        st_prev, prev = self.app.handle_request("POST", "/api/prescriptions/preview", {"manual_text": text})
        self.assertEqual(st_prev, 200)
        self.assertEqual(prev["unrecognized_segments"], [])
        self.assertEqual(prev["doctor_name"], "Sin indicar")
        self.assertEqual(len(prev["medications"]), 2)
        enalapril_prev = next(m for m in prev["medications"] if m["name"].startswith("Enalapril"))
        self.assertEqual(enalapril_prev["duration_days"], 30)
        self.assertTrue(
            any("Enalapril" in f.get("medication_name", "") or "Duplicidad" in f.get("title", "")
                for f in prev["projected_audit"]["findings"])
        )

        st_an, an = self.app.handle_request("POST", "/api/prescriptions/analyze", {"manual_text": text})
        self.assertEqual(st_an, 200)
        self.assertEqual(an["unrecognized_items"], [])
        self.assertIn("Enalapril 10 mg", an["held_medications"])
        self.assertEqual(
            an["dashboard"]["summary"]["total_safety_alerts"],
            an["clinical_audit"]["total_safety_alerts"],
        )

    def test_as_needed_medication_has_no_automatic_call(self) -> None:
        st, created = self.app.handle_request(
            "POST",
            "/api/medications",
            {
                "name": "Paracetamol 500 mg",
                "dosage": "1 tableta",
                "as_needed": True,
                "packaging_description": "Caja blanca",
            },
        )
        self.assertEqual(st, 200)
        self.assertEqual(created["medication"]["frequency_label"], "Solo si hay dolor (a demanda)")
        dose = next(d for d in created["dashboard"]["doses"] if d["medication_id"] == created["medication"]["medication_id"])
        self.assertEqual(dose["status"], "AS_NEEDED")

        st_call, _ = self.app.handle_request("POST", f"/api/doses/{dose['dose_id']}/trigger-call", {})
        self.assertEqual(st_call, 400)

    def test_confirm_dose_window_and_undo_confirm(self) -> None:
        self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"})
        dash = self.app.get_dashboard()
        losartan = next(d for d in dash["doses"] if d["medication_name"].startswith("Losartán"))

        # Too early (01:00 AM for an 08:00 AM dose)
        st_early, _ = self.app.handle_request(
            "POST", f"/api/doses/{losartan['dose_id']}/confirm", {"client_minutes": 60}
        )
        self.assertEqual(st_early, 400)

        # Within window (07:50 AM -> 470 min)
        st_ok, ok = self.app.handle_request(
            "POST",
            f"/api/doses/{losartan['dose_id']}/confirm",
            {"client_minutes": 470, "confirmed_by": "María (Hija)"},
        )
        self.assertEqual(st_ok, 200)
        self.assertEqual(ok["dose"]["status"], "CONFIRMED")
        self.assertEqual(ok["dose"]["confirmed_by"], "María (Hija)")

        st_undo, undone = self.app.handle_request("POST", f"/api/doses/{losartan['dose_id']}/undo-confirm", {})
        self.assertEqual(st_undo, 200)
        self.assertEqual(undone["dose"]["status"], "SCHEDULED")
        self.assertIsNone(undone["dose"]["confirmed_by"])

    def test_missed_dose_question_returns_concise_guide(self) -> None:
        self.app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"})
        st, res = self.app.handle_request(
            "POST",
            "/api/rag/ask",
            {"question": "Mi mamá se olvidó la pastilla de la presión en la mañana, ¿se la doy ahora?"},
        )
        self.assertEqual(st, 200)
        self.assertTrue(any(src.get("doc_id") == "KB-GUIDE-003" for src in res["sources"]))
        self.assertLessEqual(len(res["answer"]), 480)
        self.assertEqual(len([line for line in res["answer"].splitlines() if line.strip()]), 2)
        self.assertNotIn("[CRITICAL]", res["answer"])
        self.assertNotIn("[HIGH]", res["answer"])

    def test_privacy_no_account_id_or_literal_question_exposed(self) -> None:
        from dataclasses import replace

        custom_settings = replace(self.settings, s3_media_bucket="cuidavoz-data-563859286291")
        app = TomasitaApp(settings=custom_settings)
        app.handle_request("POST", "/api/prescriptions/analyze", {"sample_id": "cardiologia"})
        secret_q = "¿Mi mamá puede tomar pastilla secreta hoy?"
        app.handle_request("POST", "/api/rag/ask", {"question": secret_q})
        dash = app.get_dashboard()
        serialized = json.dumps(dash, ensure_ascii=False)
        self.assertNotIn("563859286291", serialized)
        self.assertNotIn("s3://", serialized)
        self.assertNotIn(secret_q, json.dumps(dash["telemetry"], ensure_ascii=False))

if __name__ == "__main__":
    unittest.main()
