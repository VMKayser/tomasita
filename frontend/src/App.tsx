import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw, X } from 'lucide-react';
import {
  acknowledgeCaregiverAlerts,
  analyzePrescription,
  approveMedication,
  askClinicalRag,
  confirmDose,
  createMedication,
  deleteMedication,
  fetchDashboard,
  loadDemoScenario,
  parseVoiceConfirmation,
  previewPrescription,
  requestPatientHelp,
  rescheduleDose,
  resetDemo,
  speakViaBackend,
  translateDose,
  triggerAutonomousCall,
  undoConfirmDose,
  updateCaregiverSettings,
  verifyPillImage,
} from './api';
import { AccessibilityBar } from './components/AccessibilityBar';
import { CaregiverView } from './components/CaregiverView';
import { IncomingCallDialog } from './components/IncomingCallDialog';
import { PatientView } from './components/PatientView';
import { PillVerifierDialog } from './components/PillVerifierDialog';
import type {
  AppModeView,
  BoxSampleId,
  DashboardData,
  DoseEvent,
  PatientLanguage,
  PrescriptionSampleId,
  PreviewMedicationDraft,
  RagAskResponse,
  VoicePayload,
} from './types';
import { formatHumanTime, getClientMinutes } from './utils/formatters';
import { playVoiceResponse } from './utils/speech';

interface ToastState {
  message: string;
  tone: 'ok' | 'warn' | 'danger';
  undoDoseId?: string;
}

const SPEECH_LANG_MAP: Record<PatientLanguage, string> = {
  es: 'es-MX',
  en: 'en-US',
  pt: 'pt-BR',
  fr: 'fr-FR',
};

export function App(): React.ReactElement {
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [viewMode, setViewMode] = useState<AppModeView>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'patient'
      ? 'patient'
      : 'caregiver',
  );
  const [highContrast, setHighContrast] = useState(false);
  const [largeText, setLargeText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // Aviso que no desaparece solo: lo que no se pudo leer de una receta y lo que quedó en pausa.
  const [reviewNotice, setReviewNotice] = useState<{ unread: string[]; held: string[] } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [toastPaused, setToastPaused] = useState(false);
  const toastElRef = useRef<HTMLDivElement | null>(null);
  const [politeAnnouncement, setPoliteAnnouncement] = useState('');
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState('');

  const [incomingCallVoice, setIncomingCallVoice] = useState<VoicePayload | null>(null);
  const [callDialogDismissedFor, setCallDialogDismissedFor] = useState<string | null>(null);
  const [verifierOpen, setVerifierOpen] = useState(false);
  const [verifierDose, setVerifierDose] = useState<DoseEvent | null>(null);

  const busyRef = useRef(false);
  const mutationVersionRef = useRef(0);
  const lastDashboardSigRef = useRef('');

  const applyDashboard = useCallback((nextData: DashboardData, isMutation = false) => {
    if (isMutation) {
      mutationVersionRef.current += 1;
    }
    const sig = JSON.stringify(nextData);
    if (sig === lastDashboardSigRef.current) {
      return;
    }
    lastDashboardSigRef.current = sig;
    setDashboard(nextData);
  }, []);

  const setMutationBusy = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastState['tone'] = 'ok', undoDoseId?: string) => {
      setToast({ message, tone, undoDoseId });
    },
    [],
  );

  useEffect(() => {
    if (!toast || toastPaused) return undefined;
    const ms = toast.undoDoseId ? 9000 : 4800;
    const id = window.setTimeout(() => setToast(null), ms);
    return () => window.clearTimeout(id);
  }, [toast, toastPaused]);

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    const startVersion = mutationVersionRef.current;
    try {
      const data = await fetchDashboard();
      if (busyRef.current || mutationVersionRef.current !== startVersion) {
        return;
      }
      applyDashboard(data, false);
      setErrorMsg('');
    } catch (err) {
      if (!busyRef.current) {
        setErrorMsg(
          err instanceof Error
            ? `${err.message} — Verifica que el backend esté activo (python3 backend/local_server.py).`
            : 'No se pudo conectar con la API.',
        );
      }
    }
  }, [applyDashboard]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hasActiveCall = Boolean(dashboard?.active_call_dose);
  useEffect(() => {
    const isCaptureMode =
      typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('capture') === '1';
    if (isCaptureMode) return undefined;
    const intervalMs = hasActiveCall ? 2000 : 6000;
    const id = window.setInterval(() => {
      void refresh();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [refresh, hasActiveCall]);

  useEffect(() => {
    document.title =
      viewMode === 'patient'
        ? 'Modo Paciente | Tomasita'
        : 'Panel del cuidador | Tomasita';
  }, [viewMode]);

  useEffect(() => {
    document.body.classList.toggle('theme-high-contrast', highContrast);
  }, [highContrast]);

  const activeCallDose =
    dashboard?.active_call_dose &&
    `${dashboard.active_call_dose.dose_id}:${dashboard.active_call_dose.call_started_at || ''}` !==
      callDialogDismissedFor
      ? dashboard.active_call_dose
      : null;

  const modalDialogOpen = Boolean(activeCallDose || verifierOpen);

  useEffect(() => {
    const el = toastElRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el) return;
    if (toast && !modalDialogOpen) {
      try {
        if (!el.matches(':popover-open')) {
          el.showPopover?.();
        }
      } catch {
        // Fallback when Popover API is unavailable
      }
    } else {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover?.();
        }
      } catch {
        // Ignore
      }
    }
  }, [toast, modalDialogOpen]);

  const handlePreviewPrescription = async (payload: {
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
  }) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      return await previewPrescription(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo leer la receta.');
      throw err;
    } finally {
      setMutationBusy(false);
    }
  };

  const handleAnalyzePrescription = async (payload: {
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
    confirmed_review?: boolean;
    medications_override?: PreviewMedicationDraft[];
  }) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await analyzePrescription(payload);
      applyDashboard(res.dashboard, true);
      const unread = res.unrecognized_items || [];
      const held = res.held_medications || [];
      setReviewNotice(unread.length || held.length ? { unread, held } : null);
      const totalAlerts =
        res.dashboard.summary.total_safety_alerts ??
        ((res.dashboard.clinical_audit?.findings.length || 0) + res.dashboard.interaction_alerts.length);
      const ragCritical = res.dashboard.clinical_audit?.critical_count || 0;
      if (ragCritical > 0) {
        const msg = `Riesgo crítico detectado (${ragCritical} alerta${ragCritical === 1 ? '' : 's'}). Los medicamentos riesgosos quedaron en pausa.`;
        setAssertiveAnnouncement(msg);
        showToast(msg, 'danger');
      } else if (totalAlerts > 0) {
        const msg = `Receta guardada con ${totalAlerts} alerta(s) de seguridad para revisar.`;
        setAssertiveAnnouncement(msg);
        showToast(msg, 'warn');
      } else if (held.length > 0) {
        const msg = 'Receta guardada. Complete los datos pendientes antes de programar horarios.';
        setPoliteAnnouncement(msg);
        showToast(msg, 'warn');
      } else {
        const msg = 'Receta analizada, verificada y agregada al plan diario.';
        setPoliteAnnouncement(msg);
        showToast(msg, 'ok');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo procesar la receta.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleCreateMedication = async (payload: {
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
  }) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await createMedication(payload);
      applyDashboard(res.dashboard, true);
      const added = res.dashboard.medications.find((m) => m.name === payload.name);
      if (added?.review_status === 'PENDING_REVIEW') {
        const msg = `${payload.name} quedó en pausa: revise las alertas y apruébelo para programar sus tomas.`;
        setAssertiveAnnouncement(msg);
        showToast(msg, 'warn');
      } else {
        const msg = `Medicamento ${payload.name} agregado al plan.`;
        setPoliteAnnouncement(msg);
        showToast(msg, 'ok');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error agregando medicamento.';
      setErrorMsg(msg);
      throw err;
    } finally {
      setMutationBusy(false);
    }
  };

  const handleApproveMedication = async (
    medicationId: string,
    details?: {
      schedule_times?: string[];
      packaging_description?: string;
      doctor_name?: string;
      specialty?: string;
      as_needed?: boolean;
    },
  ) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await approveMedication(medicationId, details);
      applyDashboard(res.dashboard, true);
      const med = res.dashboard.medications.find((m) => m.medication_id === medicationId);
      const msg = `${med?.name || 'Medicamento'} aprobado: ${res.scheduled_doses} toma(s) activadas.`;
      setPoliteAnnouncement(msg);
      showToast(msg, 'ok');
      setReviewNotice((prev) =>
        prev ? { ...prev, held: prev.held.filter((name) => name !== med?.name) } : prev,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo aprobar el medicamento.');
      throw err;
    } finally {
      setMutationBusy(false);
    }
  };

  const handleDeleteMedication = async (medicationId: string) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await deleteMedication(medicationId);
      applyDashboard(res.dashboard, true);
      const msg = 'Medicamento suspendido y alertas recalculadas.';
      setPoliteAnnouncement(msg);
      showToast(msg, 'ok');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error suspendiendo medicamento.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleRescheduleDose = async (doseId: string, scheduledTime: string) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await rescheduleDose(doseId, scheduledTime);
      applyDashboard(res.dashboard, true);
      const msg = `Horario actualizado a las ${formatHumanTime(scheduledTime)}.`;
      setPoliteAnnouncement(msg);
      showToast(msg, 'ok');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error reprogramando horario.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleTranslateDose = async (doseId: string, language: PatientLanguage) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await translateDose(doseId, language);
      applyDashboard(res.dashboard, true);
      void playVoiceResponse(res.voice, res.translated_prompt, res.speech_lang);
      showToast(`Indicaciones en ${res.language_label}.`, 'ok');
      return res;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error traduciendo indicaciones.');
      throw err;
    } finally {
      setMutationBusy(false);
    }
  };

  const handleTriggerCall = async (doseId: string, waitSeconds?: number, switchToPatient = false) => {
    setMutationBusy(true);
    setErrorMsg('');
    setCallDialogDismissedFor(null);
    try {
      const res = await triggerAutonomousCall(doseId, waitSeconds);
      setIncomingCallVoice(res.voice);
      applyDashboard(res.dashboard, true);
      if (switchToPatient) {
        setViewMode('patient');
      } else {
        showToast('Llamada de recordatorio iniciada para la toma seleccionada.', 'ok');
      }
      setAssertiveAnnouncement('Llamada de recordatorio de Tomasita iniciada.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo iniciar la llamada.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleConfirmDose = async (
    doseId: string,
    method: 'voice' | 'camera' | 'button' = 'button',
    actor: 'patient' | 'caregiver' = 'patient',
  ) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const confirmedBy =
        actor === 'caregiver'
          ? (dashboard?.patient.caregiver_name || 'Cuidador').split('(')[0].trim()
          : (dashboard?.patient.patient_name || 'Paciente').split('(')[0].trim();
      const res = await confirmDose(doseId, method, {
        confirmed_by: confirmedBy,
        client_minutes: getClientMinutes(),
      });
      applyDashboard(res.dashboard, true);
      setPoliteAnnouncement(res.reply_text);
      showToast(res.reply_text, 'ok', doseId);
      void playVoiceResponse(res.voice, res.reply_text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo confirmar la toma.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleUndoConfirmDose = async (doseId: string) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await undoConfirmDose(doseId);
      applyDashboard(res.dashboard, true);
      const msg = 'Confirmación deshecha. La toma volvió a su estado pendiente.';
      setPoliteAnnouncement(msg);
      showToast(msg, 'ok');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo deshacer la confirmación.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleVoiceTranscript = async (doseId: string, transcript: string) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await parseVoiceConfirmation({
        dose_id: doseId,
        transcript,
        language: dashboard?.patient.patient_language || 'es',
      });
      applyDashboard(res.dashboard, true);
      if (res.voice_intent.reply_text) {
        void playVoiceResponse(res.voice, res.voice_intent.reply_text);
        setPoliteAnnouncement(res.voice_intent.reply_text);
        showToast(res.voice_intent.reply_text);
      }
      return res.voice_intent;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error procesando voz.';
      setErrorMsg(msg);
      return { intent: 'UNKNOWN', reply_text: msg };
    } finally {
      setMutationBusy(false);
    }
  };

  const handleVoiceAudio = async (doseId: string, audioBase64: string, mediaFormat: string) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await parseVoiceConfirmation({
        dose_id: doseId,
        audio_base64: audioBase64,
        media_format: mediaFormat,
        language: dashboard?.patient.patient_language || 'es',
      });
      applyDashboard(res.dashboard, true);
      if (res.voice_intent.reply_text) {
        void playVoiceResponse(res.voice, res.voice_intent.reply_text);
        setPoliteAnnouncement(res.voice_intent.reply_text);
        showToast(res.voice_intent.reply_text);
      }
      return res.voice_intent;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo procesar la nota de voz.';
      setErrorMsg(msg);
      return { intent: 'UNKNOWN', reply_text: msg, transcript: '' };
    } finally {
      setMutationBusy(false);
    }
  };

  const handleRequestHelp = async (doseId: string) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await requestPatientHelp(doseId);
      applyDashboard(res.dashboard, true);
      setAssertiveAnnouncement(res.reply_text);
      showToast('Aviso urgente enviado a su familiar.', 'warn');
      void playVoiceResponse(res.voice, res.reply_text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error enviando aviso a la familia.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleSpeakText = async (text: string, language?: PatientLanguage) => {
    const langCode = SPEECH_LANG_MAP[language || 'es'] || 'es-MX';
    try {
      const res = await speakViaBackend(text, language);
      await playVoiceResponse(res.voice, text, langCode);
    } catch {
      await playVoiceResponse(null, text, langCode);
    }
  };

  const handleVerifyPill = async (payload: {
    dose_id?: string;
    sample_id?: BoxSampleId;
    image_base64?: string;
    filename?: string;
  }) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await verifyPillImage(payload);
      applyDashboard(res.dashboard, true);
      setPoliteAnnouncement(res.verification.easy_read_message);
      return { verification: res.verification, voice: res.voice };
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error verificando medicamento.');
      throw err;
    } finally {
      setMutationBusy(false);
    }
  };

  const handleUpdateSettings = async (payload: {
    patient_name: string;
    caregiver_name: string;
    caregiver_email: string;
    caregiver_phone: string;
    demo_wait_seconds: number;
    patient_language: PatientLanguage;
  }) => {
    setMutationBusy(true);
    try {
      const res = await updateCaregiverSettings(payload);
      applyDashboard(res.dashboard, true);
      setPoliteAnnouncement('Configuración actualizada.');
      showToast('Configuración de alertas guardada.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleAckAlerts = async () => {
    setMutationBusy(true);
    try {
      const res = await acknowledgeCaregiverAlerts();
      applyDashboard(res.dashboard, true);
      showToast('Alertas marcadas como atendidas.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleLoadScenario = async () => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await loadDemoScenario();
      applyDashboard(res.dashboard, true);
      setCallDialogDismissedFor(null);
      const msg = 'Escenario demo cargado con historial visual y tomas activas.';
      setPoliteAnnouncement(msg);
      showToast(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar el escenario demo.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleReset = async () => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await resetDemo();
      applyDashboard(res.dashboard, true);
      setCallDialogDismissedFor(null);
      const msg = 'Datos de demostración reiniciados.';
      setPoliteAnnouncement(msg);
      showToast(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo reiniciar.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleAskClinicalRag = async (question: string): Promise<RagAskResponse> => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await askClinicalRag(question);
      applyDashboard(res.dashboard, true);
      setPoliteAnnouncement('Consulta respondida con respaldo clínico.');
      showToast('Consulta clínica respondida con fuentes verificadas.', 'ok');
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error consultando la guía clínica.';
      setErrorMsg(msg);
      throw err;
    } finally {
      setMutationBusy(false);
    }
  };

  return (
    <div className={`app-shell ${largeText ? 'scale-xl' : ''}`}>
      {/* Centralized live regions outside inert dialog content */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {politeAnnouncement}
      </div>
      <div className="visually-hidden" aria-live="assertive" aria-atomic="true">
        {assertiveAnnouncement}
      </div>

      <AccessibilityBar
        viewMode={viewMode}
        onChangeView={setViewMode}
        highContrast={highContrast}
        onToggleHighContrast={() => setHighContrast((v) => !v)}
        largeText={largeText}
        onToggleLargeText={() => setLargeText((v) => !v)}
        unreadAlerts={dashboard?.summary.unread_caregiver_alerts || 0}
        onLoadScenario={() => void handleLoadScenario()}
        onReset={() => void handleReset()}
        busy={busy}
      />

      <main className="main-container">
        {errorMsg && (
          <div className="banner banner-danger" role="alert">
            <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span style={{ flex: 1 }}>
              <strong>Atención:</strong> {errorMsg}
            </span>
            <button type="button" className="btn btn-compact" onClick={() => setErrorMsg('')}>
              Cerrar
            </button>
          </div>
        )}

        {reviewNotice && viewMode === 'caregiver' && (reviewNotice.unread.length > 0 || reviewNotice.held.length > 0) && (
          <div className="banner banner-warn" role="alert" style={{ alignItems: 'flex-start' }}>
            <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
            <div className="stack-sm" style={{ flex: 1, gap: '0.35rem' }}>
              <strong>Revise la receta antes de seguir</strong>
              {reviewNotice.unread.length > 0 && (
                <span>
                  No pude leer: <strong>{reviewNotice.unread.join(', ')}</strong>. Agréguelo a mano en
                  &ldquo;Agregar medicamento&rdquo; para que también se revise.
                </span>
              )}
              {reviewNotice.held.length > 0 && (
                <span>
                  En pausa hasta que usted lo apruebe: <strong>{reviewNotice.held.join(', ')}</strong>. No se
                  programan ni se llama al paciente para tomarlos.
                </span>
              )}
            </div>
            <button type="button" className="btn btn-compact" onClick={() => setReviewNotice(null)}>
              Entendido
            </button>
          </div>
        )}

        {!dashboard ? (
          <div className="card stack-sm">
            <h1 id="main-content" tabIndex={-1} className="page-h1">
              Cargando Tomasita...
            </h1>
            <progress aria-label="Cargando datos de Tomasita" />
          </div>
        ) : viewMode === 'caregiver' ? (
          <CaregiverView
            dashboard={dashboard}
            onPreviewPrescription={handlePreviewPrescription}
            onAnalyzePrescription={handleAnalyzePrescription}
            onCreateMedication={handleCreateMedication}
            onDeleteMedication={handleDeleteMedication}
            onApproveMedication={handleApproveMedication}
            onRescheduleDose={handleRescheduleDose}
            onConfirmDose={(doseId) => handleConfirmDose(doseId, 'button', 'caregiver')}
            onUndoConfirmDose={handleUndoConfirmDose}
            onTriggerCall={(doseId, waitSec) => handleTriggerCall(doseId, waitSec, false)}
            onOpenVerifier={(dose) => {
              setVerifierDose(dose);
              setVerifierOpen(true);
            }}
            onUpdateSettings={handleUpdateSettings}
            onAcknowledgeAlerts={handleAckAlerts}
            onLoadScenario={handleLoadScenario}
            onAskClinicalRag={handleAskClinicalRag}
            onSpeakText={handleSpeakText}
            busy={busy}
          />
        ) : (
          <PatientView
            dashboard={dashboard}
            onSpeakText={handleSpeakText}
            onOpenVerifier={(dose) => {
              setVerifierDose(dose);
              setVerifierOpen(true);
            }}
            onVoiceTranscript={handleVoiceTranscript}
            onVoiceAudio={handleVoiceAudio}
            onTranslateDose={handleTranslateDose}
            onConfirmDose={(doseId) => handleConfirmDose(doseId, 'button', 'patient')}
            onUndoConfirmDose={handleUndoConfirmDose}
            onRequestHelp={handleRequestHelp}
            onLoadScenario={handleLoadScenario}
            busy={busy}
          />
        )}
      </main>

      <footer className="footer">
        <p style={{ margin: 0 }}>
          Tomasita — Reto 3 Impacto Social · Datos sintéticos de demostración
        </p>
      </footer>

      <div role="region" aria-label="Notificaciones" className="toast-region">
        {toast && !modalDialogOpen && (
          <div
            ref={toastElRef}
            {...({ popover: 'manual' } as Record<string, string>)}
            className={`toast-banner toast-${toast.tone}`}
            role="status"
            onMouseEnter={() => setToastPaused(true)}
            onMouseLeave={() => setToastPaused(false)}
            onFocusCapture={() => setToastPaused(true)}
            onBlurCapture={() => setToastPaused(false)}
          >
            {toast.tone === 'ok' ? (
              <CheckCircle2 size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
            ) : (
              <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
            )}
            <span style={{ flex: 1 }}>{toast.message}</span>
            {toast.undoDoseId && (
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => {
                  const target = toast.undoDoseId;
                  setToast(null);
                  if (target) void handleUndoConfirmDose(target);
                }}
              >
                <RotateCcw size={15} aria-hidden="true" />
                <span>Deshacer</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-compact"
              aria-label="Cerrar notificación"
              onClick={() => setToast(null)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <IncomingCallDialog
        dose={activeCallDose}
        patientName={dashboard?.patient.patient_name || 'Doña Rosa'}
        caregiverName={dashboard?.patient.caregiver_name || 'su familiar'}
        initialVoice={incomingCallVoice}
        onConfirmButton={(doseId) => handleConfirmDose(doseId, 'button', 'patient')}
        onVoiceTranscript={handleVoiceTranscript}
        onVoiceAudio={handleVoiceAudio}
        onRepeatSpeech={(text) => handleSpeakText(text, dashboard?.patient.patient_language)}
        onOpenCameraVerifier={(dose) => {
          setVerifierDose(dose);
          setVerifierOpen(true);
        }}
        onRequestHelp={handleRequestHelp}
        onDismissLocal={() => {
          if (dashboard?.active_call_dose) {
            setCallDialogDismissedFor(
              `${dashboard.active_call_dose.dose_id}:${dashboard.active_call_dose.call_started_at || ''}`,
            );
          }
        }}
        busy={busy}
      />

      <PillVerifierDialog
        open={verifierOpen}
        targetDose={verifierDose}
        onClose={() => setVerifierOpen(false)}
        onVerify={handleVerifyPill}
        onConfirmMatchedDose={(doseId) => handleConfirmDose(doseId, 'camera', 'patient')}
        busy={busy}
      />
    </div>
  );
}

export default App;
