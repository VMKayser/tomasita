"""Deterministic pharmacological interaction & duplication safety rules.

Complements Amazon Bedrock so multi-doctor medication conflict detection is always
consistent, explainable in Easy Read Spanish, and accompanied by a medical disclaimer.
"""

from __future__ import annotations

import unicodedata
from typing import Iterable

from ..models import InteractionAlert, Medication, new_id

MEDICAL_DISCLAIMER = (
    "Aviso informativo: esta alerta no reemplaza la valoración médica. "
    "Consulte con su médico o farmacéutico antes de suspender o cambiar un tratamiento."
)


def normalize_text(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value or "")
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower().strip()


def classify_drug(med: Medication) -> dict[str, str]:
    text = normalize_text(f"{med.name} {med.active_ingredient}")
    if "losartan" in text or "valsartan" in text or "telmisartan" in text or "enalapril" in text:
        return {"canonical": "losartan" if "losartan" in text else text.split()[0], "class": "ARA2_IECA"}
    if "acetilsalicilico" in text or "aspirina" in text:
        return {"canonical": "acido acetilsalicilico", "class": "ANTIAGREGANTE_SALICILATO"}
    if "ibuprofeno" in text or "naproxeno" in text or "diclofenaco" in text or "ketorolaco" in text:
        return {"canonical": "ibuprofeno" if "ibuprofeno" in text else text.split()[0], "class": "AINE"}
    if "metformina" in text:
        return {"canonical": "metformina", "class": "BIGUANIDA"}
    if "omeprazol" in text or "pantoprazol" in text or "esomeprazol" in text:
        return {"canonical": "omeprazol" if "omeprazol" in text else text.split()[0], "class": "IBP"}
    if "diazepam" in text or "clonazepam" in text or "alprazolam" in text:
        canonical = next(k for k in ("diazepam", "clonazepam", "alprazolam") if k in text)
        return {"canonical": canonical, "class": "BENZODIACEPINA"}
    if "glibenclamida" in text or "gliburida" in text:
        return {"canonical": "glibenclamida", "class": "SULFONILUREA"}
    if "paracetamol" in text or "acetaminofen" in text:
        return {"canonical": "paracetamol", "class": "ANALGESICO_NO_AINE"}
    return {"canonical": normalize_text(med.active_ingredient or med.name), "class": "OTRO"}


def detect_interactions(patient_id: str, medications: Iterable[Medication]) -> list[InteractionAlert]:
    meds = list(medications)
    alerts: list[InteractionAlert] = []
    seen_pairs: set[tuple[str, str, str]] = set()

    for i in range(len(meds)):
        for j in range(i + 1, len(meds)):
            med_a = meds[i]
            med_b = meds[j]
            info_a = classify_drug(med_a)
            info_b = classify_drug(med_b)

            pair_classes = {info_a["class"], info_b["class"]}
            names_sorted = tuple(sorted([normalize_text(med_a.name), normalize_text(med_b.name)]))

            # 1. Exact active ingredient or ARA-II/IECA therapeutic duplication across doctors
            if info_a["canonical"] and info_a["canonical"] == info_b["canonical"]:
                key = ("DUPLICATE", names_sorted[0], names_sorted[1])
                if key not in seen_pairs:
                    seen_pairs.add(key)
                    doc_a_label = med_a.doctor_name or "Receta 1"
                    doc_b_label = med_b.doctor_name or "Receta 2"
                    alerts.append(
                        InteractionAlert(
                            alert_id=new_id("int"),
                            patient_id=patient_id,
                            severity="HIGH",
                            title=f"Posible medicamento duplicado: {med_a.active_ingredient}",
                            medication_a=med_a.name,
                            medication_b=med_b.name,
                            specialty_a=med_a.specialty or "Sin especialidad",
                            specialty_b=med_b.specialty or "Sin especialidad",
                            easy_explanation=(
                                f"{doc_a_label} y {doc_b_label} indicaron el mismo principio activo "
                                f"({med_a.active_ingredient}). Tomar ambos puede duplicar la dosis."
                            ),
                            recommended_action=(
                                "Pregunte a su médico de cabecera cuál de las dos recetas debe continuar."
                            ),
                            disclaimer=MEDICAL_DISCLAIMER,
                        )
                    )
                continue

            # 1b. Two different blood pressure drugs from ARA-II / IECA (e.g. Losartan + Enalapril)
            if info_a["class"] == "ARA2_IECA" and info_b["class"] == "ARA2_IECA":
                key = ("ARA2_IECA_DUP", names_sorted[0], names_sorted[1])
                if key not in seen_pairs:
                    seen_pairs.add(key)
                    alerts.append(
                        InteractionAlert(
                            alert_id=new_id("int"),
                            patient_id=patient_id,
                            severity="HIGH",
                            title=f"Duplicidad para la presión arterial: {med_a.name} y {med_b.name}",
                            medication_a=med_a.name,
                            medication_b=med_b.name,
                            specialty_a=med_a.specialty or "Sin especialidad",
                            specialty_b=med_b.specialty or "Sin especialidad",
                            easy_explanation=(
                                f"{med_a.name} y {med_b.name} actúan sobre el mismo sistema de presión arterial. "
                                "Combinarlos en adultos mayores aumenta el riesgo de mareos por presión muy baja y daño en los riñones."
                            ),
                            recommended_action=(
                                "No los combine hasta confirmar con su médico cuál debe quedarse activo."
                            ),
                            disclaimer=MEDICAL_DISCLAIMER,
                        )
                    )
                continue

            # 2. AINE (e.g., Ibuprofeno) + ARA-II / IECA (e.g., Losartán)
            if pair_classes == {"AINE", "ARA2_IECA"}:
                aine_med = med_a if info_a["class"] == "AINE" else med_b
                bp_med = med_b if aine_med is med_a else med_a
                key = ("AINE_ARA2", normalize_text(aine_med.name), normalize_text(bp_med.name))
                if key not in seen_pairs:
                    seen_pairs.add(key)
                    alerts.append(
                        InteractionAlert(
                            alert_id=new_id("int"),
                            patient_id=patient_id,
                            severity="HIGH",
                            title=f"Precaución: {aine_med.name} puede reducir efecto de {bp_med.name}",
                            medication_a=bp_med.name,
                            medication_b=aine_med.name,
                            specialty_a=bp_med.specialty,
                            specialty_b=aine_med.specialty,
                            easy_explanation=(
                                f"El {aine_med.name} (de {aine_med.specialty}) puede subir la presión arterial "
                                f"y reducir el efecto de {bp_med.name} (de {bp_med.specialty}), además de exigir "
                                "mayor cuidado en riñones en adultos mayores."
                            ),
                            recommended_action=(
                                f"Consulte con {bp_med.doctor_name} o {aine_med.doctor_name} antes de combinarlos "
                                "y vigile la presión arterial."
                            ),
                            disclaimer=MEDICAL_DISCLAIMER,
                        )
                    )

            # 3. AINE (e.g., Ibuprofeno) + Ácido Acetilsalicílico
            if pair_classes == {"AINE", "ANTIAGREGANTE_SALICILATO"}:
                aine_med = med_a if info_a["class"] == "AINE" else med_b
                asa_med = med_b if aine_med is med_a else med_a
                key = ("AINE_ASA", normalize_text(aine_med.name), normalize_text(asa_med.name))
                if key not in seen_pairs:
                    seen_pairs.add(key)
                    alerts.append(
                        InteractionAlert(
                            alert_id=new_id("int"),
                            patient_id=patient_id,
                            severity="HIGH",
                            title=f"No mezclar sin control: {aine_med.name} y {asa_med.name}",
                            medication_a=asa_med.name,
                            medication_b=aine_med.name,
                            specialty_a=asa_med.specialty,
                            specialty_b=aine_med.specialty,
                            easy_explanation=(
                                f"Tomar {aine_med.name} junto con {asa_med.name} aumenta el riesgo de irritación "
                                "o sangrado estomacal y el ibuprofeno puede bloquear el efecto protector de la aspirina."
                            ),
                            recommended_action=(
                                "Pida al médico confirmar si debe espaciar horarios o usar otra alternativa para el dolor."
                            ),
                            disclaimer=MEDICAL_DISCLAIMER,
                        )
                    )

    return alerts
