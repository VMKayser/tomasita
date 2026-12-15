import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, Mic, PhoneIncoming, Volume2, X } from 'lucide-react';
import type { DoseEvent, VoicePayload } from '../types';
import { getBoxSwatchClass } from '../utils/pillColors';
import {
  isAudioRecordingSupported,
  isSpeechRecognitionSupported,
  listenForSpanishConfirmation,
  playVoiceResponse,
  startAudioClipRecording,
  startRingtone,
  stopAllSpeech,
  stopRingtone,
} from '../utils/speech';

interface IncomingCallDialogProps {
  dose: DoseEvent | null;
  patientName: string;
  initialVoice?: VoicePayload | null;
  onConfirmButton: (doseId: string) => Promise<void>;
  onVoiceTranscript: (doseId: string, transcript: string) => Promise<{ intent: string; reply_text: string }>;
  onVoiceAudio: (
    doseId: string,
    audioBase64: string,
    mediaFormat: string,
  ) => Promise<{ intent: string; reply_text: string; transcript: string }>;
  onRepeatSpeech: (text: string) => Promise<void>;
  onOpenCameraVerifier: (dose: DoseEvent) => void;
  onRequestHelp: (doseId: string) => Promise<void>;
  onDismissLocal: () => void;
  busy: boolean;
}

export const IncomingCallDialog: React.FC<IncomingCallDialogProps> = ({
  dose,
  patientName,
  initialVoice,
  onConfirmButton,
  onVoiceTranscript,
  onVoiceAudio,
  onRepeatSpeech,
  onOpenCameraVerifier,
  onRequestHelp,
  onDismissLocal,
  busy,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stopMicRef = useRef<(() => void) | null>(null);
  const stopRecRef = useRef<(() => void) | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(25);
  const [listening, setListening] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState('');
  const [manualPhrase, setManualPhrase] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (dose && dose.status === 'RINGING') {
      if (!dialog.open) {
        dialog.showModal();
      }
      setVoiceFeedback('');
      startRingtone();
      const timer = window.setTimeout(() => {
        stopRingtone();
        void playVoiceResponse(initialVoice, dose.spoken_prompt);
      }, 900);

      return () => {
        window.clearTimeout(timer);
        stopRingtone();
        stopAllSpeech();
      };
    } else if (dialog.open) {
      stopRingtone();
      stopAllSpeech();
      dialog.close();
    }
    return undefined;
  }, [dose?.dose_id, dose?.status, dose?.call_started_at, initialVoice, dose?.spoken_prompt]);

  useEffect(() => {
    if (!dose || dose.status !== 'RINGING') return undefined;

    const updateRemaining = () => {
      const started = dose.call_started_at ? Date.parse(dose.call_started_at) : Date.now();
      const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
      setSecondsLeft(Math.max(0, dose.wait_seconds - elapsed));
    };
    updateRemaining();
    const id = window.setInterval(updateRemaining, 500);
    return () => window.clearInterval(id);
  }, [dose?.dose_id, dose?.status, dose?.call_started_at, dose?.wait_seconds]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const handleClose = () => {
      dialog.returnValue = '';
      stopRingtone();
      stopAllSpeech();
      if (stopMicRef.current) {
        stopMicRef.current();
        stopMicRef.current = null;
      }
      if (stopRecRef.current) {
        stopRecRef.current();
        stopRecRef.current = null;
      }
      setListening(false);
      setRecordingAudio(false);
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  const handleStartMic = () => {
    if (!dose) return;
    stopRingtone();
    stopAllSpeech();
    setListening(true);
    setVoiceFeedback('Escuchando... Di "sí, ya la tomé", "repite" o "ayuda".');

    stopMicRef.current = listenForSpanishConfirmation(
      async (transcript) => {
        setVoiceFeedback(`Escuché: "${transcript}"`);
        const res = await onVoiceTranscript(dose.dose_id, transcript);
        if (res.intent === 'REPEAT') {
          await onRepeatSpeech(dose.spoken_prompt);
        } else if (res.reply_text) {
          setVoiceFeedback(res.reply_text);
        }
      },
      (err) => {
        setVoiceFeedback(err);
      },
      () => {
        setListening(false);
        stopMicRef.current = null;
      },
    );
  };

  const handleRecordForTranscribe = async () => {
    if (!dose) return;
    if (recordingAudio && stopRecRef.current) {
      stopRecRef.current();
      return;
    }
    stopRingtone();
    stopAllSpeech();
    setRecordingAudio(true);
    setVoiceFeedback('Grabando clip de 4 segundos para Amazon Transcribe...');
    const rec = startAudioClipRecording(4000);
    stopRecRef.current = rec.stop;
    try {
      const clip = await rec.promise;
      const res = await onVoiceAudio(dose.dose_id, clip.audio_base64, clip.media_format);
      if (res.intent === 'REPEAT') {
        await onRepeatSpeech(dose.spoken_prompt);
      } else {
        setVoiceFeedback(`${res.transcript ? `${res.transcript} — ` : ''}${res.reply_text}`);
      }
    } catch (err) {
      setVoiceFeedback(err instanceof Error ? err.message : 'Error grabando audio.');
    } finally {
      setRecordingAudio(false);
      stopRecRef.current = null;
    }
  };

  const handleManualVoiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dose || !manualPhrase.trim()) return;
    const res = await onVoiceTranscript(dose.dose_id, manualPhrase.trim());
    if (res.intent === 'REPEAT') {
      await onRepeatSpeech(dose.spoken_prompt);
    } else if (res.reply_text) {
      setVoiceFeedback(res.reply_text);
    }
    setManualPhrase('');
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="incoming-call-title"
      {...({ closedby: 'none' } as Record<string, string>)}
    >
      <div className="dialog-body">
        <div className="dialog-header">
          <div className="row-wrap">
            <span className="call-ring-badge">
              <PhoneIncoming size={18} aria-hidden="true" />
              <span>Llamada proactiva CuidaVoz</span>
            </span>
          </div>
          <button
            type="button"
            className="btn btn-compact"
            aria-label="Ocultar ventana de llamada (el temporizador sigue activo)"
            onClick={onDismissLocal}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </div>

        <h1 id="incoming-call-title" className="dialog-title">
          ¡Hora de tu medicina, {patientName.split('(')[0].trim()}!
        </h1>

        {dose && (
          <>
            <div className="banner banner-warn">
              <AlertTriangle size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
              <div className="stack-sm" style={{ flex: 1 }}>
                <span>
                  <strong>Si no confirmas en {secondsLeft} segundos</strong>, avisaremos automáticamente a tu
                  familiar vía Amazon SNS.
                </span>
                <progress
                  className="cuidavoz-progress"
                  max={Math.max(1, dose.wait_seconds)}
                  value={secondsLeft}
                  aria-label="Tiempo restante antes de avisar a la familia"
                />
              </div>
            </div>

            <div className="patient-hero-card stack-sm">
              <span className="badge">{dose.scheduled_time} hrs</span>
              <p className="patient-med-name">{dose.medication_name}</p>
              <div>
                <span className={`pill-box-emblem ${getBoxSwatchClass(dose.packaging_description)}`}>
                  <span className="pill-dot" aria-hidden="true" />
                  <span>
                    {dose.dosage} · {dose.packaging_description}
                  </span>
                </span>
              </div>
              <p className="patient-easy-text">{dose.instructions_easy}</p>
            </div>

            <div className="transcript-box">
              <strong>Lo que dice la llamada (Amazon Polly):</strong>
              <p className="easy-read-copy" style={{ margin: '0.35rem 0 0' }}>
                {dose.spoken_prompt}
              </p>
            </div>

            {voiceFeedback && (
              <div className="banner banner-ok" role="status">
                <span>{voiceFeedback}</span>
              </div>
            )}

            <div className="stack-sm">
              <button
                type="button"
                autoFocus
                className="btn btn-success btn-giant"
                disabled={busy}
                onClick={() => void onConfirmButton(dose.dose_id)}
              >
                <CheckCircle2 size={26} aria-hidden="true" />
                <span>Sí, ya la tomé (1 toque, sin hablar)</span>
              </button>

              <div className="grid-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ minBlockSize: '3.6rem' }}
                  disabled={busy}
                  onClick={() => onOpenCameraVerifier(dose)}
                >
                  <Camera size={22} aria-hidden="true" />
                  <span>Revisar caja con cámara</span>
                </button>

                <button
                  type="button"
                  className="btn"
                  style={{ minBlockSize: '3.6rem' }}
                  disabled={busy || listening || recordingAudio}
                  onClick={handleStartMic}
                >
                  <Mic size={22} aria-hidden="true" />
                  <span>
                    {listening
                      ? 'Escuchando tu voz...'
                      : isSpeechRecognitionSupported()
                        ? 'Responder hablando (opcional)'
                        : 'Simular respuesta abajo'}
                  </span>
                </button>
              </div>

              <button
                type="button"
                className="btn"
                style={{ minBlockSize: '3.3rem' }}
                disabled={busy}
                onClick={() => void onRepeatSpeech(dose.spoken_prompt)}
              >
                <Volume2 size={20} aria-hidden="true" />
                <span>Repetir indicaciones en voz alta</span>
              </button>

              <button
                type="button"
                className="btn btn-danger"
                style={{ minBlockSize: '3.6rem' }}
                disabled={busy}
                onClick={() => void onRequestHelp(dose.dose_id)}
              >
                <AlertTriangle size={22} aria-hidden="true" />
                <span>No estoy segura — avisar a mi familia ahora</span>
              </button>
            </div>

            <details className="details-panel">
              <summary>Más opciones de voz (Amazon Transcribe / prueba escrita)</summary>
              <div className="stack-sm" style={{ marginTop: '0.7rem' }}>
                {isAudioRecordingSupported() && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || listening}
                    onClick={() => void handleRecordForTranscribe()}
                  >
                    <Mic size={19} aria-hidden="true" />
                    <span>
                      {recordingAudio
                        ? 'Grabando... Toca para enviar audio'
                        : 'Grabar clip de voz real (Amazon Transcribe)'}
                    </span>
                  </button>
                )}

                <form onSubmit={handleManualVoiceSubmit} className="row-wrap">
                  <label htmlFor="call-voice-fallback" className="visually-hidden">
                    Simular frase de respuesta por voz
                  </label>
                  <input
                    id="call-voice-fallback"
                    type="text"
                    className="field-input"
                    style={{ flex: 1, minInlineSize: '12rem' }}
                    placeholder='Prueba de voz escrita: "sí, ya la tomé" o "ayuda"'
                    value={manualPhrase}
                    onChange={(e) => setManualPhrase(e.target.value)}
                  />
                  <button type="submit" className="btn" disabled={busy || !manualPhrase.trim()}>
                    Enviar frase
                  </button>
                </form>
              </div>
            </details>
          </>
        )}
      </div>
    </dialog>
  );
};
