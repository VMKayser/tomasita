import type {
  BoxSampleId,
  DashboardData,
  PatientLanguage,
  PillVerificationResult,
  PrescriptionPreviewResponse,
  PrescriptionSampleId,
  PreviewMedicationDraft,
  RagAskResponse,
  TranslateDoseResponse,
  VoicePayload,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Error ${response.status}`);
  }
  return data as T;
}

export function fetchDashboard(): Promise<DashboardData> {
  return requestJson<DashboardData>('/api/dashboard');
}

export function previewPrescription(payload: {
  sample_id?: PrescriptionSampleId;
  image_base64?: string;
  filename?: string;
  manual_text?: string;
}): Promise<PrescriptionPreviewResponse> {
  return requestJson<PrescriptionPreviewResponse>('/api/prescriptions/preview', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function analyzePrescription(payload: {
  sample_id?: PrescriptionSampleId;
  image_base64?: string;
  filename?: string;
  manual_text?: string;
  confirmed_review?: boolean;
  medications_override?: PreviewMedicationDraft[];
}): Promise<{ dashboard: DashboardData; unrecognized_items?: string[]; held_medications?: string[] }> {
  return requestJson('/api/prescriptions/analyze', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function triggerAutonomousCall(
  doseId: string,
  waitSeconds?: number,
): Promise<{ voice: VoicePayload; dashboard: DashboardData }> {
  return requestJson(`/api/doses/${encodeURIComponent(doseId)}/trigger-call`, {
    method: 'POST',
    body: JSON.stringify(waitSeconds ? { wait_seconds: waitSeconds } : {}),
  });
}

export function confirmDose(
  doseId: string,
  method: 'voice' | 'camera' | 'button',
  options?: {
    transcript?: string;
    confirmed_by?: string;
    client_minutes?: number;
    allow_outside_window?: boolean;
  },
): Promise<{ reply_text: string; voice: VoicePayload; dashboard: DashboardData }> {
  return requestJson(`/api/doses/${encodeURIComponent(doseId)}/confirm`, {
    method: 'POST',
    body: JSON.stringify({ method, ...(options || {}) }),
  });
}

export function undoConfirmDose(doseId: string): Promise<{ dashboard: DashboardData }> {
  return requestJson(`/api/doses/${encodeURIComponent(doseId)}/undo-confirm`, {
    method: 'POST',
    body: '{}',
  });
}

export function requestPatientHelp(
  doseId: string,
  reason?: string,
): Promise<{ reply_text: string; voice: VoicePayload; dashboard: DashboardData }> {
  return requestJson(`/api/doses/${encodeURIComponent(doseId)}/help`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export function verifyPillImage(payload: {
  dose_id?: string;
  sample_id?: BoxSampleId;
  image_base64?: string;
  filename?: string;
  ocr_hint?: string;
}): Promise<{ verification: PillVerificationResult; voice: VoicePayload; dashboard: DashboardData }> {
  return requestJson('/api/pills/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function speakViaBackend(text: string, language?: PatientLanguage): Promise<{ voice: VoicePayload; text: string }> {
  return requestJson('/api/voice/speak', {
    method: 'POST',
    body: JSON.stringify(language ? { text, language } : { text }),
  });
}

export function parseVoiceConfirmation(payload: {
  dose_id?: string;
  transcript?: string;
  audio_base64?: string;
  media_format?: string;
  language?: PatientLanguage;
}): Promise<{
  voice_intent: {
    intent: 'CONFIRM' | 'HELP' | 'REPEAT' | 'UNKNOWN';
    reply_text: string;
    transcript: string;
    audio_received?: boolean;
  };
  voice: VoicePayload;
  dashboard: DashboardData;
}> {
  return requestJson('/api/voice/parse-confirmation', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createMedication(payload: {
  name: string;
  active_ingredient?: string;
  dosage: string;
  schedule_times?: string[];
  as_needed?: boolean;
  packaging_description?: string;
  doctor_name?: string;
  specialty?: string;
  instructions_easy?: string;
  take_with_food?: boolean;
}): Promise<{ dashboard: DashboardData }> {
  return requestJson('/api/medications', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function approveMedication(
  medicationId: string,
  payload?: {
    schedule_times?: string[];
    packaging_description?: string;
    doctor_name?: string;
    specialty?: string;
    as_needed?: boolean;
  },
): Promise<{ dashboard: DashboardData; scheduled_doses: number }> {
  return requestJson(`/api/medications/${encodeURIComponent(medicationId)}/approve`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
}

export function deleteMedication(medicationId: string): Promise<{ dashboard: DashboardData }> {
  return requestJson(`/api/medications/${encodeURIComponent(medicationId)}`, {
    method: 'DELETE',
    body: '{}',
  });
}

export function rescheduleDose(doseId: string, scheduledTime: string): Promise<{ dashboard: DashboardData }> {
  return requestJson(`/api/doses/${encodeURIComponent(doseId)}/reschedule`, {
    method: 'PUT',
    body: JSON.stringify({ scheduled_time: scheduledTime }),
  });
}

export function translateDose(
  doseId: string,
  targetLanguage: PatientLanguage,
): Promise<TranslateDoseResponse> {
  return requestJson('/api/translate/dose', {
    method: 'POST',
    body: JSON.stringify({ dose_id: doseId, target_language: targetLanguage }),
  });
}

export function updateCaregiverSettings(payload: {
  patient_name?: string;
  caregiver_name?: string;
  caregiver_email?: string;
  caregiver_phone?: string;
  demo_wait_seconds?: number;
  patient_language?: PatientLanguage;
}): Promise<{ dashboard: DashboardData }> {
  return requestJson('/api/caregiver/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function acknowledgeCaregiverAlerts(caregiverAlertId?: string): Promise<{ dashboard: DashboardData }> {
  return requestJson('/api/caregiver/alerts/ack', {
    method: 'POST',
    body: JSON.stringify(caregiverAlertId ? { caregiver_alert_id: caregiverAlertId } : {}),
  });
}

export function loadDemoScenario(): Promise<{ dashboard: DashboardData }> {
  return requestJson('/api/demo/load-scenario', { method: 'POST', body: '{}' });
}

export function resetDemo(): Promise<{ dashboard: DashboardData }> {
  return requestJson('/api/demo/reset', { method: 'POST', body: '{}' });
}

export function askClinicalRag(question: string): Promise<RagAskResponse> {
  return requestJson('/api/rag/ask', {
    method: 'POST',
    body: JSON.stringify({ question }),
  });
}
