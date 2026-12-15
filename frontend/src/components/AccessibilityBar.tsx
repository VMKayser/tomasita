import React from 'react';
import { Eye, HeartHandshake, RotateCcw, Sparkles, Type, UserRound, Users } from 'lucide-react';
import type { AppModeView } from '../types';

interface AccessibilityBarProps {
  viewMode: AppModeView;
  onChangeView: (view: AppModeView) => void;
  highContrast: boolean;
  onToggleHighContrast: () => void;
  largeText: boolean;
  onToggleLargeText: () => void;
  awsMode: 'aws' | 'local';
  unreadAlerts: number;
  onLoadScenario: () => void;
  onReset: () => void;
  busy: boolean;
}

export const AccessibilityBar: React.FC<AccessibilityBarProps> = ({
  viewMode,
  onChangeView,
  highContrast,
  onToggleHighContrast,
  largeText,
  onToggleLargeText,
  awsMode,
  unreadAlerts,
  onLoadScenario,
  onReset,
  busy,
}) => {
  return (
    <header className="app-header">
      <a href="#main-content" className="skip-link visually-hidden">
        Ir al contenido principal
      </a>
      <div className="header-inner">
        <div className="brand-lockup">
          <div className="brand-icon" aria-hidden="true">
            <HeartHandshake size={24} />
          </div>
          <div>
            <p className="brand-title">CuidaVoz</p>
            <p className="brand-subtitle">
              <span>Cuidador Autónomo de Medicación</span>
              <span
                className={`badge ${awsMode === 'aws' ? 'badge-ok' : ''}`}
                aria-label={`Entorno ${awsMode === 'aws' ? 'Nube AWS' : 'Demo Local'}`}
              >
                {awsMode === 'aws' ? 'AWS Cloud' : 'Demo Local'}
              </span>
            </p>
          </div>
        </div>

        <nav aria-label="Principal" className="header-controls">
          <div className="mode-switch" role="group" aria-label="Cambiar perfil de vista">
            <button
              type="button"
              className={`btn btn-compact ${viewMode === 'caregiver' ? 'btn-primary' : ''}`}
              aria-pressed={viewMode === 'caregiver'}
              onClick={() => onChangeView('caregiver')}
            >
              <Users size={17} aria-hidden="true" />
              <span>Panel Cuidador</span>
              {unreadAlerts > 0 && (
                <span className="badge badge-danger" aria-label={`${unreadAlerts} alertas sin leer`}>
                  {unreadAlerts}
                </span>
              )}
            </button>

            <button
              type="button"
              className={`btn btn-compact ${viewMode === 'patient' ? 'btn-primary' : ''}`}
              aria-pressed={viewMode === 'patient'}
              onClick={() => onChangeView('patient')}
            >
              <UserRound size={17} aria-hidden="true" />
              <span>Modo Paciente</span>
            </button>
          </div>

          <div className="utility-cluster" role="group" aria-label="Opciones de accesibilidad y demo">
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
        </nav>
      </div>
    </header>
  );
};
