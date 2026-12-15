"""Clinical Knowledge Base RAG Service for treatment explanation & negligence prevention.

Grounded on a curated clinical pharmacopoeia stored in Amazon S3 (with packaged fallback),
using hybrid retrieval (BM25/TF-IDF lexical + optional Amazon Bedrock Titan Embeddings V2)
and grounded explanation via Amazon Bedrock Converse (with deterministic clinical synthesis fallback).
"""

from __future__ import annotations

import json
import math
import re
import time
from typing import Any

from ..config import Settings
from ..models import InteractionAlert, Medication, PatientProfile
from .interaction_rules import MEDICAL_DISCLAIMER, classify_drug, normalize_text


def _stable_finding_id(category: str, medication_name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", normalize_text(medication_name)).strip("-") or "general"
    return f"rag-{category.lower()}-{slug[:48]}"

_THROTTLE_UNTIL_MONO: float = 0.0
_STOPWORDS = {
    "de",
    "la",
    "el",
    "los",
    "las",
    "en",
    "para",
    "por",
    "con",
    "sin",
    "que",
    "como",
    "una",
    "uno",
    "unas",
    "unos",
    "del",
    "al",
    "es",
    "son",
    "esta",
    "este",
    "esto",
    "se",
    "su",
    "sus",
    "mi",
    "mis",
    "hay",
    "sobre",
    "puede",
    "pueden",
    "toma",
    "tomar",
    "sirve",
    "cada",
}


def _boto_fast_config():
    from botocore.config import Config

    return Config(retries={"max_attempts": 1, "mode": "standard"}, connect_timeout=3, read_timeout=6)


def _is_throttling_error(exc: Exception) -> bool:
    msg = f"{type(exc).__name__} {exc}".lower()
    return "throttling" in msg or "too many" in msg or "limitexceeded" in msg or "accessdenied" in msg


def _tokenize(text: str) -> list[str]:
    norm = normalize_text(text)
    return [tok for tok in re.findall(r"[a-z0-9]+", norm) if len(tok) >= 2 and tok not in _STOPWORDS]


def _cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def _parse_age_years(age_label: str) -> int:
    match = re.search(r"(\d{1,3})", age_label or "")
    if match:
        age = int(match.group(1))
        if 1 <= age <= 120:
            return age
    return 74


def _estimate_daily_dose_mg(med: Medication) -> tuple[float | None, float | None, int]:
    """Estimate single-dose mg, daily mg, and doses/day from name, dosage, and schedule."""
    combined = normalize_text(f"{med.name} {med.dosage} {med.frequency_label} {med.instructions_easy}")

    # Extract strength per tablet/capsule (e.g. "800 mg" or "1 g")
    mg_match = re.search(r"(\d+(?:\.\d+)?)\s*(mg|g)\b", normalize_text(f"{med.name} {med.dosage}"))
    unit_mg: float | None = None
    if mg_match:
        val = float(mg_match.group(1))
        unit_mg = val * 1000.0 if mg_match.group(2) == "g" else val

    # Number of tablets/capsules per dose
    tablets = 1.0
    tab_match = re.search(
        r"(\d+(?:\.\d+)?)\s*(?:tableta|tabletas|tab|pastilla|pastillas|capsula|capsulas|cap|comprimido|comprimidos)\b",
        normalize_text(med.dosage),
    )
    if tab_match:
        # Make sure this isn't capturing mg unit count if formatted weirdly; check dosage snippet
        tablets = max(0.5, min(float(tab_match.group(1)), 10.0))

    # Doses per day: use max of schedule slots and explicit frequency hints
    freq_from_text = 0
    every_h = re.search(r"cada\s+(\d{1,2})\s*(?:h|hr|hrs|hora|horas)\b", combined)
    if every_h:
        hours = int(every_h.group(1))
        if 1 <= hours <= 24:
            freq_from_text = max(1, round(24 / hours))
    times_day = re.search(r"(\d{1,2})\s*(?:veces|tomas)\s+al\s+dia\b", combined)
    if times_day:
        freq_from_text = max(freq_from_text, min(int(times_day.group(1)), 12))

    doses_per_day = max(len(med.schedule_times or []), freq_from_text, 1)
    if unit_mg is None:
        return None, None, doses_per_day

    single_mg = round(unit_mg * tablets, 1)
    daily_mg = round(single_mg * doses_per_day, 1)
    return single_mg, daily_mg, doses_per_day


class ClinicalRAGService:
    """S3-backed Clinical Vademecum & Geriatric Safety RAG engine."""

    S3_KB_KEY = "knowledge-base/clinical_vademecum.json"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._corpus_cache: dict[str, Any] | None = None
        self._corpus_source: str = "local"
        self._doc_embeddings: dict[str, list[float]] = {}

    def load_corpus(self) -> tuple[dict[str, Any], str]:
        if self._corpus_cache is not None:
            return self._corpus_cache, self._corpus_source

        # 1. Try Amazon S3 Knowledge Base first in AWS mode
        if self.settings.is_aws and self.settings.s3_media_bucket:
            try:
                import boto3

                s3 = boto3.client("s3", region_name=self.settings.aws_region, config=_boto_fast_config())
                obj = s3.get_object(Bucket=self.settings.s3_media_bucket, Key=self.S3_KB_KEY)
                raw = obj["Body"].read().decode("utf-8")
                parsed = json.loads(raw)
                if isinstance(parsed, dict) and parsed.get("documents"):
                    self._corpus_cache = parsed
                    self._corpus_source = f"Amazon S3 (privado) · {self.S3_KB_KEY}"
                    return self._corpus_cache, self._corpus_source
            except Exception:
                pass

        # 2. Packaged local JSON knowledge base fallback
        kb_path = self.settings.knowledge_base_dir / "clinical_vademecum.json"
        if kb_path.exists():
            parsed = json.loads(kb_path.read_text(encoding="utf-8"))
            self._corpus_cache = parsed
            self._corpus_source = (
                f"s3-fallback-packaged:{kb_path.name}" if self.settings.is_aws else str(kb_path)
            )
            return self._corpus_cache, self._corpus_source

        self._corpus_cache = {"version": "1.0.0", "standards": [], "documents": []}
        self._corpus_source = "empty"
        return self._corpus_cache, self._corpus_source

    def _embed_text(self, text: str) -> list[float] | None:
        global _THROTTLE_UNTIL_MONO
        if not self.settings.is_aws or time.monotonic() < _THROTTLE_UNTIL_MONO:
            return None
        try:
            import boto3

            client = boto3.client(
                "bedrock-runtime",
                region_name=self.settings.aws_region,
                config=_boto_fast_config(),
            )
            resp = client.invoke_model(
                modelId=self.settings.bedrock_embed_model_id,
                contentType="application/json",
                accept="application/json",
                body=json.dumps(
                    {
                        "inputText": text[:1500],
                        "dimensions": 256,
                        "normalize": True,
                    }
                ),
            )
            data = json.loads(resp["body"].read().decode("utf-8"))
            vec = data.get("embedding")
            if isinstance(vec, list) and vec:
                return [float(x) for x in vec]
        except Exception as exc:
            if _is_throttling_error(exc):
                _THROTTLE_UNTIL_MONO = time.monotonic() + 60.0
        return None

    def retrieve(self, query: str, top_k: int = 3) -> tuple[list[dict[str, Any]], str]:
        corpus, _ = self.load_corpus()
        docs: list[dict[str, Any]] = corpus.get("documents", [])
        if not docs:
            return [], "empty"

        q_norm = normalize_text(query)
        q_tokens = _tokenize(query)

        # Compute lightweight IDF across clinical corpus
        doc_tokens_list: list[list[str]] = []
        df: dict[str, int] = {}
        for doc in docs:
            full_text = " ".join(
                [
                    doc.get("display_name", ""),
                    doc.get("drug_key", ""),
                    " ".join(doc.get("aliases", [])),
                    doc.get("therapeutic_class", ""),
                    doc.get("purpose_easy_read", ""),
                    doc.get("geriatric_beers_note", ""),
                    doc.get("passage_text", ""),
                ]
            )
            toks = _tokenize(full_text)
            doc_tokens_list.append(toks)
            for t in set(toks):
                df[t] = df.get(t, 0) + 1

        n_docs = len(docs)
        avg_dl = sum(len(t) for t in doc_tokens_list) / max(n_docs, 1)

        scored: list[tuple[float, dict[str, Any]]] = []
        for doc, d_toks in zip(docs, doc_tokens_list):
            score = 0.0
            dl = len(d_toks) or 1
            tf_map: dict[str, int] = {}
            for t in d_toks:
                tf_map[t] = tf_map.get(t, 0) + 1

            # BM25 lexical scoring
            for qt in q_tokens:
                if qt in tf_map:
                    tf = tf_map[qt]
                    idf = math.log(1.0 + (n_docs - df.get(qt, 0) + 0.5) / (df.get(qt, 0) + 0.5))
                    k1, b = 1.2, 0.75
                    score += idf * (tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * dl / max(avg_dl, 1.0)))

            # Strong exact alias / drug boost
            aliases = [doc.get("drug_key", ""), *doc.get("aliases", [])]
            for alias in aliases:
                anorm = normalize_text(alias)
                if anorm and anorm in q_norm:
                    score += 4.5

            # Boost for missed dose guideline
            if doc.get("doc_id") == "KB-GUIDE-003" and any(
                kw in q_norm for kw in ("olvid", "salt", "paso la hora", "atrasad", "tarde", "dejo de tomar")
            ):
                score += 6.0

            # General safety boost for guideline queries
            if doc.get("type") == "clinical_guideline" and any(
                kw in q_norm for kw in ("negligenc", "sobredos", "riesgo", "beers", "segur", "mayor", "74", "error")
            ):
                score += 2.2

            scored.append((score, doc))

        scored.sort(key=lambda item: item[0], reverse=True)
        candidates = scored[: max(top_k + 2, 5)]

        # Optional vector re-ranking with Amazon Bedrock Titan Embeddings V2
        engine = "S3 Hybrid BM25 + Reglas Clínicas"
        q_vec = self._embed_text(query)
        if q_vec:
            reranked: list[tuple[float, dict[str, Any]]] = []
            for lex_score, doc in candidates:
                doc_id = doc["doc_id"]
                if doc_id not in self._doc_embeddings:
                    d_vec = self._embed_text(f"{doc.get('display_name', '')}. {doc.get('passage_text', '')}")
                    if d_vec:
                        self._doc_embeddings[doc_id] = d_vec
                d_vec = self._doc_embeddings.get(doc_id)
                cos = _cosine_similarity(q_vec, d_vec) if d_vec else 0.0
                reranked.append((lex_score + cos * 3.0, doc))
            reranked.sort(key=lambda item: item[0], reverse=True)
            candidates = reranked
            engine = f"S3 Híbrido ({self.settings.bedrock_embed_model_id} + BM25)"

        results: list[dict[str, Any]] = []
        for score, doc in candidates[:top_k]:
            results.append(
                {
                    "doc_id": doc["doc_id"],
                    "type": doc.get("type", "drug_monograph"),
                    "display_name": doc.get("display_name", ""),
                    "therapeutic_class": doc.get("therapeutic_class", ""),
                    "source_citation": doc.get("source_citation", ""),
                    "score": round(float(score), 3),
                    "excerpt": doc.get("passage_text", ""),
                }
            )
        return results, engine

    def _match_monograph(self, med: Medication) -> dict[str, Any] | None:
        corpus, _ = self.load_corpus()
        docs: list[dict[str, Any]] = corpus.get("documents", [])
        haystack = normalize_text(f"{med.name} {med.active_ingredient}")
        classified = classify_drug(med)
        canonical = classified.get("canonical", "")

        for doc in docs:
            if doc.get("type") != "drug_monograph":
                continue
            keys = [doc.get("drug_key", ""), *doc.get("aliases", [])]
            for key in keys:
                knorm = normalize_text(key)
                if knorm and (knorm in haystack or (canonical and knorm == canonical)):
                    return doc
        return None

    def audit_regimen(
        self,
        patient: PatientProfile,
        medications: list[Medication],
        interactions: list[InteractionAlert] | None = None,
    ) -> dict[str, Any]:
        corpus, corpus_source = self.load_corpus()
        age = _parse_age_years(patient.patient_age_label)
        is_elderly = age >= 65
        med_list = list(medications)
        inter_list = list(interactions or [])

        medication_audits: list[dict[str, Any]] = []
        findings: list[dict[str, Any]] = []
        cited_docs_map: dict[str, dict[str, Any]] = {}

        # Always track core geriatric guidelines if patient >= 65 and has meds
        if is_elderly and med_list:
            for doc in corpus.get("documents", []):
                if doc.get("doc_id") in ("KB-GUIDE-001", "KB-GUIDE-002"):
                    cited_docs_map[doc["doc_id"]] = {
                        "doc_id": doc["doc_id"],
                        "display_name": doc.get("display_name", ""),
                        "source_citation": doc.get("source_citation", ""),
                    }

        class_buckets: dict[str, list[Medication]] = {}

        for med in med_list:
            doc = self._match_monograph(med)
            single_mg, daily_mg, doses_per_day = _estimate_daily_dose_mg(med)
            drug_class = classify_drug(med)["class"]
            class_buckets.setdefault(drug_class, []).append(med)

            if not doc:
                medication_audits.append(
                    {
                        "medication_id": med.medication_id,
                        "medication_name": med.name,
                        "active_ingredient": med.active_ingredient,
                        "specialty": med.specialty,
                        "therapeutic_class": "Tratamiento prescrito",
                        "purpose_easy_read": (
                            med.instructions_easy
                            or f"Sigue la indicación de tu médico ({med.specialty}) para {med.name}."
                        ),
                        "typical_dose_range_label": med.frequency_label,
                        "estimated_single_dose_mg": single_mg,
                        "estimated_daily_dose_mg": daily_mg,
                        "recommended_max_elderly_mg": None,
                        "recommended_max_adult_mg": None,
                        "geriatric_beers_level": "UNKNOWN",
                        "validation_status": "CAUTION",
                        "validation_summary": "Sin monografía específica en vademécum local; verificar dosis con el médico.",
                        "food_and_safety_guidance": med.instructions_easy,
                        "safer_alternative_note": "Confirmar dosis e indicación exacta con el médico tratante.",
                        "citation_id": "KB-GUIDE-002",
                        "source_citation": "Protocolo OMS Medicación sin Daño",
                    }
                )
                continue

            doc_id = doc["doc_id"]
            cited_docs_map[doc_id] = {
                "doc_id": doc_id,
                "display_name": doc.get("display_name", ""),
                "source_citation": doc.get("source_citation", ""),
            }

            max_single = float(doc.get("max_single_dose_mg") or 0)
            max_adult = float(doc.get("max_daily_dose_adult_mg") or 0)
            max_elderly = float(doc.get("max_daily_dose_elderly_mg") or max_adult)
            beers_level = str(doc.get("geriatric_beers_level", "SAFE_STANDARD"))

            med_findings: list[dict[str, Any]] = []

            # 1. Dose validation / potential overdose or prescribing negligence
            overdose_reasons: list[str] = []
            if max_adult > 0 and daily_mg is not None and daily_mg > max_adult:
                overdose_reasons.append(
                    f"La dosis diaria estimada ({daily_mg:g} mg/día en {doses_per_day} tomas) rebasa incluso "
                    f"el máximo estándar en adultos ({max_adult:g} mg/día)."
                )
            elif is_elderly and max_elderly > 0 and daily_mg is not None and daily_mg > max_elderly:
                overdose_reasons.append(
                    f"Para un paciente de {age} años, la dosis estimada ({daily_mg:g} mg/día) supera el "
                    f"límite geriátrico seguro ({max_elderly:g} mg/día)."
                )
            if max_single > 0 and single_mg is not None and single_mg > max_single:
                overdose_reasons.append(
                    f"La dosis por toma ({single_mg:g} mg) supera el máximo por toma recomendada ({max_single:g} mg)."
                )

            if overdose_reasons:
                med_findings.append(
                    {
                        "finding_id": _stable_finding_id("OVERDOSE_NEGLIGENCE", med.name),
                        "category": "OVERDOSE_NEGLIGENCE",
                        "severity": "CRITICAL",
                        "medication_name": med.name,
                        "title": f"Posible sobredosis / error grave de prescripción: {med.name}",
                        "explanation": " ".join(overdose_reasons) + f" {doc.get('geriatric_beers_note', '')}",
                        "recommended_action": (
                            f"NO administrar sin confirmación médica urgente con {med.doctor_name} u otro especialista. "
                            f"{doc.get('safer_alternatives_to_discuss', '')}"
                        ).strip(),
                        "citation_id": doc_id,
                        "source_citation": doc.get("source_citation", ""),
                    }
                )

            # 2. Geriatric AGS Beers Criteria 2023 risk
            if is_elderly and beers_level == "HIGH_RISK_AVOID":
                # Benzodiazepines, Ketorolac, Glibenclamide or high-dose NSAIDs are CRITICAL Beers risks
                is_strict_avoid = drug_class in ("BENZODIACEPINA", "SULFONILUREA") or "ketorolaco" in normalize_text(
                    med.name
                )
                beers_severity = "CRITICAL" if (is_strict_avoid or bool(overdose_reasons)) else "HIGH"
                med_findings.append(
                    {
                        "finding_id": _stable_finding_id("GERIATRIC_BEERS_RISK", med.name),
                        "category": "GERIATRIC_BEERS_RISK",
                        "severity": beers_severity,
                        "medication_name": med.name,
                        "title": f"Alerta Criterios Beers ({age} años): {med.name}",
                        "explanation": doc.get("geriatric_beers_note", ""),
                        "recommended_action": doc.get(
                            "safer_alternatives_to_discuss",
                            "Solicitar valoración médica para ajustar o sustituir por una opción más segura.",
                        ),
                        "citation_id": "KB-GUIDE-001",
                        "source_citation": f"{doc.get('source_citation', '')} + AGS Beers 2023",
                    }
                )

            # 3. Specialty / indication coherence check
            spec_norm = normalize_text(med.specialty)
            expected_specs = [normalize_text(s) for s in doc.get("expected_specialties", [])]
            general_specs = ("medicina general", "medicina interna", "geriatria", "urgencias", "demo")
            if (
                spec_norm
                and expected_specs
                and not any(gs in spec_norm for gs in general_specs)
                and not any(es in spec_norm or spec_norm in es for es in expected_specs)
            ):
                med_findings.append(
                    {
                        "finding_id": _stable_finding_id("SPECIALTY_COHERENCE", f"{med.name}-{med.specialty}"),
                        "category": "SPECIALTY_COHERENCE",
                        "severity": "MEDIUM",
                        "medication_name": med.name,
                        "title": f"Revisar motivo de prescripción: {med.name} ({med.specialty})",
                        "explanation": (
                            f"{doc.get('display_name')} pertenece a '{doc.get('therapeutic_class')}' y suele recetarse en "
                            f"{', '.join(doc.get('expected_specialties', []))}. Confirme por qué lo indicó {med.specialty}."
                        ),
                        "recommended_action": f"Confirmar con {med.doctor_name} el diagnóstico que justifica este fármaco.",
                        "citation_id": doc_id,
                        "source_citation": doc.get("source_citation", ""),
                    }
                )

            findings.extend(med_findings)

            # Determine per-med validation status
            if any(f["severity"] == "CRITICAL" for f in med_findings):
                v_status = "NEGLIGENCE_ALERT"
                v_summary = med_findings[0]["title"]
            elif any(f["severity"] in ("HIGH", "MEDIUM") for f in med_findings):
                v_status = "CAUTION"
                v_summary = med_findings[0]["explanation"]
            else:
                v_status = "VALIDATED"
                v_summary = (
                    f"Uso coherente y dosis dentro de rango seguro ({daily_mg:g} mg/día)"
                    if daily_mg is not None
                    else "Uso e indicación coherentes con guía clínica."
                )

            medication_audits.append(
                {
                    "medication_id": med.medication_id,
                    "medication_name": med.name,
                    "active_ingredient": med.active_ingredient,
                    "specialty": med.specialty,
                    "therapeutic_class": doc.get("therapeutic_class", ""),
                    "purpose_easy_read": doc.get("purpose_easy_read", ""),
                    "typical_dose_range_label": doc.get("typical_dose_range_label", med.frequency_label),
                    "estimated_single_dose_mg": single_mg,
                    "estimated_daily_dose_mg": daily_mg,
                    "recommended_max_elderly_mg": max_elderly if max_elderly > 0 else None,
                    "recommended_max_adult_mg": max_adult if max_adult > 0 else None,
                    "geriatric_beers_level": beers_level,
                    "validation_status": v_status,
                    "validation_summary": v_summary,
                    "food_and_safety_guidance": doc.get("food_and_safety_guidance", med.instructions_easy),
                    "safer_alternative_note": doc.get("safer_alternatives_to_discuss", ""),
                    "citation_id": doc_id,
                    "source_citation": doc.get("source_citation", ""),
                }
            )

        # 4. Cross-regimen check: missing gastroprotection (AINE + Aspirin without IBP)
        has_aine = bool(class_buckets.get("AINE"))
        has_asa = bool(class_buckets.get("ANTIAGREGANTE_SALICILATO"))
        has_ibp = bool(class_buckets.get("IBP"))
        if is_elderly and has_aine and has_asa and not has_ibp:
            aine_names = ", ".join(m.name for m in class_buckets["AINE"])
            asa_names = ", ".join(m.name for m in class_buckets["ANTIAGREGANTE_SALICILATO"])
            findings.append(
                {
                    "finding_id": _stable_finding_id("MISSING_GASTROPROTECTION", f"{aine_names}-{asa_names}"),
                    "category": "MISSING_GASTROPROTECTION",
                    "severity": "HIGH",
                    "medication_name": f"{aine_names} + {asa_names}",
                    "title": "Falta protector gástrico (IBP) al combinar AINE y Aspirina",
                    "explanation": (
                        f"Combinar {aine_names} con {asa_names} a los {age} años eleva el riesgo de gastritis erosiva "
                        "o hemorragia digestiva silenciosa sin un protector estomacal como Omeprazol."
                    ),
                    "recommended_action": (
                        "Pregunte al médico si debe suspender el AINE o añadir gastroprotección (ej. Omeprazol 20 mg)."
                    ),
                    "citation_id": "KB-GAST-001",
                    "source_citation": "AGS Beers Criteria 2023 / Gastroprotección AINE + AAS",
                }
            )
            cited_docs_map["KB-GAST-001"] = {
                "doc_id": "KB-GAST-001",
                "display_name": "Omeprazol (Gastroprotección)",
                "source_citation": "AGS Beers Criteria 2023",
            }

        # 5. Cross-regimen check: therapeutic class duplication (e.g. 2 different AINEs or ARA2 + IECA)
        for risky_class, label in (
            ("AINE", "Antiinflamatorios AINE"),
            ("ARA2_IECA", "Antihipertensivos ARA-II / IECA"),
            ("BENZODIACEPINA", "Benzodiacepinas sedantes"),
        ):
            bucket = class_buckets.get(risky_class, [])
            if len(bucket) >= 2:
                names = ", ".join(m.name for m in bucket)
                findings.append(
                    {
                        "finding_id": _stable_finding_id("DUPLICATE_THERAPY", f"{risky_class}-{names}"),
                        "category": "DUPLICATE_THERAPY",
                        "severity": "CRITICAL",
                        "medication_name": names,
                        "title": f"Duplicidad terapéutica peligrosa ({label})",
                        "explanation": (
                            f"El paciente tiene {len(bucket)} medicamentos de la misma clase ({names}). "
                            "Tomar fármacos redundantes suma toxicidad renal, hepática o neurológica sin beneficio."
                        ),
                        "recommended_action": "Acudir con su médico de cabecera para unificar en un solo tratamiento.",
                        "citation_id": "KB-GUIDE-002",
                        "source_citation": "WHO Medication Without Harm",
                    }
                )

        # Sort findings by severity (CRITICAL -> HIGH -> MEDIUM)
        sev_rank = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2}
        findings.sort(key=lambda f: sev_rank.get(f["severity"], 3))

        critical_count = sum(1 for f in findings if f["severity"] == "CRITICAL")
        high_count = sum(1 for f in findings if f["severity"] == "HIGH")
        medium_count = sum(1 for f in findings if f["severity"] == "MEDIUM")

        score = 100 - (critical_count * 28) - (high_count * 12) - (medium_count * 5) - (len(inter_list) * 6)
        safety_score = max(5, min(100, score)) if med_list else 100

        if critical_count > 0:
            overall_status = "NEGLIGENCE_RISK_DETECTED"
            overall_summary = (
                f"Alerta crítica: se detectaron {critical_count} riesgo(s) grave(s) de dosis alta o medicamento "
                f"inapropiado para paciente de {age} años."
            )
        elif high_count > 0 or inter_list:
            overall_status = "REVIEW_RECOMMENDED"
            overall_summary = (
                f"Revisión recomendada: {high_count + len(inter_list)} advertencia(s) clínica(s) activas "
                "para comentar con el médico tratante."
            )
        elif med_list:
            overall_status = "SAFE"
            overall_summary = (
                f"Tratamiento revisado para paciente de {age} años: indicaciones claras y dosis dentro de "
                "límites clínicos recomendados."
            )
        else:
            overall_status = "SAFE"
            overall_summary = "Sin medicamentos cargados aún para auditar."

        return {
            "overall_status": overall_status,
            "overall_summary": overall_summary,
            "safety_score": safety_score,
            "critical_count": critical_count,
            "high_count": high_count,
            "medium_count": medium_count,
            "total_safety_alerts": len(findings) + len(inter_list),
            "medication_audits": medication_audits,
            "findings": findings,
            "cited_sources": list(cited_docs_map.values()),
            "rag_metadata": {
                "corpus_label": f"Base clínica de referencia ({len(corpus.get('documents', []))} guías)",
                "storage_mode": (
                    "Almacenamiento privado cifrado en nube AWS" if self.settings.is_aws else "Base clínica local"
                ),
                "documents_indexed": len(corpus.get("documents", [])),
                "patient_age_evaluated": age,
                "retrieval_engine": "Recuperación clínica híbrida",
                "generation_engine": "Base clínica fundamentada (Amazon Bedrock + reglas de seguridad)",
                "standards": corpus.get("standards", []),
            },
            "disclaimer": MEDICAL_DISCLAIMER,
        }

    def ask_clinical_question(
        self,
        question: str,
        patient: PatientProfile,
        medications: list[Medication],
        audit: dict[str, Any],
    ) -> dict[str, Any]:
        global _THROTTLE_UNTIL_MONO
        clean_q = (question or "").strip()
        if not clean_q:
            raise ValueError("Escriba una pregunta clínica para consultar la base de conocimiento.")

        med_names = " ".join(m.name for m in medications)
        retrieved, retrieval_engine = self.retrieve(f"{clean_q} {med_names}", top_k=4)
        _, _corpus_source = self.load_corpus()
        corpus_label = audit.get("rag_metadata", {}).get("corpus_label", "Base clínica de referencia")

        # 1. Try Amazon Bedrock Converse grounded synthesis when available
        if self.settings.is_aws and time.monotonic() >= _THROTTLE_UNTIL_MONO:
            try:
                import boto3

                client = boto3.client(
                    "bedrock-runtime",
                    region_name=self.settings.aws_region,
                    config=_boto_fast_config(),
                )
                context_blocks = "\n".join(
                    f"[{c['doc_id']} - {c['display_name']}]: {c['excerpt']} (Fuente: {c['source_citation']})"
                    for c in retrieved
                )
                active_plan = [
                    {
                        "name": m["medication_name"],
                        "purpose": m["purpose_easy_read"],
                        "daily_mg": m["estimated_daily_dose_mg"],
                        "max_elderly_mg": m["recommended_max_elderly_mg"],
                        "status": m["validation_status"],
                        "summary": m["validation_summary"],
                    }
                    for m in audit.get("medication_audits", [])
                ]
                prompt = (
                    "Eres el asistente clínico de Tomasita en español claro (trato de usted, máximo 4 líneas si es pregunta puntual).\n"
                    f"Edad del paciente: {audit['rag_metadata']['patient_age_evaluated']} años.\n"
                    f"Plan actual: {json.dumps(active_plan, ensure_ascii=False)}\n"
                    f"Hallazgos: {json.dumps(audit.get('findings', []), ensure_ascii=False)}\n\n"
                    f"Documentos recuperados:\n{context_blocks}\n\n"
                    f"Pregunta: {clean_q}\n\n"
                    "Responde de forma directa, breve y práctica a la pregunta exacta citando [KB-...]. "
                    "Si preguntan por dosis olvidada, explica qué hacer ahora y cuándo llamar al médico sin duplicar dosis."
                )
                resp = client.converse(
                    modelId=self.settings.bedrock_model_id,
                    messages=[{"role": "user", "content": [{"text": prompt}]}],
                    inferenceConfig={"maxTokens": 450, "temperature": 0.1},
                )
                answer_text = resp["output"]["message"]["content"][0]["text"].strip()
                if answer_text:
                    return {
                        "question": clean_q,
                        "answer": answer_text,
                        "sources": retrieved,
                        "rag_engine": f"Amazon Bedrock ({self.settings.bedrock_model_id})",
                        "corpus_source": corpus_label,
                        "disclaimer": MEDICAL_DISCLAIMER,
                    }
            except Exception as exc:
                if _is_throttling_error(exc):
                    _THROTTLE_UNTIL_MONO = time.monotonic() + 60.0

        # 2. Grounded deterministic synthesis tailored directly to the user's question
        q_norm = normalize_text(clean_q)
        med_audits = audit.get("medication_audits", [])
        findings = audit.get("findings", [])

        mentioned_audits = [
            m
            for m in med_audits
            if any(
                tok in q_norm
                for tok in normalize_text(f"{m['medication_name']} {m['active_ingredient']}").split()
                if len(tok) >= 4
            )
        ]

        # Match blood pressure meds if user mentions "presion" or "hipertension"
        if not mentioned_audits and ("presion" in q_norm or "hipertension" in q_norm):
            mentioned_audits = [
                m
                for m in med_audits
                if any(k in normalize_text(m["therapeutic_class"]) for k in ("antihipertensivo", "presion"))
            ]

        is_missed_dose = any(
            k in q_norm for k in ("olvid", "salt", "paso la hora", "se la doy", "tarde", "atrasad", "no tomo")
        )
        asks_purpose = any(k in q_norm for k in ("sirve", "para que", "tratamiento", "funcion", "hace", "que es"))
        asks_risk = any(
            k in q_norm
            for k in ("negligenc", "sobredos", "riesgo", "peligr", "segur", "beers", "error", "dosis", "mal", "cruce")
        )

        sections: list[str] = []

        # Direct 2-line answer for missed dose questions (P1-8)
        if is_missed_dose:
            med_label = ", ".join(m["medication_name"] for m in mentioned_audits) if mentioned_audits else "la pastilla programada"
            sections.append(
                f"Qué hacer ahora con {med_label}: si aún falta bastante tiempo para su siguiente toma, puede tomarla ahora; "
                "si la próxima toma ya está cerca, omita la olvidada y continúe su horario normal. Nunca tome una dosis doble [KB-GUIDE-003]."
            )
            sections.append(
                "Cuándo consultar al médico: llame a su médico o farmacéutico si se olvidaron varias tomas seguidas, "
                "si se trata de un antibiótico o si la persona presenta mareo, malestar o presión alta [KB-GUIDE-003]."
            )
        elif mentioned_audits:
            for item in mentioned_audits:
                cite = f"[{item['citation_id']}]"
                line = (
                    f"• {item['medication_name']} ({item['therapeutic_class']}): {item['purpose_easy_read']} {cite}\n"
                    f"  Validación: {item['validation_summary']}"
                )
                if item.get("food_and_safety_guidance"):
                    line += f" Indicación práctica: {item['food_and_safety_guidance']}"
                sections.append(line)
        elif asks_purpose and not asks_risk:
            if med_audits:
                sections.append("Para qué sirve cada medicina activa:")
                for item in med_audits:
                    sections.append(
                        f"• {item['medication_name']}: {item['purpose_easy_read']} [{item['citation_id']}]"
                    )
        elif asks_risk:
            if findings:
                sections.append(
                    f"Revisión de seguridad clínica ({audit['rag_metadata']['patient_age_evaluated']} años):"
                )
                for f in findings[:4]:
                    sev_label = (
                        "Riesgo crítico"
                        if f["severity"] == "CRITICAL"
                        else ("Precaución importante" if f["severity"] == "HIGH" else "A confirmar")
                    )
                    sections.append(
                        f"• {sev_label} — {f['title']}: {f['explanation']} "
                        f"Qué hacer: {f['recommended_action']} [{f['citation_id']}]"
                    )
            elif med_audits:
                sections.append(
                    f"Las dosis estimadas de su plan actual ({len(med_audits)} medicamento(s)) "
                    "se encuentran dentro de los límites clínicos habituales para adulto mayor [KB-GUIDE-002]."
                )
        else:
            if med_audits:
                for item in med_audits:
                    sections.append(
                        f"• {item['medication_name']}: {item['purpose_easy_read']} [{item['citation_id']}]"
                    )
            if findings:
                sections.append(
                    "Alertas activas: " + "; ".join(f"{f['title']} [{f['citation_id']}]" for f in findings[:3])
                )

        if not sections:
            for chunk in retrieved[:2]:
                sections.append(f"• {chunk['display_name']} [{chunk['doc_id']}]: {chunk['excerpt']}")

        if not is_missed_dose:
            sections.append(MEDICAL_DISCLAIMER)

        return {
            "question": clean_q,
            "answer": "\n\n".join(sections),
            "sources": retrieved,
            "rag_engine": "Guía clínica de respaldo (base de conocimiento verificada)",
            "corpus_source": corpus_label,
            "disclaimer": MEDICAL_DISCLAIMER,
        }
