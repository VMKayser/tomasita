import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Camera,
  CheckCircle2,
  HeartHandshake,
  Languages,
  Mic,
  PhoneCall,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { DashboardData, DoseEvent, PatientLanguage, TranslateDoseResponse } from '../types';
import { getBoxSwatchClass } from '../utils/pillColors';
import {
  isAudioRecordingSupported,
  isSpeechRecognitionSupported,
  listenForSpanishConfirmation,
  startAudioClipRecording,
  unlockBrowserAudio,
} from '../utils/speech';

interface PatientViewProps {
  dashboard: DashboardData;
  onSpeakText: (text: string, language?: PatientLanguage) => Promise<void>;
  onOpenVerifier: (dose: DoseEvent | null) => void;
  onVoiceTranscript: (doseId: string, transcript: string) => Promise<{ intent: string; reply_text: string }>;
  onVoiceAudio: (
    doseId: string,
    audioBase64: string,
    mediaFormat: string,
  ) => Promise<{ intent: string; reply_text: string; transcript: string }>;
  onTranslateDose: (doseId: string, language: PatientLanguage) => Promise<TranslateDoseResponse>;
  onConfirmDose: (doseId: string) => Promise<void>;
  onRequestHelp: (doseId: string) => Promise<void>;
  onTriggerDemoCall: (doseId: string) => Promise<void>;
  onLoadScenario: () => Promise<void>;
  busy: boolean;
}

function getTimeGreeting(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) return 'Buenos días';
  if (hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

export const PatientView: React.FC<PatientViewProps> = ({
  dashboard,
  onSpeakText,
  onOpenVerifier,
  onVoiceTranscript,
  onVoiceAudio,
  onTranslateDose,
  onConfirmDose,
  onRequestHelp,
  onTriggerDemoCall,
  onLoadScenario,
  busy,
}) => {
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [listening, setListening] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState('');
  const [translated, setTranslated] = useState<TranslateDoseResponse | null>(null);
  const [selectedLang, setSelectedLang] = useState<PatientLanguage>(
    dashboard.patient.patient_language || 'es',
  );
  const [selectedDoseId, setSelectedDoseId] = useState<string | null>(
    dashboard.next_dose?.dose_id || null,
  );
  const [now, setNow] = useState(() => new Date());
  const stopAudioRecRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setSelectedLang(dashboard.patient.patient_language || 'es');
  }, [dashboard.patient.patient_language]);

  const patientFirstName = dashboard.patient.patient_name.split('(')[0].trim();
  const caregiverFirstName = dashboard.patient.caregiver_name.split('(')[0].trim();

  const activeDose =
    dashboard.doses.find((d) => d.dose_id === selectedDoseId) || dashboard.next_dose;

  useEffect(() => {
    if (!activeDose && dashboard.next_dose) {
      setSelectedDoseId(dashboard.next_dose.dose_id);
    }
  }, [activeDose, dashboard.next_dose]);

  const activeDoseAudit = activeDose
    ? dashboard.clinical_audit?.medication_audits.find(
        (item) => item.medication_id === activeDose.medication_id,
      )
    : undefined;

  useEffect(() => {
    setTranslated(null);
  }, [activeDose?.dose_id]);

  const formattedTime = now.toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const handleUnlockAudio = () => {
    unlockBrowserAudio();
    setAudioUnlocked(true);
    void onSpeakText(
      `${getTimeGreeting(now)}, ${patientFirstName}. El sonido ya está activado. Cuando sea hora de tu medicina te llamaré por aquí.`,
      selectedLang,
    );
  };

  const handleLanguageChange = async (lang: PatientLanguage) => {
    setSelectedLang(lang);
    if (!activeDose) return;
    if (lang === 'es') {
      setTranslated(null);
      void onSpeakText(activeDose.spoken_prompt, 'es');
      return;
    }
    const res = await onTranslateDose(activeDose.dose_id, lang);
    setTranslated(res);
  };

  const handleVoiceConfirmOptional = () => {
    if (!activeDose) return;
    if (!isSpeechRecognitionSupported()) {
      setVoiceMessage(
        'Tu navegador no tiene dictado de voz; usa el botón verde "Sí, ya tomé esta pastilla" o graba una nota de voz.',
      );
      return;
    }
    setListening(true);
    setVoiceMessage('Escuchando (opcional)... Di "sí, ya la tomé" o "ayuda".');
    listenForSpanishConfirmation(
      async (transcript) => {
        const res = await onVoiceTranscript(activeDose.dose_id, transcript);
        setVoiceMessage(`Dijiste: "${transcript}" — ${res.reply_text}`);
      },
      (err) => {
        setVoiceMessage(err);
      },
      () => {
        setListening(false);
      },
    );
  };

  const handleRecordAudioClip = async () => {
    if (!activeDose) return;
    if (recordingAudio && stopAudioRecRef.current) {
      stopAudioRecRef.current();
      return;
    }
    setRecordingAudio(true);
    setVoiceMessage('Grabando tu voz por 4 segundos para Amazon Transcribe...');
    const rec = startAudioClipRecording(4500);
    stopAudioRecRef.current = rec.stop;
    try {
      const clip = await rec.promise;
      const res = await onVoiceAudio(activeDose.dose_id, clip.audio_base64, clip.media_format);
      setVoiceMessage(`${res.transcript ? `${res.transcript} — ` : ''}${res.reply_text}`);
    } catch (err) {
      setVoiceMessage(err instanceof Error ? err.message : 'No se pudo grabar audio.');
    } finally {
      setRecordingAudio(false);
      stopAudioRecRef.current = null;
    }
  };

  const activeInstructions =
    translated && activeDose && translated.dose_id === activeDose.dose_id
      ? translated.translated_instructions
      : activeDose?.instructions_easy || '';

  const activeSpokenPrompt =
    translated && activeDose && translated.dose_id === activeDose.dose_id
      ? translated.translated_prompt
      : activeDose?.spoken_prompt || '';

  const activePackaging =
    translated && activeDose && translated.dose_id === activeDose.dose_id
      ? translated.translated_packaging
      : activeDose?.packaging_description || '';

  const nextPendingDose = dashboard.doses.find(
    (d) => d.status === 'SCHEDULED' || d.status === 'RINGING',
  );

  return (
    <div className="patient-shell">
      {/* Warm Human Greeting & Clock */}
      <section className="patient-greeting-bar" aria-label="Bienvenida del paciente">
        <div>
          <h1 id="main-content" tabIndex={-1} className="page-h1">
            {getTimeGreeting(now)}, {patientFirstName}
          </h1>
          <p
            className="field-hint"
            style={{ margin: '0.35rem 0 0', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}
          >
            <HeartHandshake size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>{caregiverFirstName} está al pendiente de tus tomas hoy</span>
          </p>
        </div>

        <div className="stack-sm" style={{ alignItems: 'flex-end' }}>
          <span className="patient-clock" aria-label={`Hora actual ${formattedTime}`}>
            {formattedTime} hrs
          </span>
          <button
            type="button"
            className={`btn ${audioUnlocked ? 'btn-success' : 'btn-warning'}`}
            onClick={handleUnlockAudio}
          >
            <BellRing size={19} aria-hidden="true" />
            <span>{audioUnlocked ? 'Sonido activado' : 'Activar sonido y timbre'}</span>
          </button>
        </div>
      </section>

      {!activeDose ? (
        <section className="patient-hero-card stack-md">
          <h2 style={{ margin: 0 }}>Todavía no tienes medicinas anotadas hoy</h2>
          <p className="patient-easy-text">
            Pide a tu familiar que suba tus recetas, o toca este botón para ver un ejemplo listo.
          </p>
          <button type="button" className="btn btn-primary btn-giant" onClick={() => void onLoadScenario()} disabled={busy}>
            <Sparkles size={24} aria-hidden="true" />
            <span>Cargar medicinas de demostración</span>
          </button>
        </section>
      ) : (
        <>
          {/* Quick Selector of Today's Doses */}
          {dashboard.doses.length > 1 && (
            <div className="dose-pill-bar" role="group" aria-label="Elegir medicina de hoy">
              {dashboard.doses.map((d) => {
                const isSelected = d.dose_id === activeDose.dose_id;
                return (
                  <button
                    key={d.dose_id}
                    type="button"
                    className={`btn btn-compact ${
                      isSelected ? 'btn-primary' : d.status === 'CONFIRMED' ? 'btn-success' : ''
                    }`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedDoseId(d.dose_id)}
                  >
                    <span>{d.scheduled_time}</span>
                    <span>· {d.medication_name.split(' ')[0]}</span>
                    {d.status === 'CONFIRMED' && <CheckCircle2 size={14} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}

          {/* Hero Medication Card */}
          <section className="patient-hero-card stack-md" aria-labelledby="next-dose-heading">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span className="badge" style={{ fontSize: '1.05rem', padding: '0.4rem 0.9rem' }}>
                Tu medicina de las {activeDose.scheduled_time} hrs
              </span>
              <span
                className={`badge ${
                  activeDose.status === 'CONFIRMED'
                    ? 'badge-ok'
                    : activeDose.status === 'ESCALATED' || activeDose.status === 'HELP_REQUESTED'
                      ? 'badge-danger'
                      : 'badge-warn'
                }`}
                style={{ fontSize: '1rem', padding: '0.4rem 0.9rem' }}
              >
                {activeDose.status === 'CONFIRMED'
                  ? '✔ Ya la tomaste hoy'
                  : activeDose.status === 'RINGING'
                    ? '📞 Te estoy llamando ahora'
                    : activeDose.status === 'ESCALATED'
                      ? '⚠ Avisamos a tu familia'
                      : 'Pendiente por tomar'}
              </span>
            </div>

            <h2 id="next-dose-heading" className="patient-med-name">
              {activeDose.medication_name}
            </h2>

            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span
                className={`pill-box-emblem ${getBoxSwatchClass(activeDose.packaging_description)}`}
                style={{ fontSize: '1.05rem', padding: '0.45rem 0.9rem' }}
              >
                <span className="pill-dot" aria-hidden="true" />
                <span>
                  {activeDose.dosage} · {activePackaging}
                </span>
              </span>

              <div className="row-wrap" style={{ gap: '0.45rem' }}>
                <label htmlFor="patient-lang-select" className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <Languages size={18} aria-hidden="true" />
                  <span>Idioma:</span>
                </label>
                <select
                  id="patient-lang-select"
                  className="field-input"
                  style={{ width: 'auto', minBlockSize: '2.5rem' }}
                  value={selectedLang}
                  disabled={busy}
                  onChange={(e) => void handleLanguageChange(e.target.value as PatientLanguage)}
                >
                  <option value="es">Español</option>
                  <option value="en">English (Translate)</option>
                  <option value="pt">Português (Translate)</option>
                  <option value="fr">Français (Translate)</option>
                </select>
              </div>
            </div>

            <p className="patient-easy-text">{activeInstructions}</p>

            {activeDoseAudit && (
              <div className="rag-purpose-box stack-sm">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <strong>¿Para qué te sirve esta medicina?</strong>
                  <button
                    type="button"
                    className="btn btn-compact"
                    disabled={busy}
                    onClick={() =>
                      void onSpeakText(
                        `${activeDose.medication_name} sirve para esto: ${activeDoseAudit.purpose_easy_read}`,
                        selectedLang,
                      )
                    }
                  >
                    <Volume2 size={16} aria-hidden="true" />
                    <span>Escuchar para qué sirve</span>
                  </button>
                </div>
                <p className="easy-read-copy" style={{ margin: 0, fontSize: '1.1rem' }}>
                  {activeDoseAudit.purpose_easy_read}
                </p>
                {activeDoseAudit.validation_status === 'NEGLIGENCE_ALERT' && (
                  <div className="banner banner-danger" role="alert" style={{ padding: '0.8rem 1rem' }}>
                    <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <p style={{ margin: 0, fontWeight: 700 }}>
                      Antes de tomar esta pastilla, llama a {caregiverFirstName} o a tu médico: la revisión de
                      seguridad detectó una dosis muy alta para tu edad.
                    </p>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              style={{ minBlockSize: '3.75rem', fontSize: '1.12rem' }}
              onClick={() => void onSpeakText(activeSpokenPrompt, selectedLang)}
              disabled={busy}
            >
              <Volume2 size={24} aria-hidden="true" />
              <span>Escuchar indicaciones en voz alta</span>
            </button>
          </section>

          {voiceMessage && (
            <div className="banner banner-ok" role="status">
              <span style={{ fontSize: '1.1rem' }}>{voiceMessage}</span>
            </div>
          )}

          {/* Direct 1-Tap Tactile Action (NO forced speech required) + Optional Voice & Camera */}
          <section className="stack-md" aria-label="Acciones principales">
            {activeDose.status === 'CONFIRMED' ? (
              <div className="banner banner-ok" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                  <CheckCircle2 size={28} aria-hidden="true" />
                  <div>
                    <strong style={{ fontSize: '1.15rem' }}>¡Ya confirmaste esta toma!</strong>
                    <p style={{ margin: 0 }}>
                      {activeDose.medication_name} ({activeDose.scheduled_time} hrs) quedó anotada.
                    </p>
                  </div>
                </div>
                {nextPendingDose && nextPendingDose.dose_id !== activeDose.dose_id && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setSelectedDoseId(nextPendingDose.dose_id)}
                  >
                    Ir a próxima medicina ({nextPendingDose.scheduled_time})
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-success btn-patient-action"
                onClick={() => void onConfirmDose(activeDose.dose_id)}
                disabled={busy}
              >
                <CheckCircle2 size={32} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>
                  <span className="btn-patient-action-title">Sí, ya tomé esta pastilla</span>
                  <span className="btn-patient-action-sub">
                    Confirma con un solo toque (sin necesidad de hablar)
                  </span>
                </span>
              </button>
            )}

            <div className="patient-action-grid">
              <button
                type="button"
                className="btn btn-primary btn-patient-action"
                onClick={() => onOpenVerifier(activeDose)}
                disabled={busy}
              >
                <Camera size={28} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>
                  <span className="btn-patient-action-title">Revisar caja con cámara</span>
                  <span className="btn-patient-action-sub">Comprueba que sea la caja correcta</span>
                </span>
              </button>

              <button
                type="button"
                className="btn btn-patient-action"
                onClick={handleVoiceConfirmOptional}
                disabled={busy || listening || recordingAudio}
              >
                <Mic size={28} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>
                  <span className="btn-patient-action-title">
                    {listening ? 'Escuchando...' : 'Confirmar con voz (opcional)'}
                  </span>
                  <span className="btn-patient-action-sub">Di &ldquo;Sí, ya la tomé&rdquo; si lo prefieres</span>
                </span>
              </button>
            </div>

            {isAudioRecordingSupported() && (
              <button
                type="button"
                className="btn"
                style={{ minBlockSize: '3.4rem' }}
                onClick={() => void handleRecordAudioClip()}
                disabled={busy || listening}
              >
                <Mic size={19} aria-hidden="true" />
                <span>
                  {recordingAudio
                    ? 'Grabando... Toca para enviar nota de voz'
                    : 'Grabar nota de voz (Amazon Transcribe)'}
                </span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-danger btn-patient-action"
              onClick={() => void onRequestHelp(activeDose.dose_id)}
              disabled={busy}
            >
              <AlertTriangle size={30} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>
                <span className="btn-patient-action-title">Necesito ayuda</span>
                <span className="btn-patient-action-sub">
                  Avisa ahora mismo a {caregiverFirstName} para que te llame
                </span>
              </span>
            </button>
          </section>

          {/* Daily Timeline with Direct 1-Tap Confirmation Buttons */}
          <section className="card stack-md" aria-labelledby="patient-today-list">
            <div className="page-title-row" style={{ alignItems: 'center' }}>
              <h2 id="patient-today-list" style={{ margin: 0 }}>
                Tus medicinas de hoy
              </h2>
              <span className="badge">
                {dashboard.summary.confirmed_doses} de {dashboard.summary.total_doses} tomadas
              </span>
            </div>

            <ol className="patient-timeline">
              {dashboard.doses.map((d) => (
                <li key={d.dose_id} className="timeline-item">
                  <div className="stack-sm" style={{ gap: '0.25rem' }}>
                    <div className="row-wrap" style={{ gap: '0.5rem' }}>
                      <strong style={{ fontSize: '1.15rem' }}>{d.scheduled_time} hrs</strong>
                      <span>— {d.medication_name}</span>
                    </div>
                    <span className={`pill-box-emblem ${getBoxSwatchClass(d.packaging_description)}`}>
                      <span className="pill-dot" aria-hidden="true" />
                      <span>{d.packaging_description}</span>
                    </span>
                  </div>

                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => setSelectedDoseId(d.dose_id)}
                    >
                      Ver
                    </button>
                    {d.status === 'CONFIRMED' ? (
                      <span className="badge badge-ok" style={{ fontSize: '0.95rem', padding: '0.4rem 0.85rem' }}>
                        <CheckCircle2 size={17} aria-hidden="true" />
                        <span>Tomada</span>
                      </span>
                    ) : d.status === 'ESCALATED' || d.status === 'HELP_REQUESTED' ? (
                      <span className="badge badge-danger" style={{ fontSize: '0.95rem', padding: '0.4rem 0.85rem' }}>
                        <span>Familia avisada</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-success btn-compact"
                        disabled={busy}
                        onClick={() => void onConfirmDose(d.dose_id)}
                      >
                        <CheckCircle2 size={16} aria-hidden="true" />
                        <span>Ya la tomé</span>
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>

            <button
              type="button"
              className="btn"
              onClick={() => void onTriggerDemoCall(activeDose.dose_id)}
              disabled={busy}
            >
              <PhoneCall size={20} aria-hidden="true" />
              <span>Probar llamada entrante de hora de toma ahora</span>
            </button>
          </section>
        </>
      )}
    </div>
  );
};
