import React, { useMemo, useState } from 'react';
import { CheckCircle2, Copy, Printer, ShieldAlert } from 'lucide-react';
import type { DashboardData, MedicationAuditItem } from '../types';
import { formatDateTime, formatHumanTime } from '../utils/formatters';

interface DoctorSheetProps {
  dashboard: DashboardData;
  totalAlertsCount: number;
  criticalCount: number;
  safetyScore: number;
  recentQuestions?: string[];
}

export const DoctorSheet: React.FC<DoctorSheetProps> = ({
  dashboard,
  totalAlertsCount,
  criticalCount,
  safetyScore,
  recentQuestions = [],
}) => {
  const [copied, setCopied] = useState(false);
  const clinicalAudit = dashboard.clinical_audit;

  const auditByMedId = useMemo(
    () =>
      new Map<string, MedicationAuditItem>(
        (clinicalAudit?.medication_audits || []).map((item) => [item.medication_id, item]),
      ),
    [clinicalAudit],
  );

  const orderedVerifications = useMemo(
    () =>
      [...dashboard.verifications]
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
        .slice(0, 4),
    [dashboard.verifications],
  );

  const buildPlainTextSummary = (): string => {
    const lines: string[] = [
      'TOMASITA - HOJA PARA CONSULTA MEDICA',
      `Paciente: ${dashboard.patient.patient_name} (${dashboard.patient.patient_age_label})`,
      `Familiar a cargo: ${dashboard.patient.caregiver_name} (${dashboard.patient.caregiver_phone})`,
      `Fecha del reporte: ${formatDateTime(new Date().toISOString())}`,
      '',
      `RESUMEN DE HOY: ${dashboard.summary.confirmed_doses}/${dashboard.summary.total_doses} tomas confirmadas | Alertas: ${totalAlertsCount} (${criticalCount} graves) | Puntaje de seguridad: ${safetyScore}/100`,
      '',
      'MEDICAMENTOS ACTUALES:',
    ];

    if (dashboard.medications.length === 0) {
      lines.push('- Sin medicamentos registrados.');
    } else {
      for (const m of dashboard.medications) {
        const medAudit = auditByMedId.get(m.medication_id);
        const times = m.as_needed
          ? 'Solo si hay dolor (a demanda)'
          : m.schedule_times.map((t) => formatHumanTime(t)).join(', ');
        const estado =
          m.review_status === 'PENDING_REVIEW'
            ? 'EN PAUSA POR SEGURIDAD'
            : m.as_needed
              ? 'A demanda'
              : 'Activo';
        lines.push(
          `- ${m.name} (${m.dosage}) | ${times}${m.duration_days ? ` (${m.duration_days} días)` : ''} | ${m.doctor_name || 'Sin indicar'} (${m.specialty || 'Sin indicar'}) | [${estado}]${medAudit ? ` — Para qué sirve: ${medAudit.purpose_easy_read}` : ''}`,
        );
      }
    }

    if (clinicalAudit?.findings.length || dashboard.interaction_alerts.length) {
      lines.push('', 'PUNTOS IMPORTANTES PARA REVISAR EN CONSULTA:');
      for (const f of clinicalAudit?.findings || []) {
        lines.push(`- ${f.title}: ${f.explanation} (${f.source_citation})`);
      }
      for (const a of dashboard.interaction_alerts) {
        lines.push(`- Cruce ${a.specialty_a} x ${a.specialty_b} (${a.title}): ${a.easy_explanation}`);
      }
    }

    if (recentQuestions.length > 0) {
      lines.push('', 'PREGUNTAS DE LA FAMILIA:');
      recentQuestions.forEach((q) => lines.push(`- ${q}`));
    }

    lines.push('', dashboard.disclaimer);
    return lines.join('\n');
  };

  const handleCopySummary = async () => {
    const text = buildPlainTextSummary();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 3500);
  };

  const generatedNow = formatDateTime(new Date().toISOString());

  return (
    <section
      id="doctor-sheet-section"
      className="card stack-md doctor-sheet"
      aria-labelledby="doctor-sheet-heading"
    >
      <div className="page-title-row no-print" style={{ alignItems: 'center' }}>
        <div>
          <h2 id="doctor-sheet-heading" style={{ margin: 0 }}>
            Hoja para el médico
          </h2>
          <p className="field-hint easy-read-copy" style={{ margin: '0.25rem 0 0' }}>
            Resumen limpio de una hoja para llevar a consulta, guardar en PDF o enviar por mensaje al doctor.
          </p>
        </div>
        <div className="row-wrap">
          <button type="button" className="btn" onClick={() => void handleCopySummary()}>
            {copied ? <CheckCircle2 size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            <span>{copied ? 'Copiado para compartir' : 'Copiar resumen (texto)'}</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <Printer size={18} aria-hidden="true" />
            <span>Imprimir / Guardar PDF</span>
          </button>
        </div>
      </div>

      <div className="visually-hidden" aria-live="polite">
        {copied ? 'Resumen copiado al portapapeles para compartir con el médico.' : ''}
      </div>

      <div className="doctor-sheet-paper stack-md">
        <header className="doctor-sheet-header">
          <div>
            <h3 style={{ margin: 0 }}>Tomasita — Hoja de medicación para consulta médica</h3>
            <p style={{ margin: '0.3rem 0 0' }}>
              <strong>Paciente:</strong> {dashboard.patient.patient_name} ({dashboard.patient.patient_age_label}) ·{' '}
              <strong>Familiar:</strong> {dashboard.patient.caregiver_name} ({dashboard.patient.caregiver_phone})
            </p>
          </div>
          <span className="field-hint">Emitido: {generatedNow}</span>
        </header>

        <div className="doctor-sheet-kpis">
          <div>
            <strong>Tomas confirmadas hoy:</strong> {dashboard.summary.confirmed_doses} de{' '}
            {dashboard.summary.total_doses}
          </div>
          <div>
            <strong>Solicitudes de ayuda:</strong> {dashboard.summary.escalated_doses}
          </div>
          <div>
            <strong>Alertas detectadas:</strong> {totalAlertsCount} ({criticalCount} grave
            {criticalCount === 1 ? '' : 's'})
          </div>
          <div>
            <strong>Índice de seguridad:</strong> {safetyScore}/100
          </div>
        </div>

        <div className="stack-sm">
          <h4 style={{ margin: 0 }}>Medicamentos actuales ({dashboard.medications.length})</h4>
          {dashboard.medications.length === 0 ? (
            <p className="field-hint" style={{ margin: 0 }}>
              No hay medicamentos registrados todavía.
            </p>
          ) : (
            <div className="table-scroll">
              <table className="doctor-sheet-table">
                <thead>
                  <tr>
                    <th scope="col">Medicamento y dosis</th>
                    <th scope="col">Horarios</th>
                    <th scope="col">Médico / Especialidad</th>
                    <th scope="col">Para qué sirve</th>
                    <th scope="col">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.medications.map((m) => {
                    const medAudit = auditByMedId.get(m.medication_id);
                    const times = m.as_needed
                      ? 'Solo si hay dolor (a demanda)'
                      : m.schedule_times.map((t) => formatHumanTime(t)).join(', ');
                    const estado =
                      m.review_status === 'PENDING_REVIEW'
                        ? 'En pausa por seguridad'
                        : m.as_needed
                          ? 'A demanda'
                          : 'Activo';
                    return (
                      <tr key={m.medication_id}>
                        <td>
                          <strong>{m.name}</strong> ({m.dosage})
                          {m.duration_days ? ` · ${m.duration_days} días` : ''}
                        </td>
                        <td>{times || 'Pendiente'}</td>
                        <td>
                          {m.doctor_name || 'Sin indicar'}
                          {m.specialty ? ` · ${m.specialty}` : ''}
                        </td>
                        <td>{medAudit?.purpose_easy_read || m.instructions_easy}</td>
                        <td>
                          <strong>{estado}</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="stack-sm">
          <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            {totalAlertsCount > 0 && <ShieldAlert size={17} aria-hidden="true" />}
            <span>Puntos y alertas para revisar en consulta</span>
          </h4>
          {totalAlertsCount === 0 ? (
            <p className="field-hint" style={{ margin: 0 }}>
              Sin alertas de dosis ni cruces entre recetas en el plan actual.
            </p>
          ) : (
            <ul style={{ margin: 0, paddingInlineStart: '1.25rem' }}>
              {(clinicalAudit?.findings || []).map((f) => (
                <li key={f.finding_id} style={{ marginBottom: '0.35rem' }}>
                  <strong>{f.title}:</strong> {f.explanation} <em>Qué hacer:</em> {f.recommended_action} (
                  {f.source_citation})
                </li>
              ))}
              {dashboard.interaction_alerts.map((a) => (
                <li key={a.alert_id} style={{ marginBottom: '0.35rem' }}>
                  <strong>
                    Cruce {a.specialty_a || 'Receta'} × {a.specialty_b || 'Receta'} ({a.title}):
                  </strong>{' '}
                  {a.easy_explanation} <em>Qué hacer:</em> {a.recommended_action}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid-2">
          <div className="stack-sm">
            <h4 style={{ margin: 0 }}>Registro de tomas de hoy</h4>
            {dashboard.doses.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Sin tomas programadas.
              </p>
            ) : (
              <ul style={{ margin: 0, paddingInlineStart: '1.2rem' }}>
                {dashboard.doses.map((d) => (
                  <li key={d.dose_id}>
                    <strong>{d.medication_name}</strong> ({d.as_needed ? 'a demanda' : formatHumanTime(d.scheduled_time)}
                    ):{' '}
                    {d.status === 'CONFIRMED'
                      ? `Tomada (${d.confirmed_by || 'Familiar'}${d.confirmed_at ? `, ${formatDateTime(d.confirmed_at)}` : ''})`
                      : d.status === 'ON_HOLD'
                        ? 'En pausa por alerta'
                        : d.status === 'AS_NEEDED'
                          ? 'Sin registrar'
                          : 'Pendiente'}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="stack-sm">
            <h4 style={{ margin: 0 }}>Últimas cajas verificadas</h4>
            {orderedVerifications.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Sin verificaciones visuales recientes.
              </p>
            ) : (
              <ul style={{ margin: 0, paddingInlineStart: '1.2rem' }}>
                {orderedVerifications.map((v) => (
                  <li key={v.verification_id}>
                    {formatDateTime(v.created_at)} — Esperado {v.expected_medication} · Detectado{' '}
                    {v.detected_medication} (
                    {v.verdict === 'MATCH'
                      ? 'Correcta'
                      : v.verdict === 'MISMATCH'
                        ? 'Equivocada'
                        : v.verdict === 'DOSE_UNCONFIRMED'
                          ? 'Dosis sin confirmar'
                          : 'Sin caja'}
                    )
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="stack-sm">
          <h4 style={{ margin: 0 }}>Preguntas y notas para el médico</h4>
          {recentQuestions.length > 0 && (
            <ul style={{ margin: 0, paddingInlineStart: '1.2rem' }}>
              {recentQuestions.map((q, i) => (
                <li key={`${q}-${i}`}>{q}</li>
              ))}
            </ul>
          )}
          <div className="doctor-notes-lines" aria-hidden="true">
            <div />
            <div />
          </div>
        </div>

        <p className="field-hint" style={{ margin: 0 }}>
          {dashboard.disclaimer}
        </p>
      </div>
    </section>
  );
};
