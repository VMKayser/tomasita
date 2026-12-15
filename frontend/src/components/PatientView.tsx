import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Camera,
  CheckCircle2,
  HeartHandshake,
  Languages,
  Mic,
  PhoneCall,
  RotateCcw,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { DashboardData, DoseEvent, PatientLanguage, TranslateDoseResponse } from '../types';
import { formatDateTime, formatHumanTime, getTimeGreeting } from '../utils/formatters';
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
  onUndoConfirmDose: (doseId: string) => Promise<void>;
  onRequestHelp: (doseId: string) => Promise<void>;
  onLoadScenario: () => Promise<void>;
  busy: boolean;
}

export const PatientView: React.FC<PatientViewProps> = ({
  dashboard,
  onSpeakText,
  onOpenVerifier,
  onVoiceTranscript,
  onVoiceAudio,
  onTranslateDose,
  onConfirmDose,
  onUndoConfirmDose,
  onRequestHelp,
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

  const auditMap = useMemo(
    () =>
      new Map(
        (dashboard.clinical_audit?.medication_audits || []).map((item) => [item.medication_id, item]),
      ),
    [dashboard.clinical_audit],
  );

  // Lista ordenada: próxima toma segura y pendiente arriba, luego las demás y por último las retenidas
  const sortedDoses = useMemo(() => {
    const priority = (d: DoseEvent) => {
      if (d.status === 'RINGING') return 0;
      if (d.status === 'SCHEDULED') return 1;
      if (d.status === 'AS_NEEDED') return 2;
      if (d.status === 'CONFIRMED') return 3;
      if (d.status === 'ON_HOLD') return 4;
      return 5;
    };
    return [...dashboard.doses].sort((a, b) => {
      const pa = priority(a);
      const pb = priority(b);
      if (pa !== pb) return pa - pb;
      return (a.scheduled_time || '').localeCompare(b.scheduled_time || '');
    });
  }, [dashboard.doses]);

  const activeDose =
    sortedDoses.find((d) => d.dose_id === selectedDoseId) ||
    dashboard.next_dose ||
    sortedDoses[0] ||
    null;

  useEffect(() => {
    if (!activeDose && sortedDoses[0]) {
      setSelectedDoseId(sortedDoses[0].dose_id);
    }
  }, [activeDose, sortedDoses]);

  const activeDoseAudit = activeDose ? auditMap.get(activeDose.medication_id) : undefined;
  const isOnHold = activeDose?.status === 'ON_HOLD';
  const needsCaregiver = isOnHold || activeDoseAudit?.validation_status === 'NEGLIGENCE_ALERT';

  useEffect(() => {
    setTranslated(null);
  }, [activeDose?.dose_id]);

  const currentClockText = formatHumanTime(
    `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
  );

  const handleUnlockAudio = () => {
    unlockBrowserAudio();
    setAudioUnlocked(true);
    void onSpeakText(
      `${getTimeGreeting(now)}, ${patientFirstName}. El sonido ya está activado. Cuando sea hora de su medicina le avisaremos por aquí.`,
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
    if (!activeDose || needsCaregiver) return;
    if (!isSpeechRecognitionSupported()) {
      setVoiceMessage('Su navegador no tiene dictado de voz; toque el botón verde "Sí, ya tomé esta pastilla".');
      return;
    }
    setListening(true);
    setVoiceMessage('Escuchando (opcional)... Diga "sí, ya la tomé" o "ayuda".');
    listenForSpanishConfirmation(
      async (transcript) => {
        const res = await onVoiceTranscript(activeDose.dose_id, transcript);
        setVoiceMessage(`Usted dijo: "${transcript}" — ${res.reply_text}`);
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
    if (!activeDose || needsCaregiver) return;
    if (recordingAudio && stopAudioRecRef.current) {
      stopAudioRecRef.current();
      return;
    }
    setRecordingAudio(true);
    setVoiceMessage('Grabando su voz durante 4 segundos...');
    const rec = startAudioClipRecording(4500);
    stopAudioRecRef.current = rec.stop;
    try {
      const clip = await rec.promise;
      const res = await onVoiceAudio(activeDose.dose_id, clip.audio_base64, clip.media_format);
      setVoiceMessage(`${res.transcript ? `${res.transcript} — ` : ''}${res.reply_text}`);
    } catch (err) {
      setVoiceMessage(err instanceof Error ? err.message : 'No se pudo grabar la nota de voz.');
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

  const nextPendingDose = sortedDoses.find((d) => d.status === 'SCHEDULED' || d.status === 'RINGING');

  return (
    <div className="patient-shell">
      {/* Barra fija superior de ayuda: siempre visible sin desplazarse */}
      <div className="patient-sos-bar" role="region" aria-label="Ayuda rápida">
        <div className="row-wrap" style={{ gap: '0.5rem' }}>
          <AlertTriangle size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
          <strong>¿Se siente mal o tiene dudas?</strong>
        </div>
        <button
          type="button"
          className="btn btn-danger"
          disabled={busy}
          onClick={() => void onRequestHelp(activeDose?.dose_id || 'general')}
        >
          <PhoneCall size={19} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>Necesito ayuda — avisar a {caregiverFirstName}</span>
        </button>
      </div>

      {/* Saludo cordial acorde a la hora del reloj */}
      <section className="patient-greeting-bar" aria-label="Bienvenida del paciente">
        <div>
          <h1 id="main-content" tabIndex={-1} className="page-h1">
            {getTimeGreeting(now)}, {patientFirstName}
          </h1>
          <p
            className="field-hint"
            style={{ margin: '0.35rem 0 0', display: 'flex', alignItems: 'center', gap: '0.45rem' }}
          >
            <HeartHandshake size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>{caregiverFirstName} está al pendiente de sus tomas de hoy</span>
          </p>
        </div>

        <div className="stack-sm" style={{ alignItems: 'flex-end' }}>
          <span className="patient-clock" aria-label={`Hora actual ${currentClockText}`}>
            {currentClockText}
          </span>
          <button
            type="button"
            className={`btn ${audioUnlocked ? 'btn-success' : 'btn-warning'}`}
            onClick={handleUnlockAudio}
          >
            <BellRing size={19} aria-hidden="true" />
            <span>{audioUnlocked ? 'Sonido activado' : 'Activar sonido'}</span>
          </button>
        </div>
      </section>

      {!activeDose ? (
        <section className="patient-hero-card stack-md">
          <h2 style={{ margin: 0 }}>Todavía no tiene medicinas anotadas hoy</h2>
          <p className="patient-easy-text">
            Pida a su familiar que cargue sus recetas en el panel del cuidador, o cargue un ejemplo aquí.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-giant"
            onClick={() => void onLoadScenario()}
            disabled={busy}
          >
            <Sparkles size={24} aria-hidden="true" />
            <span>Cargar ejemplo de medicinas</span>
          </button>
        </section>
      ) : (
        <>
          {/* Tarjeta principal de la toma seleccionada */}
          <section className="patient-hero-card stack-md" aria-labelledby="next-dose-heading">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span className="badge">
                {activeDose.as_needed
                  ? 'Solo si hay dolor'
                  : `Su medicina de las ${formatHumanTime(activeDose.scheduled_time)}`}
              </span>
              <span
                className={`badge ${
                  activeDose.status === 'CONFIRMED'
                    ? 'badge-ok'
                    : isOnHold || activeDose.status === 'ESCALATED' || activeDose.status === 'HELP_REQUESTED'
                      ? 'badge-danger'
                      : 'badge-warn'
                }`}
              >
                {activeDose.status === 'CONFIRMED'
                  ? '✔ Ya la tomó hoy'
                  : activeDose.status === 'ON_HOLD'
                    ? '⏸ En pausa: consulte a su familiar'
                    : activeDose.status === 'RINGING'
                      ? '📞 Llamada en curso'
                      : activeDose.status === 'ESCALATED' || activeDose.status === 'HELP_REQUESTED'
                        ? '⚠ Avisamos a su familiar'
                        : activeDose.status === 'AS_NEEDED'
                          ? 'Solo si siente dolor'
                          : 'Pendiente por tomar'}
              </span>
            </div>

            <h2 id="next-dose-heading" className="patient-med-name">
              {activeDose.medication_name}
            </h2>

            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span className={`pill-box-emblem ${getBoxSwatchClass(activeDose.packaging_description)}`}>
                <span className="pill-dot" aria-hidden="true" />
                <span>
                  {activeDose.dosage} · {activePackaging}
                </span>
              </span>

              <div className="row-wrap" style={{ gap: '0.45rem' }}>
                <label
                  htmlFor="patient-lang-select"
                  className="field-label"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                >
                  <Languages size={18} aria-hidden="true" />
                  <span>Idioma:</span>
                </label>
                <select
                  id="patient-lang-select"
                  className="field-input"
                  style={{ width: 'auto' }}
                  value={selectedLang}
                  disabled={busy}
                  onChange={(e) => void handleLanguageChange(e.target.value as PatientLanguage)}
                >
                  <option value="es">Español</option>
                  <option value="en">English</option>
                  <option value="pt">Português</option>
                  <option value="fr">Français</option>
                </select>
              </div>
            </div>

            <p className="patient-easy-text">{activeInstructions}</p>

            {activeDoseAudit && (
              <div className="rag-purpose-box stack-sm">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <strong>¿Para qué sirve esta medicina?</strong>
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
                <p className="easy-read-copy" style={{ margin: 0 }}>
                  {activeDoseAudit.purpose_easy_read}
                </p>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              style={{ minBlockSize: '3.5rem' }}
              onClick={() => void onSpeakText(activeSpokenPrompt, selectedLang)}
              disabled={busy}
            >
              <Volume2 size={22} aria-hidden="true" />
              <span>Escuchar indicaciones en voz alta</span>
            </button>
          </section>

          {voiceMessage && (
            <div className="banner banner-ok" role="status">
              <span>{voiceMessage}</span>
            </div>
          )}

          {/* Regla P0-2: si hay alerta grave o pausa, el único botón principal es Llamar a mi familiar */}
          <section className="stack-md" aria-label="Acciones principales">
            {needsCaregiver && activeDose.status !== 'CONFIRMED' ? (
              <>
                <div className="banner banner-danger" role="alert">
                  <AlertTriangle size={26} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <p style={{ margin: 0, fontWeight: 700 }}>
                    No tome esta pastilla todavía. {caregiverFirstName} o su médico deben revisarla antes por su
                    seguridad.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-patient-action"
                  onClick={() => void onRequestHelp(activeDose.dose_id)}
                  disabled={busy}
                >
                  <PhoneCall size={30} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span>
                    <span className="btn-patient-action-title">Llamar a mi familiar ({caregiverFirstName})</span>
                    <span className="btn-patient-action-sub">Le avisamos ahora mismo antes de tomar esta pastilla</span>
                  </span>
                </button>
              </>
            ) : activeDose.status === 'CONFIRMED' ? (
              <div className="banner banner-ok" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                  <CheckCircle2 size={28} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <div>
                    <strong>¡Ya quedó anotada esta toma!</strong>
                    <p style={{ margin: '0.2rem 0 0' }}>
                      Confirmada {activeDose.confirmed_by ? `por ${activeDose.confirmed_by}` : ''}
                      {activeDose.confirmed_at ? ` · ${formatDateTime(activeDose.confirmed_at)}` : ''}
                    </p>
                  </div>
                </div>
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-compact"
                    disabled={busy}
                    onClick={() => void onUndoConfirmDose(activeDose.dose_id)}
                  >
                    <RotateCcw size={16} aria-hidden="true" />
                    <span>Deshacer</span>
                  </button>
                  {nextPendingDose && nextPendingDose.dose_id !== activeDose.dose_id && (
                    <button
                      type="button"
                      className="btn btn-primary btn-compact"
                      onClick={() => setSelectedDoseId(nextPendingDose.dose_id)}
                    >
                      Ver siguiente medicina
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-success btn-patient-action"
                  onClick={() => void onConfirmDose(activeDose.dose_id)}
                  disabled={busy}
                >
                  <CheckCircle2 size={32} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span>
                    <span className="btn-patient-action-title">
                      {activeDose.as_needed ? 'Anotar toma por dolor' : 'Sí, ya tomé esta pastilla'}
                    </span>
                    <span className="btn-patient-action-sub">Confirme con un solo toque</span>
                  </span>
                </button>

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
                      <span className="btn-patient-action-sub">Comprueba que sea la caja y dosis correctas</span>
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
                        {listening ? 'Escuchando...' : 'Confirmar hablando (opcional)'}
                      </span>
                      <span className="btn-patient-action-sub">Diga &ldquo;Sí, ya la tomé&rdquo; si lo prefiere</span>
                    </span>
                  </button>
                </div>

                {isAudioRecordingSupported() && (
                  <button
                    type="button"
                    className="btn"
                    style={{ minBlockSize: '3.3rem' }}
                    onClick={() => void handleRecordAudioClip()}
                    disabled={busy || listening}
                  >
                    <Mic size={19} aria-hidden="true" />
                    <span>{recordingAudio ? 'Grabando... Toque para enviar' : 'Grabar nota de voz'}</span>
                  </button>
                )}
              </>
            )}
          </section>

          {/* Lista vertical clara de medicinas del día */}
          <section className="card stack-md" aria-labelledby="patient-today-list">
            <div className="page-title-row" style={{ alignItems: 'center' }}>
              <h2 id="patient-today-list" style={{ margin: 0 }}>
                Sus medicinas de hoy
              </h2>
              <span className="badge">
                {dashboard.summary.confirmed_doses} de {dashboard.summary.total_doses} tomadas
              </span>
            </div>

            <ol className="patient-timeline">
              {sortedDoses.map((d) => {
                const medAudit = auditMap.get(d.medication_id);
                const itemNeedsCaregiver =
                  d.status === 'ON_HOLD' || medAudit?.validation_status === 'NEGLIGENCE_ALERT';
                const isSelected = d.dose_id === activeDose.dose_id;
                return (
                  <li
                    key={d.dose_id}
                    className={`timeline-item ${isSelected ? 'timeline-item-active' : ''}`}
                  >
                    <div className="stack-sm" style={{ gap: '0.25rem', flex: 1, minInlineSize: '12rem' }}>
                      <div className="row-wrap" style={{ gap: '0.45rem' }}>
                        <strong>
                          {d.as_needed ? 'Solo si hay dolor' : formatHumanTime(d.scheduled_time)}
                        </strong>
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
                        className={`btn btn-compact ${isSelected ? 'btn-primary' : ''}`}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedDoseId(d.dose_id)}
                      >
                        Ver indicaciones
                      </button>

                      {d.status === 'CONFIRMED' ? (
                        <>
                          <span className="badge badge-ok">
                            <CheckCircle2 size={16} aria-hidden="true" />
                            <span>Tomada</span>
                          </span>
                          <button
                            type="button"
                            className="btn btn-compact"
                            disabled={busy}
                            onClick={() => void onUndoConfirmDose(d.dose_id)}
                          >
                            <RotateCcw size={15} aria-hidden="true" />
                            <span>Deshacer</span>
                          </button>
                        </>
                      ) : itemNeedsCaregiver ? (
                        <button
                          type="button"
                          className="btn btn-danger btn-compact"
                          disabled={busy}
                          onClick={() => void onRequestHelp(d.dose_id)}
                        >
                          <PhoneCall size={15} aria-hidden="true" />
                          <span>Llamar a {caregiverFirstName}</span>
                        </button>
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
                );
              })}
            </ol>
          </section>
        </>
      )}
    </div>
  );
};
