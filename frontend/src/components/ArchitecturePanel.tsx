import React from 'react';
import { Activity, Cloud, Cpu, Database, Languages, MessageSquareWarning, PhoneCall, ShieldCheck } from 'lucide-react';
import type { TelemetryEvent } from '../types';

interface ArchitecturePanelProps {
  mode: 'aws' | 'local';
  telemetry: TelemetryEvent[];
}

const AWS_SERVICES = [
  { name: 'Amazon S3 + CloudFront', role: 'App web pública HTTPS, fotos y corpus RAG clínico', icon: Cloud, category: 'Infraestructura' },
  { name: 'Amazon Textract', role: 'Lectura OCR de recetas médicas y cajas', icon: ShieldCheck, category: 'Visión OCR' },
  { name: 'Amazon Bedrock + RAG', role: 'Lectura Fácil, propósito del tratamiento y prevención de negligencias', icon: Cpu, category: 'IA Generativa' },
  { name: 'Amazon DynamoDB', role: 'Historial consolidado y estado de tomas', icon: Database, category: 'Persistencia' },
  { name: 'EventBridge + Step Functions', role: 'Llamada autónoma y espera de confirmación', icon: PhoneCall, category: 'Orquestación' },
  { name: 'Polly + Transcribe', role: 'Voz neural y confirmación hablada real', icon: Activity, category: 'Voz Accesible' },
  { name: 'Amazon Translate', role: 'Traducción instantánea (ES/EN/PT/FR)', icon: Languages, category: 'Inclusión Lingüística' },
  { name: 'Amazon SNS', role: 'Escalamiento automático por SMS / Email', icon: MessageSquareWarning, category: 'Alertas' },
];

export const ArchitecturePanel: React.FC<ArchitecturePanelProps> = ({ mode, telemetry }) => {
  return (
    <section className="card stack-md" aria-labelledby="arch-heading">
      <div className="page-title-row">
        <div>
          <h2 id="arch-heading" style={{ margin: 0 }}>
            Arquitectura Autónoma en AWS (Telemetría en Vivo)
          </h2>
          <p className="field-hint easy-read-copy" style={{ margin: '0.3rem 0 0' }}>
            {mode === 'aws'
              ? 'Conectado en vivo a servicios serverless de Amazon Web Services.'
              : 'Ejecutando exactamente el mismo flujo dirigido por eventos en modo local, listo para desplegar con CloudFormation.'}
          </p>
        </div>
        <span className="badge">{telemetry.length} eventos registrados</span>
      </div>

      <div className="grid-3">
        {AWS_SERVICES.map(({ name, role, icon: Icon, category }) => (
          <div
            key={name}
            style={{
              padding: '0.95rem',
              borderRadius: '0.9rem',
              border: '1px solid var(--border-card)',
              background: 'var(--bg-patient)',
              display: 'flex',
              gap: '0.75rem',
              alignItems: 'flex-start',
            }}
          >
            <span className="kpi-icon" aria-hidden="true">
              <Icon size={20} />
            </span>
            <div>
              <span className="field-hint" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700 }}>
                {category}
              </span>
              <strong style={{ display: 'block' }}>{name}</strong>
              <span className="field-hint">{role}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="stack-sm">
        <h3 style={{ margin: '0.25rem 0' }}>Bitácora de ejecución en tiempo real</h3>
        {telemetry.length === 0 ? (
          <p className="field-hint" style={{ margin: 0 }}>
            Aún no hay eventos registrados. Carga una receta o dispara una llamada autónoma para ver los servicios en acción.
          </p>
        ) : (
          <ol className="patient-timeline">
            {telemetry.slice(0, 10).map((ev) => (
              <li key={ev.event_id} className="timeline-item">
                <div style={{ flex: 1, minInlineSize: '14rem' }}>
                  <div className="row-wrap" style={{ gap: '0.45rem' }}>
                    <span className="badge">{ev.service}</span>
                    <strong>{ev.action}</strong>
                  </div>
                  <p className="field-hint easy-read-copy" style={{ margin: '0.3rem 0 0' }}>
                    {ev.detail}
                  </p>
                </div>
                <span className="field-hint" style={{ fontSize: '0.82rem' }}>
                  {new Date(ev.created_at).toLocaleTimeString('es-MX', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
};
