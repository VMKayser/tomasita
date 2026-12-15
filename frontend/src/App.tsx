import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import {
  acknowledgeCaregiverAlerts,
  analyzePrescription,
  askClinicalRag,
  confirmDose,
  createMedication,
  deleteMedication,
  fetchDashboard,
  loadDemoScenario,
  parseVoiceConfirmation,
  requestPatientHelp,
  rescheduleDose,
  resetDemo,
  speakViaBackend,
  translateDose,
  triggerAutonomousCall,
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
  RagAskResponse,
  VoicePayload,
} from './types';
import { playVoiceResponse } from './utils/speech';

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
  const [toastMsg, setToastMsg] = useState('');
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

  const showToast = useCallback((message: string) => {
    setToastMsg(message);
  }, []);

  useEffect(() => {
    if (!toastMsg) return undefined;
    const id = window.setTimeout(() => setToastMsg(''), 4200);
    return () => window.clearTimeout(id);
  }, [toastMsg]);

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
        ? 'Modo Paciente | CuidaVoz'
        : 'Panel Cuidador | CuidaVoz';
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

  const handleAnalyzePrescription = async (payload: {
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
  }) => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await analyzePrescription(payload);
      applyDashboard(res.dashboard, true);
      const count = res.dashboard.summary.total_interactions;
      const ragCritical = res.dashboard.clinical_audit?.critical_count || 0;
      if (ragCritical > 0) {
        const msg = `¡Alerta clínica RAG! Se detectaron ${ragCritical} riesgo(s) crítico(s) de sobredosis o seguridad geriátrica.`;
        setAssertiveAnnouncement(msg);
        showToast(msg);
      } else if (count > 0) {
        const msg = `Receta analizada. Se detectaron ${count} alerta(s) de cruce entre medicamentos.`;
        setAssertiveAnnouncement(msg);
        showToast(msg);
      } else {
        const msg = 'Receta analizada, validada con RAG clínico y agregada al plan diario.';
        setPoliteAnnouncement(msg);
        showToast(msg);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error analizando receta.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleCreateMedication = async (payload: {
    name: string;
    active_ingredient?: string;
    dosage: string;
    schedule_times: string[];
    packaging_description: string;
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
      const msg = `Medicamento ${payload.name} agregado y programado.`;
      setPoliteAnnouncement(msg);
      showToast(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error agregando medicamento.');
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
      showToast(msg);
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
      const msg = `Horario actualizado a las ${scheduledTime} hrs.`;
      setPoliteAnnouncement(msg);
      showToast(msg);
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
      showToast(`Indicaciones traducidas a ${res.language_label}.`);
      return res;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error traduciendo indicaciones.');
      throw err;
    } finally {
      setMutationBusy(false);
    }
  };

  const handleTriggerCall = async (doseId: string, waitSeconds?: number) => {
    setMutationBusy(true);
    setErrorMsg('');
    setCallDialogDismissedFor(null);
    try {
      const res = await triggerAutonomousCall(doseId, waitSeconds);
      setIncomingCallVoice(res.voice);
      applyDashboard(res.dashboard, true);
      setViewMode('patient');
      setAssertiveAnnouncement('Llamada proactiva de CuidaVoz iniciada.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error iniciando llamada autónoma.');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleConfirmDose = async (doseId: string, method: 'voice' | 'camera' | 'button' = 'button') => {
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const res = await confirmDose(doseId, method);
      applyDashboard(res.dashboard, true);
      setPoliteAnnouncement(res.reply_text);
      showToast(res.reply_text);
      void playVoiceResponse(res.voice, res.reply_text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error confirmando toma.');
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
      const msg = err instanceof Error ? err.message : 'Error enviando audio a Transcribe.';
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
      showToast('Aviso urgente enviado a tu familiar.');
      void playVoiceResponse(res.voice, res.reply_text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error enviando alerta a familia.');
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
      setPoliteAnnouncement('Consulta clínica RAG respondida con fuentes citadas.');
      showToast('Guardián RAG respondió con citas verificadas.');
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error consultando base clínica RAG.';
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
        awsMode={dashboard?.mode || 'local'}
        unreadAlerts={dashboard?.summary.unread_caregiver_alerts || 0}
        onLoadScenario={() => void handleLoadScenario()}
        onReset={() => void handleReset()}
        busy={busy}
      />

      <main className="main-container">
        {errorMsg && (
          <div className="banner banner-danger" role="alert">
            <strong>Atención:</strong> {errorMsg}
          </div>
        )}

        {!dashboard ? (
          <div className="card stack-sm">
            <h1 id="main-content" tabIndex={-1} className="page-h1">
              Cargando CuidaVoz...
            </h1>
            <progress aria-label="Cargando datos de CuidaVoz" />
          </div>
        ) : viewMode === 'caregiver' ? (
          <CaregiverView
            dashboard={dashboard}
            onAnalyzePrescription={handleAnalyzePrescription}
            onCreateMedication={handleCreateMedication}
            onDeleteMedication={handleDeleteMedication}
            onRescheduleDose={handleRescheduleDose}
            onConfirmDose={(doseId) => handleConfirmDose(doseId, 'button')}
            onTriggerCall={(doseId, waitSec) => handleTriggerCall(doseId, waitSec)}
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
            onConfirmDose={(doseId) => handleConfirmDose(doseId, 'button')}
            onRequestHelp={handleRequestHelp}
            onTriggerDemoCall={(doseId) =>
              handleTriggerCall(doseId, dashboard.patient.demo_wait_seconds || 25)
            }
            onLoadScenario={handleLoadScenario}
            busy={busy}
          />
        )}
      </main>

      <footer className="footer">
        <p style={{ margin: 0 }}>
          CuidaVoz — Reto 3 Impacto Social (Hackathon AWS desde Cero) · Datos sintéticos de demostración
        </p>
      </footer>

      {toastMsg && (
        <div className="toast-banner" role="status">
          <CheckCircle2 size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>{toastMsg}</span>
          <button
            type="button"
            className="btn btn-compact"
            style={{ background: 'transparent', color: 'inherit', borderColor: 'currentColor' }}
            aria-label="Cerrar notificación"
            onClick={() => setToastMsg('')}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      <IncomingCallDialog
        dose={activeCallDose}
        patientName={dashboard?.patient.patient_name || 'Doña Rosa'}
        initialVoice={incomingCallVoice}
        onConfirmButton={(doseId) => handleConfirmDose(doseId, 'button')}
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
        onConfirmMatchedDose={(doseId) => handleConfirmDose(doseId, 'camera')}
        busy={busy}
      />
    </div>
  );
}

export default App;
