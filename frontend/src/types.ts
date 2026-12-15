export type PatientLanguage = 'es' | 'en' | 'pt' | 'fr';

export interface PatientProfile {
  patient_id: string;
  patient_name: string;
  patient_age_label: string;
  caregiver_name: string;
  caregiver_email: string;
  caregiver_phone: string;
  demo_wait_seconds: number;
  patient_language?: PatientLanguage;
  updated_at: string;
}

export interface PrescriptionRecord {
  prescription_id: string;
  patient_id: string;
  specialty: string;
  doctor_name: string;
  clinic_name: string;
  issued_date: string;
  s3_key: string;
  image_url?: string | null;
  ocr_text: string;
  easy_read_summary: string;
  medication_ids: string[];
  unrecognized_segments?: string[];
  created_at: string;
}

export interface Medication {
  medication_id: string;
  patient_id: string;
  prescription_id: string;
  name: string;
  active_ingredient: string;
  dosage: string;
  frequency_label: string;
  schedule_times: string[];
  instructions_easy: string;
  take_with_food: boolean;
  packaging_description: string;
  doctor_name: string;
  specialty: string;
  box_color_hint: string;
  as_needed?: boolean;
  duration_days?: number | null;
  missing_fields?: string[];
  /** APPROVED: programado. PENDING_REVIEW: en pausa hasta que el cuidador lo apruebe. */
  review_status?: 'APPROVED' | 'PENDING_REVIEW';
  review_reasons?: string[];
  created_at: string;
}

export interface InteractionAlert {
  alert_id: string;
  patient_id: string;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  title: string;
  medication_a: string;
  medication_b: string;
  specialty_a: string;
  specialty_b: string;
  easy_explanation: string;
  recommended_action: string;
  disclaimer: string;
  created_at: string;
}

export type DoseStatus = 'SCHEDULED' | 'ON_HOLD' | 'AS_NEEDED' | 'RINGING' | 'CONFIRMED' | 'ESCALATED' | 'HELP_REQUESTED';

export interface DoseEvent {
  dose_id: string;
  patient_id: string;
  medication_id: string;
  medication_name: string;
  dosage: string;
  scheduled_time: string;
  packaging_description: string;
  instructions_easy: string;
  spoken_prompt: string;
  status: DoseStatus;
  confirmation_method?: string | null;
  confirmation_transcript?: string | null;
  confirmed_by?: string | null;
  as_needed?: boolean;
  wait_seconds: number;
  call_started_at?: string | null;
  confirmed_at?: string | null;
  escalated_at?: string | null;
  scheduler_name?: string | null;
  step_function_execution_arn?: string | null;
  updated_at: string;
}

export interface CaregiverAlert {
  caregiver_alert_id: string;
  patient_id: string;
  dose_id: string;
  alert_type: 'MISSED_DOSE' | 'HELP_REQUESTED' | 'INTERACTION_DETECTED';
  severity: 'CRITICAL' | 'HIGH';
  title: string;
  message: string;
  channel: string;
  sns_message_id?: string | null;
  acknowledged: boolean;
  created_at: string;
}

export interface PillVerificationResult {
  verification_id: string;
  patient_id: string;
  dose_id?: string | null;
  verdict: 'MATCH' | 'MISMATCH' | 'UNCLEAR_LOOSE_PILL' | 'DOSE_UNCONFIRMED';
  expected_medication: string;
  detected_medication: string;
  confidence: number;
  easy_read_message: string;
  safety_note: string;
  s3_key: string;
  image_url?: string | null;
  ocr_text: string;
  created_at: string;
}

export interface TelemetryEvent {
  event_id: string;
  patient_id: string;
  service: string;
  action: string;
  detail: string;
  mode: string;
  created_at: string;
}

export interface ClinicalFinding {
  finding_id: string;
  category:
    | 'OVERDOSE_NEGLIGENCE'
    | 'GERIATRIC_BEERS_RISK'
    | 'MISSING_GASTROPROTECTION'
    | 'DUPLICATE_THERAPY'
    | 'SPECIALTY_COHERENCE';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  medication_name: string;
  title: string;
  explanation: string;
  recommended_action: string;
  citation_id: string;
  source_citation: string;
}

export interface MedicationAuditItem {
  medication_id: string;
  medication_name: string;
  active_ingredient: string;
  specialty: string;
  therapeutic_class: string;
  purpose_easy_read: string;
  typical_dose_range_label: string;
  estimated_single_dose_mg: number | null;
  estimated_daily_dose_mg: number | null;
  recommended_max_elderly_mg: number | null;
  recommended_max_adult_mg: number | null;
  geriatric_beers_level: string;
  validation_status: 'VALIDATED' | 'CAUTION' | 'NEGLIGENCE_ALERT';
  validation_summary: string;
  food_and_safety_guidance: string;
  safer_alternative_note: string;
  citation_id: string;
  source_citation: string;
}

export interface RagCitation {
  doc_id: string;
  display_name: string;
  source_citation: string;
  therapeutic_class?: string;
  score?: number;
  excerpt?: string;
}

export interface ClinicalAudit {
  overall_status: 'SAFE' | 'REVIEW_RECOMMENDED' | 'NEGLIGENCE_RISK_DETECTED';
  overall_summary: string;
  safety_score: number;
  critical_count: number;
  high_count: number;
  medium_count: number;
  medication_audits: MedicationAuditItem[];
  findings: ClinicalFinding[];
  cited_sources: RagCitation[];
  rag_metadata: {
    corpus_source: string;
    corpus_label?: string;
    storage_mode?: string;
    documents_indexed: number;
    patient_age_evaluated: number;
    retrieval_engine: string;
    generation_engine: string;
    standards: string[];
  };
  disclaimer: string;
}

export interface PreviewMedicationDraft {
  name: string;
  active_ingredient: string;
  dosage: string;
  frequency_label: string;
  schedule_times: string[];
  instructions_easy: string;
  take_with_food: boolean;
  packaging_description: string;
  doctor_name?: string;
  specialty?: string;
  box_color_hint?: string;
  as_needed?: boolean;
  duration_days?: number | null;
  missing_fields?: string[];
}

export interface PrescriptionPreviewResponse {
  ocr_text: string;
  ocr_engine: string;
  extraction_engine: string;
  specialty: string;
  doctor_name: string;
  clinic_name: string;
  issued_date: string;
  easy_read_summary: string;
  medications: PreviewMedicationDraft[];
  unrecognized_segments: string[];
  projected_interactions: InteractionAlert[];
  projected_audit: ClinicalAudit;
}

export interface RagAskResponse {
  question: string;
  answer: string;
  sources: RagCitation[];
  rag_engine: string;
  corpus_source: string;
  disclaimer: string;
  voice: VoicePayload;
  dashboard: DashboardData;
}

export interface DashboardSummary {
  total_prescriptions: number;
  total_medications: number;
  total_interactions: number;
  total_safety_alerts?: number;
  pending_review_count?: number;
  rag_critical_alerts?: number;
  rag_safety_score?: number;
  total_doses: number;
  confirmed_doses: number;
  escalated_doses: number;
  unread_caregiver_alerts: number;
}

export interface DashboardData {
  mode: 'aws' | 'local';
  patient: PatientProfile;
  prescriptions: PrescriptionRecord[];
  medications: Medication[];
  interaction_alerts: InteractionAlert[];
  clinical_audit?: ClinicalAudit;
  doses: DoseEvent[];
  caregiver_alerts: CaregiverAlert[];
  verifications: PillVerificationResult[];
  telemetry: TelemetryEvent[];
  active_call_dose: DoseEvent | null;
  next_dose: DoseEvent | null;
  summary: DashboardSummary;
  disclaimer: string;
}

export interface VoicePayload {
  audio_base64: string | null;
  content_type: string | null;
  voice_id: string;
  engine: string;
  fallback: string | null;
}

export interface TranslateDoseResponse {
  dose_id: string;
  target_language: PatientLanguage;
  language_label: string;
  speech_lang: string;
  polly_voice: string;
  translated_instructions: string;
  translated_prompt: string;
  translated_packaging: string;
  voice: VoicePayload;
  dashboard: DashboardData;
}

export type AppModeView = 'caregiver' | 'patient';
export type PrescriptionSampleId = 'cardiologia' | 'endocrinologia' | 'traumatologia' | 'negligencia';
export type BoxSampleId =
  | 'caja-losartan'
  | 'caja-metformina'
  | 'caja-ibuprofeno'
  | 'caja-aspirina'
  | 'caja-diazepam'
  | 'pastilla-suelta';
