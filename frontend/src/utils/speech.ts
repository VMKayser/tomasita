import type { VoicePayload } from '../types';

let activeAudio: HTMLAudioElement | null = null;
let ringInterval: number | null = null;
let sharedAudioCtx: AudioContext | null = null;

export function unlockBrowserAudio(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx && !sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
  } catch {
    // Ignore audio context restrictions
  }
}

export function stopAllSpeech(): void {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function playVoiceResponse(
  voice: VoicePayload | null | undefined,
  fallbackText: string,
  langCode = 'es-MX',
): Promise<void> {
  stopAllSpeech();
  const text = (fallbackText || '').trim();

  if (voice?.audio_base64) {
    try {
      const audio = new Audio(`data:${voice.content_type || 'audio/mpeg'};base64,${voice.audio_base64}`);
      activeAudio = audio;
      await audio.play();
      return;
    } catch {
      // Fallback to browser TTS if autoplay blocked or audio error
    }
  }

  if (text && 'speechSynthesis' in window) {
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();
      const langPrefix = langCode.split('-')[0].toLowerCase();
      const matchedVoice =
        voices.find((v) => v.lang.toLowerCase() === langCode.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }
      utterance.lang = matchedVoice?.lang || langCode;
      utterance.rate = 0.92;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Speech synthesis optional
    }
  }
}

export function startRingtone(): void {
  stopRingtone();
  unlockBrowserAudio();

  const playChime = () => {
    try {
      const ctx = sharedAudioCtx;
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(523.25, now); // C5
      osc1.frequency.setValueAtTime(659.25, now + 0.18); // E5
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.exponentialRampToValueAtTime(0.14, now + 0.05);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.48);
    } catch {
      // Ignore ringtone errors
    }
  };

  playChime();
  ringInterval = window.setInterval(playChime, 2400);
}

export function stopRingtone(): void {
  if (ringInterval !== null) {
    window.clearInterval(ringInterval);
    ringInterval = null;
  }
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecCtor = new () => SpeechRecLike;

function getSpeechCtor(): SpeechRecCtor | null {
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecCtor;
    webkitSpeechRecognition?: SpeechRecCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(getSpeechCtor());
}

export function listenForSpanishConfirmation(
  onResult: (transcript: string) => void,
  onError: (message: string) => void,
  onEnd: () => void,
): () => void {
  const Ctor = getSpeechCtor();
  if (!Ctor) {
    onError('Tu navegador no permite dictado automático. Escribe tu frase o usa los botones grandes.');
    onEnd();
    return () => {};
  }

  const recognition = new Ctor();
  recognition.lang = 'es-MX';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    onResult(transcript);
  };
  recognition.onerror = (event) => {
    onError(
      event.error === 'not-allowed'
        ? 'No se concedió permiso al micrófono. Usa el botón verde o escribe tu confirmación.'
        : 'No pude escuchar claramente. Inténtalo otra vez o toca el botón verde.',
    );
  };
  recognition.onend = () => {
    onEnd();
  };

  try {
    recognition.start();
  } catch {
    onError('No se pudo activar el micrófono.');
    onEnd();
  }

  return () => {
    try {
      recognition.stop();
    } catch {
      // Ignore stop errors
    }
  };
}

export function isAudioRecordingSupported(): boolean {
  return Boolean(
    typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function' &&
      typeof MediaRecorder !== 'undefined',
  );
}

export function startAudioClipRecording(durationMs = 4500): {
  stop: () => void;
  promise: Promise<{ audio_base64: string; media_format: string }>;
} {
  let activeRecorder: MediaRecorder | null = null;
  let activeStream: MediaStream | null = null;
  let timeoutId: number | null = null;

  const stop = () => {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (activeRecorder && activeRecorder.state === 'recording') {
      try {
        activeRecorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
  };

  const promise = (async () => {
    if (!isAudioRecordingSupported()) {
      throw new Error('Tu navegador no permite grabar audio desde el micrófono.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    activeStream = stream;

    const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg'];
    const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recorder = supportedMime ? new MediaRecorder(stream, { mimeType: supportedMime }) : new MediaRecorder(stream);
    activeRecorder = recorder;

    const chunks: BlobPart[] = [];
    return await new Promise<{ audio_base64: string; media_format: string }>((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = () => {
        activeStream?.getTracks().forEach((t) => t.stop());
        reject(new Error('No se pudo capturar el audio del micrófono.'));
      };
      recorder.onstop = () => {
        activeStream?.getTracks().forEach((t) => t.stop());
        const blobType = recorder.mimeType || supportedMime || 'audio/webm';
        const blob = new Blob(chunks, { type: blobType });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== 'string') {
            reject(new Error('No se pudo procesar el audio grabado.'));
            return;
          }
          const mediaFormat = blobType.includes('ogg') ? 'ogg' : blobType.includes('mp4') ? 'mp4' : 'webm';
          resolve({ audio_base64: reader.result, media_format: mediaFormat });
        };
        reader.onerror = () => reject(new Error('Error leyendo el audio grabado.'));
        reader.readAsDataURL(blob);
      };

      recorder.start();
      timeoutId = window.setTimeout(() => stop(), durationMs);
    });
  })();

  return { stop, promise };
}
