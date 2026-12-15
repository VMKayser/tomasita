import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, ShieldAlert, Upload, Volume2, X, XCircle } from 'lucide-react';
import type { BoxSampleId, DoseEvent, PillVerificationResult, VoicePayload } from '../types';
import { compressImageFileToDataUrl } from '../utils/imageResize';
import { playVoiceResponse } from '../utils/speech';

interface PillVerifierDialogProps {
  open: boolean;
  targetDose: DoseEvent | null;
  onClose: () => void;
  onVerify: (payload: {
    dose_id?: string;
    sample_id?: BoxSampleId;
    image_base64?: string;
    filename?: string;
  }) => Promise<{ verification: PillVerificationResult; voice: VoicePayload }>;
  onConfirmMatchedDose: (doseId: string) => Promise<void>;
  busy: boolean;
}

const SAMPLE_CARDS: { id: BoxSampleId; label: string; sub: string; img: string }[] = [
  { id: 'caja-losartan', label: 'Caja Losartán 50 mg', sub: 'Caja azul y blanca', img: '/samples/caja-losartan.png' },
  { id: 'caja-aspirina', label: 'Caja Aspirina 100 mg', sub: 'Caja blanca y roja', img: '/samples/caja-aspirina.png' },
  { id: 'caja-metformina', label: 'Caja Metformina 850 mg', sub: 'Caja verde y blanca', img: '/samples/caja-metformina.png' },
  { id: 'caja-ibuprofeno', label: 'Caja Ibuprofeno 400 mg', sub: 'Caja naranja', img: '/samples/caja-ibuprofeno.png' },
  { id: 'caja-diazepam', label: 'Caja Diazepam 10 mg', sub: 'Caja morada (alerta en mayores)', img: '/samples/caja-diazepam.png' },
  { id: 'pastilla-suelta', label: 'Pastilla suelta sin caja', sub: 'Prueba de rechazo seguro', img: '/samples/pastilla-suelta.png' },
];

export const PillVerifierDialog: React.FC<PillVerifierDialogProps> = ({
  open,
  targetDose,
  onClose,
  onVerify,
  onConfirmMatchedDose,
  busy,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [previewThumb, setPreviewThumb] = useState<string | null>(null);
  const [result, setResult] = useState<PillVerificationResult | null>(null);
  const [lastVoice, setLastVoice] = useState<VoicePayload | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setResult(null);
      setPreviewThumb(null);
      setCameraError('');
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      stopCamera();
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const handleClose = () => {
      dialog.returnValue = '';
      stopCamera();
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => {
      stopCamera();
      dialog.removeEventListener('close', handleClose);
    };
  }, [onClose]);

  const startCamera = async () => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Este navegador no permite abrir la cámara. Use una foto guardada o una caja de prueba.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch {
      setCameraError('No pudimos acceder a la cámara. Puede subir una foto o probar las cajas de ejemplo de abajo.');
    }
  };

  const runVerify = async (
    payload: { sample_id?: BoxSampleId; image_base64?: string; filename?: string },
    thumbUrl?: string,
  ) => {
    if (thumbUrl) {
      setPreviewThumb(thumbUrl);
    }
    const res = await onVerify({
      dose_id: targetDose?.dose_id,
      ...payload,
    });
    setResult(res.verification);
    dialogRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    setLastVoice(res.voice);
    void playVoiceResponse(res.voice, res.verification.easy_read_message);
  };

  const captureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    await runVerify({ image_base64: dataUrl }, dataUrl);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const compressedUrl = await compressImageFileToDataUrl(file, 1280, 0.85);
    await runVerify({ image_base64: compressedUrl, filename: file.name }, compressedUrl);
  };

  const closeModal = () => {
    dialogRef.current?.close();
  };

  const canConfirmFromCamera =
    result?.verdict === 'MATCH' && targetDose && targetDose.status !== 'ON_HOLD' && targetDose.status !== 'CONFIRMED';

  return (
    <dialog ref={dialogRef} aria-labelledby="pill-verifier-title">
      <div className="dialog-body">
        <div className="dialog-header">
          <div>
            <span className="badge">Revisión de la caja</span>
            <h1 id="pill-verifier-title" className="dialog-title" style={{ marginTop: '0.4rem' }}>
              Revisar medicamento con cámara
            </h1>
          </div>
          <button type="button" className="btn btn-compact" aria-label="Cerrar revisión de caja" onClick={closeModal}>
            <X size={19} aria-hidden="true" />
            <span>Cerrar</span>
          </button>
        </div>

        <p className="easy-read-copy" style={{ margin: 0 }}>
          Medicamento esperado ahora:{' '}
          <strong>
            {targetDose ? `${targetDose.medication_name} (${targetDose.packaging_description})` : 'Próxima toma'}
          </strong>
        </p>

        {/* Veredicto visual y en texto grande arriba del todo */}
        {result && (
          <div
            className={`banner ${
              result.verdict === 'MATCH'
                ? 'banner-ok'
                : result.verdict === 'MISMATCH'
                  ? 'banner-danger'
                  : 'banner-warn'
            }`}
            role="status"
          >
            {previewThumb ? (
              <img
                src={previewThumb}
                alt={`Foto verificada: ${result.detected_medication}`}
                className="history-thumb"
                decoding="async"
              />
            ) : result.verdict === 'MATCH' ? (
              <CheckCircle2 size={32} aria-hidden="true" style={{ flexShrink: 0 }} />
            ) : result.verdict === 'MISMATCH' ? (
              <XCircle size={32} aria-hidden="true" style={{ flexShrink: 0 }} />
            ) : (
              <ShieldAlert size={32} aria-hidden="true" style={{ flexShrink: 0 }} />
            )}

            <div className="stack-sm" style={{ flex: 1 }}>
              <strong style={{ fontSize: '1.22em' }}>
                {result.verdict === 'MATCH'
                  ? 'Correcta: sí es su medicina'
                  : result.verdict === 'MISMATCH'
                    ? '¡Cuidado! Caja o dosis equivocada'
                    : result.verdict === 'DOSE_UNCONFIRMED'
                      ? 'No pude confirmar la dosis'
                      : 'Muestre la caja original (pastilla suelta no verificable)'}
              </strong>
              <p className="easy-read-copy" style={{ margin: 0, fontSize: '1.08em' }}>
                {result.easy_read_message}
              </p>
              <div className="stack-sm" style={{ gap: '0.3rem' }}>
                <span className="field-hint">
                  Detectado: {result.detected_medication} · Confianza: {Math.round(result.confidence * 100)}%
                </span>
                <progress
                  className="tomasita-progress"
                  max={100}
                  value={Math.round(result.confidence * 100)}
                  aria-label="Nivel de confianza de la revisión visual"
                />
                <span className="field-hint">{result.safety_note}</span>
              </div>

              <div className="row-wrap">
                <button
                  type="button"
                  className="btn"
                  onClick={() => void playVoiceResponse(lastVoice, result.easy_read_message)}
                >
                  <Volume2 size={18} aria-hidden="true" />
                  <span>Escuchar resultado</span>
                </button>

                {canConfirmFromCamera && targetDose && (
                  <button
                    type="button"
                    className="btn btn-success"
                    disabled={busy}
                    onClick={async () => {
                      await onConfirmMatchedDose(targetDose.dose_id);
                      closeModal();
                    }}
                  >
                    <CheckCircle2 size={18} aria-hidden="true" />
                    <span>Confirmar toma ahora</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="stack-sm">
          {cameraActive && (
            <video ref={videoRef} className="camera-preview" muted playsInline aria-label="Vista previa de cámara" />
          )}

          {cameraError && (
            <div className="banner banner-warn" role="status">
              <AlertTriangle size={20} aria-hidden="true" />
              <span>{cameraError}</span>
            </div>
          )}

          <div className="row-wrap">
            {!cameraActive ? (
              <button type="button" className="btn btn-primary" onClick={() => void startCamera()} disabled={busy}>
                <Camera size={20} aria-hidden="true" />
                <span>Activar cámara</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-success"
                onClick={() => void captureFromCamera()}
                disabled={busy}
              >
                <Camera size={20} aria-hidden="true" />
                <span>Tomar foto y revisar</span>
              </button>
            )}

            <label htmlFor="pill-file-upload" className="btn">
              <Upload size={20} aria-hidden="true" />
              <span>Subir foto de la caja</span>
            </label>
            <input
              id="pill-file-upload"
              type="file"
              accept="image/*"
              className="visually-hidden"
              onChange={(e) => void handleFileChange(e)}
            />
          </div>
        </div>

        <div className="stack-sm">
          <p style={{ margin: 0, fontWeight: 700 }}>
            O pruebe al instante con cajas de demostración (sin necesidad de cámara):
          </p>
          <div className="grid-2">
            {SAMPLE_CARDS.map((card) => (
              <button
                key={card.id}
                type="button"
                className="rx-sample-card"
                disabled={busy}
                onClick={() => void runVerify({ sample_id: card.id }, card.img)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                  <img
                    src={card.img}
                    alt=""
                    aria-hidden="true"
                    style={{ width: '4.1rem', height: '3rem', objectFit: 'cover', borderRadius: '0.45rem', flexShrink: 0 }}
                  />
                  <span>
                    <strong style={{ display: 'block' }}>{card.label}</strong>
                    <span className="field-hint">{card.sub}</span>
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </dialog>
  );
};
