import React, { useEffect, useRef, useState } from 'react';
import { Eye, HeartHandshake, LockKeyhole, RotateCcw, Sparkles, Type, UserRound, Users, X } from 'lucide-react';
import type { AppModeView } from '../types';

interface AccessibilityBarProps {
  viewMode: AppModeView;
  onChangeView: (view: AppModeView) => void;
  highContrast: boolean;
  onToggleHighContrast: () => void;
  largeText: boolean;
  onToggleLargeText: () => void;
  unreadAlerts: number;
  onLoadScenario: () => void;
  onReset: () => void;
  busy: boolean;
}

const DEMO_CAREGIVER_PIN = '1234';

export const AccessibilityBar: React.FC<AccessibilityBarProps> = ({
  viewMode,
  onChangeView,
  highContrast,
  onToggleHighContrast,
  largeText,
  onToggleLargeText,
  unreadAlerts,
  onLoadScenario,
  onReset,
  busy,
}) => {
  const pinDialogRef = useRef<HTMLDialogElement | null>(null);
  const [pinValue, setPinValue] = useState('');
  const [pinError, setPinError] = useState('');

  useEffect(() => {
    const dialog = pinDialogRef.current;
    if (!dialog) return undefined;
    const onClose = () => {
      dialog.returnValue = '';
      setPinValue('');
      setPinError('');
    };
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, []);

  const openCaregiverGate = () => {
    setPinValue('');
    setPinError('');
    pinDialogRef.current?.showModal();
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinValue.trim() !== DEMO_CAREGIVER_PIN) {
      setPinError('El PIN no coincide. Para esta demostración ingrese 1234.');
      return;
    }
    pinDialogRef.current?.close();
    onChangeView('caregiver');
  };

  return (
    <header className="app-header">
      <a href="#main-content" className="skip-link visually-hidden">
        Ir al contenido principal
      </a>
      <div className="header-inner">
        <div className="brand-lockup">
          <div className="brand-icon" aria-hidden="true">
            <HeartHandshake size={22} />
          </div>
          <div>
            <p className="brand-title">Tomasita</p>
            <p className="brand-subtitle">
              {viewMode === 'patient' ? 'Cuidado diario de medicación' : 'Acompañante de medicación'}
            </p>
          </div>
        </div>

        <nav aria-label="Principal" className="header-controls">
          {viewMode === 'caregiver' ? (
            <>
              <div className="mode-switch" role="group" aria-label="Cambiar perfil de vista">
                <button
                  type="button"
                  className="btn btn-compact btn-primary"
                  aria-pressed={true}
                  onClick={() => onChangeView('caregiver')}
                >
                  <Users size={17} aria-hidden="true" />
                  <span>Panel del cuidador</span>
                  {unreadAlerts > 0 && (
                    <span className="badge badge-danger" aria-label={`${unreadAlerts} avisos sin leer`}>
                      {unreadAlerts}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className="btn btn-compact"
                  aria-pressed={false}
                  onClick={() => onChangeView('patient')}
                >
                  <UserRound size={17} aria-hidden="true" />
                  <span>Modo Paciente</span>
                </button>
              </div>

              <div className="utility-cluster" role="group" aria-label="Opciones de accesibilidad y demostración">
                <button
                  type="button"
                  className={`btn btn-compact ${highContrast ? 'btn-primary' : ''}`}
                  aria-pressed={highContrast}
                  onClick={onToggleHighContrast}
                >
                  <Eye size={17} aria-hidden="true" />
                  <span>Alto Contraste</span>
                </button>

                <button
                  type="button"
                  className={`btn btn-compact ${largeText ? 'btn-primary' : ''}`}
                  aria-pressed={largeText}
                  onClick={onToggleLargeText}
                >
                  <Type size={17} aria-hidden="true" />
                  <span>Texto XL</span>
                </button>

                <button type="button" className="btn btn-compact" onClick={onLoadScenario} disabled={busy}>
                  <Sparkles size={17} aria-hidden="true" />
                  <span>Cargar Demo</span>
                </button>

                <button type="button" className="btn btn-compact" onClick={onReset} disabled={busy}>
                  <RotateCcw size={17} aria-hidden="true" />
                  <span>Reiniciar</span>
                </button>
              </div>
            </>
          ) : (
            <div className="utility-cluster" role="group" aria-label="Opciones de lectura y acceso">
              <button
                type="button"
                className={`btn btn-compact ${highContrast ? 'btn-primary' : ''}`}
                aria-pressed={highContrast}
                onClick={onToggleHighContrast}
              >
                <Eye size={17} aria-hidden="true" />
                <span>Alto Contraste</span>
              </button>

              <button
                type="button"
                className={`btn btn-compact ${largeText ? 'btn-primary' : ''}`}
                aria-pressed={largeText}
                onClick={onToggleLargeText}
              >
                <Type size={17} aria-hidden="true" />
                <span>Texto XL</span>
              </button>

              <button type="button" className="btn btn-compact" onClick={openCaregiverGate}>
                <LockKeyhole size={16} aria-hidden="true" />
                <span>Acceso cuidador</span>
              </button>
            </div>
          )}
        </nav>
      </div>

      {/* Acceso protegido del paciente al panel del cuidador */}
      <dialog ref={pinDialogRef} aria-labelledby="caregiver-pin-title">
        <div className="dialog-body">
          <div className="dialog-header">
            <h1 id="caregiver-pin-title" className="dialog-title">
              Acceso al panel del cuidador
            </h1>
            <button
              type="button"
              className="btn btn-compact"
              aria-label="Cerrar acceso cuidador"
              onClick={() => pinDialogRef.current?.close()}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <p className="easy-read-copy" style={{ margin: 0 }}>
            Esta sección permite cambiar medicamentos y revisar recetas. Para evitar cambios accidentales, ingrese el
            PIN de familiar (en esta demostración: <strong>1234</strong>).
          </p>
          <form onSubmit={handlePinSubmit} noValidate className="stack-md">
            <div className="field-group">
              <label htmlFor="caregiver-pin-input" className="field-label">
                PIN del cuidador
              </label>
              <input
                id="caregiver-pin-input"
                type="password"
                inputMode="numeric"
                className="field-input"
                value={pinValue}
                onChange={(e) => {
                  setPinValue(e.target.value);
                  if (pinError) setPinError('');
                }}
                aria-invalid={pinError ? 'true' : undefined}
                aria-describedby={pinError ? 'caregiver-pin-error' : undefined}
                placeholder="1234"
                autoFocus
              />
              {pinError && (
                <p id="caregiver-pin-error" className="field-error" role="alert">
                  {pinError}
                </p>
              )}
            </div>
            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => pinDialogRef.current?.close()}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                Entrar al panel
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </header>
  );
};
