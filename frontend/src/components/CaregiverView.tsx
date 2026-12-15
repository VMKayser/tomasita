import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpenCheck,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileText,
  PhoneCall,
  Plus,
  Printer,
  RotateCcw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  DashboardData,
  DoseEvent,
  Medication,
  MedicationAuditItem,
  PatientLanguage,
  PrescriptionPreviewResponse,
  PrescriptionSampleId,
  PreviewMedicationDraft,
  RagAskResponse,
} from '../types';
import { formatDateTime, formatHumanTime } from '../utils/formatters';
import { compressImageFileToDataUrl } from '../utils/imageResize';
import { getBoxSwatchClass } from '../utils/pillColors';
import { ArchitecturePanel } from './ArchitecturePanel';
import { CaregiverDialogs } from './CaregiverDialogs';
import { DoctorSheet } from './DoctorSheet';

type CaregiverTab = 'prescriptions' | 'rag' | 'schedule' | 'history' | 'architecture';

interface CaregiverViewProps {
  dashboard: DashboardData;
  onPreviewPrescription: (payload: {
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
  }) => Promise<PrescriptionPreviewResponse>;
  onAnalyzePrescription: (payload: {
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
    confirmed_review?: boolean;
    medications_override?: PreviewMedicationDraft[];
  }) => Promise<void>;
  onCreateMedication: (payload: {
    name: string;
    active_ingredient?: string;
    dosage: string;
    schedule_times?: string[];
    as_needed?: boolean;
    packaging_description?: string;
    doctor_name?: string;
    specialty?: string;
    instructions_easy?: string;
    take_with_food?: boolean;
  }) => Promise<void>;
  onDeleteMedication: (medicationId: string) => Promise<void>;
  onApproveMedication: (
    medicationId: string,
    details?: {
      schedule_times?: string[];
      packaging_description?: string;
      doctor_name?: string;
      specialty?: string;
      as_needed?: boolean;
    },
  ) => Promise<void>;
  onRescheduleDose: (doseId: string, scheduledTime: string) => Promise<void>;
  onConfirmDose: (doseId: string) => Promise<void>;
  onUndoConfirmDose: (doseId: string) => Promise<void>;
  onTriggerCall: (doseId: string, waitSeconds: number) => Promise<void>;
  onOpenVerifier: (dose: DoseEvent | null) => void;
  onUpdateSettings: (payload: {
    patient_name: string;
    caregiver_name: string;
    caregiver_email: string;
    caregiver_phone: string;
    demo_wait_seconds: number;
    patient_language: PatientLanguage;
  }) => Promise<void>;
  onAcknowledgeAlerts: () => Promise<void>;
  onLoadScenario: () => Promise<void>;
  onAskClinicalRag: (question: string) => Promise<RagAskResponse>;
  onSpeakText: (text: string, language?: PatientLanguage) => Promise<void>;
  busy: boolean;
}

const RX_SAMPLES: {
  id: PrescriptionSampleId;
  title: string;
  specialtyMatch: string;
  doctor: string;
  img: string;
  note: string;
}[] = [
  {
    id: 'cardiologia',
    title: '1. Cardiología',
    specialtyMatch: 'cardiolog',
    doctor: 'Dr. Carlos Mendoza (Losartán + Aspirina)',
    img: '/samples/receta-cardiologia.png',
    note: 'Tomas a las 8:00 de la mañana y 2:00 de la tarde',
  },
  {
    id: 'endocrinologia',
    title: '2. Endocrinología',
    specialtyMatch: 'endocrinolog',
    doctor: 'Dra. Elena Vargas (Metformina 850 mg)',
    img: '/samples/receta-endocrinologia.png',
    note: 'Tomas a las 8:00 de la mañana y 8:00 de la noche',
  },
  {
    id: 'traumatologia',
    title: '3. Traumatología',
    specialtyMatch: 'traumatolog',
    doctor: 'Dr. Javier Morales (Ibuprofeno 400 mg)',
    img: '/samples/receta-traumatologia.png',
    note: 'Dispara 2 alertas con Cardiología',
  },
  {
    id: 'negligencia',
    title: '4. Receta de alto riesgo (ejemplo para prueba)',
    specialtyMatch: 'urgencias',
    doctor: 'Ejemplo de dosis alta (Ibuprofeno 800 mg c/6h + Diazepam 10 mg)',
    img: '/samples/receta-riesgo-negligencia.png',
    note: 'Queda en pausa para revisión de seguridad',
  },
];

const TABS: { id: CaregiverTab; label: string }[] = [
  { id: 'prescriptions', label: 'Recetas y plan' },
  { id: 'rag', label: 'Revisión de seguridad' },
  { id: 'schedule', label: 'Tomas y llamadas' },
  { id: 'history', label: 'Historial y hoja médica' },
  { id: 'architecture', label: 'Arquitectura técnica (AWS)' },
];

const QUICK_QUESTIONS = [
  'Mi mamá se olvidó la pastilla de la presión en la mañana, ¿se la doy ahora?',
  '¿Para qué sirve cada medicina del plan?',
  '¿Por qué son riesgosos el Ibuprofeno o el Diazepam a los 74 años?',
];

function doseStatusLabel(status: DoseEvent['status']): { text: string; badgeClass: string } {
  switch (status) {
    case 'CONFIRMED':
      return { text: '✔ Confirmada', badgeClass: 'badge-ok' };
    case 'RINGING':
      return { text: '📞 Llamando al paciente', badgeClass: 'badge-warn' };
    case 'ESCALATED':
      return { text: '⚠ Sin respuesta — familia avisada', badgeClass: 'badge-danger' };
    case 'HELP_REQUESTED':
      return { text: '🆘 Pidió ayuda — familia avisada', badgeClass: 'badge-danger' };
    case 'ON_HOLD':
      return { text: '⏸ En pausa: falta aprobación', badgeClass: 'badge-danger' };
    case 'AS_NEEDED':
      return { text: 'Solo si hay dolor', badgeClass: '' };
    default:
      return { text: 'Programada', badgeClass: '' };
  }
}

export const CaregiverView: React.FC<CaregiverViewProps> = ({
  dashboard,
  onPreviewPrescription,
  onAnalyzePrescription,
  onCreateMedication,
  onDeleteMedication,
  onApproveMedication,
  onRescheduleDose,
  onConfirmDose,
  onUndoConfirmDose,
  onTriggerCall,
  onOpenVerifier,
  onUpdateSettings,
  onAcknowledgeAlerts,
  onLoadScenario,
  onAskClinicalRag,
  onSpeakText,
  busy,
}) => {
  const settingsDialogRef = useRef<HTMLDialogElement | null>(null);
  const addMedDialogRef = useRef<HTMLDialogElement | null>(null);
  const deleteMedDialogRef = useRef<HTMLDialogElement | null>(null);
  const reviewRxDialogRef = useRef<HTMLDialogElement | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<CaregiverTab, HTMLButtonElement | null>>({
    prescriptions: null,
    rag: null,
    schedule: null,
    history: null,
    architecture: null,
  });

  const [activeTab, setActiveTab] = useState<CaregiverTab>(() => {
    if (typeof window !== 'undefined') {
      const requested = new URLSearchParams(window.location.search).get('tab');
      if (
        requested === 'prescriptions' ||
        requested === 'rag' ||
        requested === 'schedule' ||
        requested === 'history' ||
        requested === 'architecture'
      ) {
        return requested;
      }
    }
    return 'prescriptions';
  });

  const [waitSeconds, setWaitSeconds] = useState<number>(dashboard.patient.demo_wait_seconds || 25);
  const [manualText, setManualText] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string>('/samples/receta-cardiologia.png');
  const [previewCaption, setPreviewCaption] = useState<string>('Receta de ejemplo: Cardiología');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});
  const [pendingDeleteMed, setPendingDeleteMed] = useState<Medication | null>(null);
  const [ragQuestion, setRagQuestion] = useState('');
  const [ragHistory, setRagHistory] = useState<RagAskResponse[]>([]);

  // Campos inline para completar datos faltantes al aprobar un medicamento retenido
  const [holdTimeDrafts, setHoldTimeDrafts] = useState<Record<string, string>>({});
  const [holdBoxDrafts, setHoldBoxDrafts] = useState<Record<string, string>>({});
  const [holdErrors, setHoldErrors] = useState<Record<string, string>>({});

  // Revisión previa antes de guardar receta pegada o subida
  const [rxPreview, setRxPreview] = useState<PrescriptionPreviewResponse | null>(null);
  const [pendingRxSource, setPendingRxSource] = useState<{
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
  } | null>(null);

  useEffect(() => {
    setWaitSeconds(dashboard.patient.demo_wait_seconds || 25);
  }, [dashboard.patient.demo_wait_seconds]);

  useEffect(() => {
    const setupReset = (dialog: HTMLDialogElement | null, afterClose?: () => void) => {
      if (!dialog) return undefined;
      const handler = () => {
        dialog.returnValue = '';
        afterClose?.();
      };
      dialog.addEventListener('close', handler);
      return () => dialog.removeEventListener('close', handler);
    };
    const clean1 = setupReset(settingsDialogRef.current);
    const clean2 = setupReset(addMedDialogRef.current);
    const clean3 = setupReset(deleteMedDialogRef.current, () => setPendingDeleteMed(null));
    const clean4 = setupReset(reviewRxDialogRef.current, () => {
      setRxPreview(null);
      setPendingRxSource(null);
    });
    return () => {
      clean1?.();
      clean2?.();
      clean3?.();
      clean4?.();
    };
  }, []);

  const navigateToTab = (tab: CaregiverTab) => {
    setActiveTab(tab);
    window.requestAnimationFrame(() => {
      tabListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      tabRefs.current[tab]?.focus({ preventScroll: true });
    });
  };

  const openPrescriptionPreview = async (payload: {
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
  }) => {
    const preview = await onPreviewPrescription(payload);
    setPendingRxSource(payload);
    setRxPreview(preview);
    reviewRxDialogRef.current?.showModal();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const compressedDataUrl = await compressImageFileToDataUrl(file, 1280, 0.85);
      setPreviewUrl(compressedDataUrl);
      setPreviewCaption(`Receta subida: ${file.name}`);
      await openPrescriptionPreview({
        image_base64: compressedDataUrl,
        filename: file.name,
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualText.trim();
    if (!clean) return;
    await openPrescriptionPreview({ manual_text: clean });
    setManualText('');
  };

  const handleConfirmPreview = async (
    medsOverride: PreviewMedicationDraft[],
    doctorOverride: string,
  ) => {
    if (!pendingRxSource) return;
    const enriched = medsOverride.map((m) => ({
      ...m,
      doctor_name: doctorOverride || m.doctor_name || '',
    }));
    await onAnalyzePrescription({
      ...pendingRxSource,
      confirmed_review: true,
      medications_override: enriched,
    });
  };

  const handleApproveHeldMed = async (med: Medication) => {
    const needsTime =
      !med.as_needed &&
      (med.missing_fields?.includes('horario exacto') || med.schedule_times.length === 0);
    const needsBox =
      med.missing_fields?.includes('empaque o color de caja') ||
      med.packaging_description.startsWith('Sin indicar');

    const typedTime = (holdTimeDrafts[med.medication_id] || '').trim();
    const typedBox = (holdBoxDrafts[med.medication_id] || '').trim();

    if (needsTime && !typedTime) {
      setHoldErrors((prev) => ({
        ...prev,
        [med.medication_id]: 'Elija primero el horario en el selector de hora antes de aprobar.',
      }));
      return;
    }
    if (needsBox && !typedBox) {
      setHoldErrors((prev) => ({
        ...prev,
        [med.medication_id]: 'Indique el color o descripción de la caja antes de aprobar.',
      }));
      return;
    }

    setHoldErrors((prev) => ({ ...prev, [med.medication_id]: '' }));
    await onApproveMedication(med.medication_id, {
      ...(typedTime ? { schedule_times: [typedTime] } : {}),
      ...(typedBox ? { packaging_description: typedBox } : {}),
    });
  };

  const openDeleteConfirm = (med: Medication) => {
    setPendingDeleteMed(med);
    deleteMedDialogRef.current?.showModal();
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteMed) return;
    const targetId = pendingDeleteMed.medication_id;
    deleteMedDialogRef.current?.close();
    await onDeleteMedication(targetId);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;
    else return;

    e.preventDefault();
    const target = TABS[nextIdx];
    setActiveTab(target.id);
    tabRefs.current[target.id]?.focus();
  };

  const clinicalAudit = dashboard.clinical_audit;
  const auditByMedId = useMemo(
    () =>
      new Map<string, MedicationAuditItem>(
        (clinicalAudit?.medication_audits || []).map((item) => [item.medication_id, item]),
      ),
    [clinicalAudit],
  );

  // Orden cronológico consistente (más reciente arriba)
  const orderedPrescriptions = useMemo(
    () => [...dashboard.prescriptions].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [dashboard.prescriptions],
  );
  const orderedVerifications = useMemo(
    () => [...dashboard.verifications].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [dashboard.verifications],
  );

  const handleRunRagQuery = async (questionText: string) => {
    const clean = questionText.trim();
    if (!clean) return;
    setRagQuestion('');
    const res = await onAskClinicalRag(clean);
    setRagHistory((prev) => [res, ...prev.slice(0, 4)]);
  };

  // Un solo conteo de alertas, compartido en KPI, cinta superior, pestaña, revisión y reporte
  const totalAlertsCount =
    dashboard.summary.total_safety_alerts ??
    ((clinicalAudit?.findings.length || 0) + dashboard.interaction_alerts.length);
  const criticalCount = clinicalAudit?.critical_count || 0;
  const safetyScore = clinicalAudit?.safety_score ?? 100;
  // Nunca verde si hay alertas o si el puntaje bajó de 85
  const scoreTone =
    criticalCount > 0 || safetyScore < 60
      ? 'danger'
      : totalAlertsCount > 0 || safetyScore < 85
        ? 'warn'
        : 'ok';

  const pendingMeds = dashboard.medications.filter((m) => m.review_status === 'PENDING_REVIEW');
  const hasUrgentSummary =
    dashboard.summary.unread_caregiver_alerts > 0 || totalAlertsCount > 0;

  return (
    <div className="stack-md">
      {/* Título único del panel del cuidador */}
      <div className="page-title-row no-print">
        <div>
          <h1 id="main-content" tabIndex={-1} className="page-h1">
            Panel del cuidador
          </h1>
          <p className="field-hint" style={{ margin: '0.3rem 0 0' }}>
            Paciente: <strong>{dashboard.patient.patient_name}</strong> ({dashboard.patient.patient_age_label}) ·
            Familiar a cargo: <strong>{dashboard.patient.caregiver_name}</strong>
          </p>
        </div>

        <div className="row-wrap no-print">
          <button
            type="button"
            className="btn"
            onClick={() => addMedDialogRef.current?.showModal()}
            disabled={busy}
          >
            <Plus size={18} aria-hidden="true" />
            <span>Agregar medicamento</span>
          </button>

          <button type="button" className="btn" onClick={() => settingsDialogRef.current?.showModal()}>
            <Settings size={18} aria-hidden="true" />
            <span>Configurar avisos</span>
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => {
              setActiveTab('history');
              window.requestAnimationFrame(() => {
                document.getElementById('doctor-sheet-section')?.scrollIntoView({ behavior: 'smooth' });
              });
            }}
          >
            <Printer size={18} aria-hidden="true" />
            <span>Hoja para el médico</span>
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpenVerifier(dashboard.next_dose)}
            disabled={busy}
          >
            <Camera size={18} aria-hidden="true" />
            <span>Verificar caja con cámara</span>
          </button>
        </div>
      </div>

      {/* Indicadores principales del día */}
      <section className="kpi-grid no-print" aria-label="Resumen del día">
        <button
          type="button"
          className="kpi-card kpi-card-btn"
          onClick={() => navigateToTab('prescriptions')}
        >
          <span className="kpi-icon" aria-hidden="true">
            <ClipboardList size={22} />
          </span>
          <div>
            <span className="kpi-value">{dashboard.summary.total_prescriptions}</span>
            <span className="kpi-label">Recetas integradas</span>
          </div>
        </button>

        <button type="button" className="kpi-card kpi-card-btn" onClick={() => navigateToTab('rag')}>
          <span
            className={`kpi-icon ${
              scoreTone === 'danger' ? 'kpi-icon-danger' : scoreTone === 'warn' ? 'kpi-icon-warn' : 'kpi-icon-ok'
            }`}
            aria-hidden="true"
          >
            {scoreTone === 'ok' ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
          </span>
          <div>
            <span className="kpi-value">{safetyScore}/100</span>
            <span className="kpi-label">
              Seguridad {totalAlertsCount > 0 ? `(${totalAlertsCount} alerta${totalAlertsCount === 1 ? '' : 's'})` : '✓'}
            </span>
          </div>
        </button>

        <button
          type="button"
          className="kpi-card kpi-card-btn"
          onClick={() => navigateToTab('schedule')}
        >
          <span className="kpi-icon kpi-icon-ok" aria-hidden="true">
            <CheckCircle2 size={22} />
          </span>
          <div>
            <span className="kpi-value">
              {dashboard.summary.confirmed_doses}/{dashboard.summary.total_doses}
            </span>
            <span className="kpi-label">Tomas confirmadas hoy</span>
          </div>
        </button>

        <button
          type="button"
          className="kpi-card kpi-card-btn"
          onClick={() => navigateToTab('history')}
        >
          <span className="kpi-icon" aria-hidden="true">
            <Camera size={22} />
          </span>
          <div>
            <span className="kpi-value">{dashboard.verifications.length}</span>
            <span className="kpi-label">Fotos verificadas</span>
          </div>
        </button>
      </section>

      {/* Medicamentos en pausa: requieren revisión o datos antes de programar llamadas */}
      {pendingMeds.length > 0 && (
        <section className="card stack-sm pending-review-card no-print" aria-labelledby="pending-review-heading">
          <h2 id="pending-review-heading" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <ShieldAlert size={22} aria-hidden="true" />
            <span>
              {pendingMeds.length === 1
                ? '1 medicamento en pausa: necesita su revisión'
                : `${pendingMeds.length} medicamentos en pausa: necesitan su revisión`}
            </span>
          </h2>
          <p className="field-hint" style={{ margin: 0 }}>
            No se programan horarios ni se llama a {dashboard.patient.patient_name.split('(')[0].trim()} para tomarlos
            hasta que usted los revise y apruebe. Consulte con el médico si hay riesgos graves.
          </p>
          <ul className="pending-review-list">
            {pendingMeds.map((med) => {
              const needsTime =
                !med.as_needed &&
                (med.missing_fields?.includes('horario exacto') || med.schedule_times.length === 0);
              const needsBox =
                med.missing_fields?.includes('empaque o color de caja') ||
                med.packaging_description.startsWith('Sin indicar');
              return (
                <li key={med.medication_id} className="pending-review-item">
                  <div className="stack-sm" style={{ gap: '0.35rem', flex: 1, minInlineSize: '15rem' }}>
                    <strong>{med.name}</strong>
                    <ul className="field-hint" style={{ margin: 0, paddingInlineStart: '1.1rem' }}>
                      {(med.review_reasons || []).map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                    {(needsTime || needsBox) && (
                      <div className="row-wrap no-print" style={{ marginTop: '0.25rem' }}>
                        {needsTime && (
                          <label className="row-wrap" style={{ gap: '0.35rem' }}>
                            <span className="field-hint">Horario:</span>
                            <input
                              type="time"
                              className="field-input"
                              style={{ width: 'auto' }}
                              value={holdTimeDrafts[med.medication_id] || ''}
                              onChange={(e) =>
                                setHoldTimeDrafts((prev) => ({ ...prev, [med.medication_id]: e.target.value }))
                              }
                            />
                          </label>
                        )}
                        {needsBox && (
                          <label className="row-wrap" style={{ gap: '0.35rem' }}>
                            <span className="field-hint">Caja:</span>
                            <input
                              type="text"
                              className="field-input"
                              style={{ width: 'auto', minInlineSize: '12rem' }}
                              placeholder="Color o descripción"
                              value={holdBoxDrafts[med.medication_id] || ''}
                              onChange={(e) =>
                                setHoldBoxDrafts((prev) => ({ ...prev, [med.medication_id]: e.target.value }))
                              }
                            />
                          </label>
                        )}
                      </div>
                    )}
                    {holdErrors[med.medication_id] && (
                      <p className="field-error" role="alert">
                        {holdErrors[med.medication_id]}
                      </p>
                    )}
                  </div>
                  <div className="row-wrap no-print">
                    <button
                      type="button"
                      className="btn btn-compact"
                      disabled={busy}
                      onClick={() => openDeleteConfirm(med)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      <span>No darlo (suspender)</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-compact"
                      disabled={busy}
                      onClick={() => void handleApproveHeldMed(med)}
                    >
                      <CheckCircle2 size={16} aria-hidden="true" />
                      <span>Aprobar y programar</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Resumen prioritario de alertas */}
      {hasUrgentSummary && (
        <div
          className={`alert-strip no-print ${
            dashboard.summary.unread_caregiver_alerts > 0 || criticalCount > 0 ? 'alert-strip-danger' : ''
          }`}
          role="region"
          aria-label="Resumen prioritario de alertas"
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flex: 1, minInlineSize: '15rem' }}>
            <ShieldAlert size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
            <div>
              <strong>
                {totalAlertsCount > 0
                  ? `${totalAlertsCount} alerta${totalAlertsCount === 1 ? '' : 's'} de seguridad` +
                    (criticalCount > 0 ? ` (${criticalCount} grave${criticalCount === 1 ? '' : 's'})` : '')
                  : 'Avisos pendientes de atender'}
                {dashboard.summary.unread_caregiver_alerts > 0
                  ? ` · ${dashboard.summary.unread_caregiver_alerts} aviso(s) urgente(s)`
                  : ''}
              </strong>
              <div className="field-hint" style={{ color: 'inherit', opacity: 0.94 }}>
                {criticalCount > 0
                  ? clinicalAudit?.findings.find((f) => f.severity === 'CRITICAL')?.title
                  : dashboard.caregiver_alerts.find((a) => !a.acknowledged)?.title ||
                    dashboard.interaction_alerts[0]?.title}
              </div>
            </div>
          </div>

          <div className="row-wrap no-print">
            {totalAlertsCount > 0 && (
              <button type="button" className="btn btn-danger btn-compact" onClick={() => navigateToTab('rag')}>
                <BookOpenCheck size={16} aria-hidden="true" />
                <span>Ver revisión de seguridad</span>
              </button>
            )}
            {dashboard.summary.unread_caregiver_alerts > 0 && (
              <button
                type="button"
                className="btn btn-compact"
                disabled={busy}
                onClick={() => void onAcknowledgeAlerts()}
              >
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>Marcar avisos atendidos</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Avisos urgentes al familiar */}
      {dashboard.summary.unread_caregiver_alerts > 0 && (
        <section className="card stack-sm no-print" aria-labelledby="caregiver-alerts-heading">
          <h2 id="caregiver-alerts-heading" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Bell size={20} aria-hidden="true" />
            <span>Avisos urgentes para el familiar</span>
          </h2>
          {dashboard.caregiver_alerts
            .filter((a) => !a.acknowledged)
            .map((alert) => (
              <div key={alert.caregiver_alert_id} className="banner banner-danger" role="status">
                <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
                <div className="stack-sm" style={{ flex: 1 }}>
                  <strong>
                    [{alert.alert_type === 'HELP_REQUESTED' ? 'Solicitud de ayuda' : 'Toma sin confirmar'}] {alert.title}
                  </strong>
                  <p style={{ margin: 0 }}>{alert.message}</p>
                </div>
              </div>
            ))}
        </section>
      )}

      {/* Inicio rápido cuando está vacío */}
      {dashboard.prescriptions.length === 0 && dashboard.medications.length === 0 && (
        <section className="card stack-sm no-print" aria-label="Inicio rápido de demostración">
          <div className="page-title-row" style={{ alignItems: 'center' }}>
            <div className="stack-sm">
              <h2 style={{ margin: 0 }}>Empiece con un ejemplo listo</h2>
              <p className="field-hint easy-read-copy" style={{ margin: 0 }}>
                Cargue un tratamiento completo de demostración (Cardiología, Endocrinología, 1 toma confirmada y fotos
                revisadas).
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => void onLoadScenario()} disabled={busy}>
              <Sparkles size={18} aria-hidden="true" />
              <span>Cargar ejemplo completo</span>
            </button>
          </div>
        </section>
      )}

      {/* Pestañas */}
      <div>
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="Secciones del panel del cuidador"
          className="tab-list no-print"
          style={{ scrollMarginTop: '5rem' }}
        >
          {TABS.map((tab, idx) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                className="tab-btn"
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                {tab.id === 'prescriptions' && <FileText size={18} aria-hidden="true" />}
                {tab.id === 'rag' && <BookOpenCheck size={18} aria-hidden="true" />}
                {tab.id === 'schedule' && <Clock size={18} aria-hidden="true" />}
                {tab.id === 'history' && <ClipboardCheck size={18} aria-hidden="true" />}
                {tab.id === 'architecture' && <Activity size={18} aria-hidden="true" />}
                <span>{tab.label}</span>
                {tab.id === 'rag' && totalAlertsCount > 0 && (
                  <span className={`badge ${criticalCount > 0 ? 'badge-danger' : 'badge-warn'}`}>
                    {totalAlertsCount}
                  </span>
                )}
                {tab.id === 'schedule' && dashboard.summary.total_doses > 0 && (
                  <span className="badge">{dashboard.summary.total_doses}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* PESTAÑA 1: Recetas y Plan Consolidado */}
        <div
          id="panel-prescriptions"
          role="tabpanel"
          aria-labelledby="tab-prescriptions"
          hidden={activeTab !== 'prescriptions'}
          className="stack-md no-print"
          style={{ marginTop: '1.1rem' }}
        >
          <div className="grid-2 no-print">
            <section className="card stack-md" aria-label="Subir recetas médicas">
              <div className="page-title-row" style={{ alignItems: 'center' }}>
                <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <FileText size={22} aria-hidden="true" />
                  <span>Subir o probar recetas</span>
                </h2>
                <label htmlFor="prescription-file-input" className="btn btn-primary btn-compact">
                  <Upload size={17} aria-hidden="true" />
                  <span>{uploadingPhoto ? 'Leyendo...' : 'Subir foto real'}</span>
                </label>
                <input
                  id="prescription-file-input"
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  onChange={(e) => void handleFileUpload(e)}
                />
              </div>

              <div className="stack-sm">
                {RX_SAMPLES.map((sample) => {
                  const isLoaded = orderedPrescriptions.some((rx) =>
                    rx.specialty.toLowerCase().includes(sample.specialtyMatch),
                  );
                  return (
                    <button
                      key={sample.id}
                      type="button"
                      className={`rx-sample-card ${sample.id === 'negligencia' ? 'rx-sample-card-danger' : ''}`}
                      disabled={busy}
                      onClick={() => {
                        setPreviewUrl(sample.img);
                        setPreviewCaption(sample.doctor);
                        void onAnalyzePrescription({ sample_id: sample.id });
                      }}
                    >
                      <div style={{ display: 'flex', gap: '0.7rem', alignItems: 'center' }}>
                        <img
                          src={sample.img}
                          alt=""
                          aria-hidden="true"
                          style={{
                            width: '3.2rem',
                            height: '3.8rem',
                            objectFit: 'cover',
                            borderRadius: '0.45rem',
                            border: '1px solid var(--border-card)',
                            flexShrink: 0,
                          }}
                        />
                        <div>
                          <strong style={{ display: 'block' }}>{sample.title}</strong>
                          <span className="field-hint">
                            {sample.doctor} · {sample.note}
                          </span>
                        </div>
                      </div>
                      {isLoaded && (
                        <span className="badge badge-ok" style={{ flexShrink: 0 }}>
                          <CheckCircle2 size={14} aria-hidden="true" />
                          <span>Cargada</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <details className="details-panel">
                <summary>O pegar indicaciones de receta en texto</summary>
                <form onSubmit={handleManualSubmit} className="stack-sm" style={{ marginTop: '0.75rem' }}>
                  <label htmlFor="manual-rx-text" className="field-label">
                    Texto de la receta
                  </label>
                  <textarea
                    id="manual-rx-text"
                    rows={2}
                    className="field-input"
                    placeholder="Ej: Enalapril 10 mg cada 12 horas por 30 días. Omeprazol 20 mg en ayunas"
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary" disabled={busy || !manualText.trim()}>
                    Revisar receta antes de guardar
                  </button>
                </form>
              </details>
            </section>

            <section className="card stack-sm" aria-label="Visor de recetas guardadas">
              <div className="page-title-row" style={{ alignItems: 'center' }}>
                <h2 style={{ margin: 0 }}>Visor de documento</h2>
                <span className="field-hint">{previewCaption}</span>
              </div>
              <div className="rx-preview-frame">
                <img src={previewUrl} alt="Vista previa de la receta seleccionada" decoding="async" />
              </div>
              {orderedPrescriptions.length > 0 && (
                <div className="stack-sm">
                  <strong>Recetas guardadas ({orderedPrescriptions.length}):</strong>
                  <div className="stack-sm">
                    {orderedPrescriptions.map((rx) => (
                      <button
                        key={rx.prescription_id}
                        type="button"
                        className="rx-sample-card"
                        style={{ padding: '0.6rem 0.85rem' }}
                        onClick={() => {
                          if (rx.image_url) {
                            setPreviewUrl(rx.image_url);
                            setPreviewCaption(`${rx.specialty || 'Receta'} — ${rx.doctor_name}`);
                          }
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                          {rx.image_url && (
                            <img
                              src={rx.image_url}
                              alt=""
                              aria-hidden="true"
                              style={{
                                width: '2.5rem',
                                height: '3rem',
                                objectFit: 'cover',
                                borderRadius: '0.35rem',
                                flexShrink: 0,
                              }}
                            />
                          )}
                          <div>
                            <strong>
                              {rx.specialty || 'Receta'} ({rx.doctor_name})
                            </strong>
                            <div className="field-hint">
                              {formatDateTime(rx.created_at)} · {rx.easy_read_summary}
                            </div>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          <section className="card stack-md" aria-labelledby="meds-table-heading">
            <div className="page-title-row" style={{ alignItems: 'center' }}>
              <h2 id="meds-table-heading" style={{ margin: 0 }}>
                Plan consolidado de medicamentos ({dashboard.medications.length})
              </h2>
              <div className="row-wrap no-print">
                <button type="button" className="btn btn-compact" onClick={() => navigateToTab('rag')}>
                  <BookOpenCheck size={16} aria-hidden="true" />
                  <span>Ver revisión de seguridad</span>
                </button>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => addMedDialogRef.current?.showModal()}
                  disabled={busy}
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>Nuevo medicamento</span>
                </button>
              </div>
            </div>

            {dashboard.medications.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Aún no hay medicamentos activos. Cargue una receta o agregue uno manualmente.
              </p>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="meds-table-heading"
                className="table-scroll"
              >
                <table className="med-table">
                  <caption>Lista unificada de medicamentos en lenguaje claro y estado de seguridad</caption>
                  <thead>
                    <tr>
                      <th scope="col">Medicamento y empaque</th>
                      <th scope="col">Para qué sirve y seguridad</th>
                      <th scope="col">Médico / Especialidad</th>
                      <th scope="col">Horarios</th>
                      <th scope="col">Cómo tomar</th>
                      <th scope="col" className="no-print">
                        Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.medications.map((med) => {
                      const medAudit = auditByMedId.get(med.medication_id);
                      const humanSchedules = med.as_needed
                        ? ['Solo si hay dolor (a demanda)']
                        : med.schedule_times.map((t) => formatHumanTime(t));
                      return (
                        <tr key={med.medication_id}>
                          <th scope="row">
                            <strong>{med.name}</strong>
                            {med.duration_days ? (
                              <div className="field-hint" style={{ marginTop: '0.2rem' }}>
                                Durante {med.duration_days} días
                              </div>
                            ) : null}
                            {med.review_status === 'PENDING_REVIEW' && (
                              <div style={{ marginTop: '0.35rem' }}>
                                <span className="badge badge-danger">⏸ En pausa: falta su aprobación</span>
                              </div>
                            )}
                            <div style={{ marginTop: '0.35rem' }}>
                              <span className={`pill-box-emblem ${getBoxSwatchClass(med.packaging_description)}`}>
                                <span className="pill-dot" aria-hidden="true" />
                                <span>{med.packaging_description}</span>
                              </span>
                            </div>
                          </th>
                          <td>
                            {medAudit ? (
                              <div className="stack-sm" style={{ gap: '0.35rem' }}>
                                <span
                                  className={`badge ${
                                    medAudit.validation_status === 'NEGLIGENCE_ALERT'
                                      ? 'badge-danger'
                                      : medAudit.validation_status === 'CAUTION'
                                        ? 'badge-warn'
                                        : 'badge-ok'
                                  }`}
                                >
                                  {medAudit.validation_status === 'NEGLIGENCE_ALERT'
                                    ? '🛑 Dosis de riesgo — consultar al médico'
                                    : medAudit.validation_status === 'CAUTION'
                                      ? '⚠ Precaución en mayores'
                                      : '✔ Dosis habitual válida'}
                                </span>
                                <span className="easy-read-copy">{medAudit.purpose_easy_read}</span>
                                <span className="field-hint">{medAudit.therapeutic_class}</span>
                              </div>
                            ) : (
                              <span className="field-hint">Evaluando con base médica...</span>
                            )}
                          </td>
                          <td>
                            <strong>{med.specialty || 'Sin indicar'}</strong>
                            <div className="field-hint">{med.doctor_name || 'Sin indicar'}</div>
                          </td>
                          <td>
                            <span className="badge">
                              {humanSchedules.length ? humanSchedules.join(' · ') : 'Pendiente de horario'}
                            </span>
                            <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                              {med.frequency_label}
                            </div>
                          </td>
                          <td className="easy-read-copy">{med.instructions_easy}</td>
                          <td className="no-print">
                            <button
                              type="button"
                              className="btn btn-compact"
                              aria-label={`Suspender ${med.name}`}
                              disabled={busy}
                              onClick={() => openDeleteConfirm(med)}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                              <span>Suspender</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* PESTAÑA 2: Revisión de seguridad (cero jerga AWS) */}
        <div
          id="panel-rag"
          role="tabpanel"
          aria-labelledby="tab-rag"
          hidden={activeTab !== 'rag'}
          className="stack-md no-print"
          style={{ marginTop: '1.1rem' }}
        >
          <section className="card stack-md" aria-labelledby="rag-overview-heading">
            <div className="page-title-row">
              <div>
                <h2 id="rag-overview-heading" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  {scoreTone === 'ok' ? (
                    <ShieldCheck size={24} aria-hidden="true" />
                  ) : (
                    <ShieldAlert size={24} aria-hidden="true" />
                  )}
                  <span>Revisión de seguridad: ¿Para qué sirve cada medicina y hay riesgos?</span>
                </h2>
                <p className="field-hint easy-read-copy" style={{ margin: '0.35rem 0 0' }}>
                  {clinicalAudit?.overall_summary ||
                    'Explica en lenguaje sencillo el propósito de cada medicina y revisa dosis y cruces.'}
                </p>
              </div>

              {clinicalAudit && (
                <div className="stack-sm" style={{ alignItems: 'flex-end', minInlineSize: '14rem' }}>
                  <span className={`rag-score-pill badge-${scoreTone}`}>
                    Puntaje de seguridad: {safetyScore}/100
                  </span>
                  <progress
                    className={`tomasita-progress progress-${scoreTone}`}
                    max={100}
                    value={safetyScore}
                    aria-label="Puntaje de seguridad del tratamiento"
                  />
                  <span className="field-hint">
                    Edad evaluada: {clinicalAudit.rag_metadata.patient_age_evaluated} años · {totalAlertsCount}{' '}
                    alerta{totalAlertsCount === 1 ? '' : 's'}
                  </span>
                </div>
              )}
            </div>

            {clinicalAudit && (
              <div className="row-wrap" style={{ gap: '0.5rem' }}>
                <span className="badge">
                  Base de referencia: {clinicalAudit.rag_metadata.corpus_label || 'Guías clínicas geriátricas'}
                </span>
                {clinicalAudit.rag_metadata.standards.map((std) => (
                  <span key={std} className="rag-source-chip">
                    {std}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Hallazgos unificados de seguridad */}
          {clinicalAudit && (clinicalAudit.findings.length > 0 || dashboard.interaction_alerts.length > 0) && (
            <section className="card stack-md" aria-labelledby="rag-findings-heading">
              <h3 id="rag-findings-heading" style={{ margin: 0 }}>
                Alertas detectadas ({totalAlertsCount})
              </h3>
              <div className="stack-sm">
                {clinicalAudit.findings.map((finding) => (
                  <div
                    key={finding.finding_id}
                    className={`banner ${finding.severity === 'CRITICAL' ? 'banner-danger' : 'banner-warn'}`}
                  >
                    <AlertTriangle size={21} aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.15rem' }} />
                    <div className="stack-sm" style={{ flex: 1 }}>
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <strong>
                          {finding.severity === 'CRITICAL'
                            ? 'Riesgo crítico — '
                            : finding.severity === 'HIGH'
                              ? 'Riesgo alto — '
                              : 'Precaución — '}
                          {finding.title}
                        </strong>
                        <span className="rag-source-chip">Guía {finding.citation_id}</span>
                      </div>
                      <p style={{ margin: 0 }}>{finding.explanation}</p>
                      <p style={{ margin: 0 }}>
                        <strong>Qué hacer:</strong> {finding.recommended_action}
                      </p>
                      <span className="field-hint">Fuente médica: {finding.source_citation}</span>
                    </div>
                  </div>
                ))}

                {dashboard.interaction_alerts.map((alert) => (
                  <div key={alert.alert_id} className="banner banner-warn">
                    <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.15rem' }} />
                    <div className="stack-sm" style={{ flex: 1 }}>
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <strong>Cruce entre especialidades — {alert.title}</strong>
                        <span className="rag-source-chip">
                          {alert.specialty_a || 'Receta 1'} × {alert.specialty_b || 'Receta 2'}
                        </span>
                      </div>
                      <p style={{ margin: 0 }}>{alert.easy_explanation}</p>
                      <p style={{ margin: 0 }}>
                        <strong>Qué hacer:</strong> {alert.recommended_action}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <p className="field-hint" style={{ margin: 0 }}>
                {dashboard.disclaimer}
              </p>
            </section>
          )}

          {/* Propósito de cada tratamiento */}
          <section className="card stack-md" aria-labelledby="rag-purpose-heading">
            <h3 id="rag-purpose-heading" style={{ margin: 0 }}>
              Guía clara por medicamento y dosis máxima en adulto mayor
            </h3>
            {!clinicalAudit || clinicalAudit.medication_audits.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Cargue al menos una receta para explicar para qué sirve cada medicina y revisar sus dosis.
              </p>
            ) : (
              <div className="grid-2">
                {clinicalAudit.medication_audits.map((item) => (
                  <article
                    key={item.medication_id}
                    className="card stack-sm"
                    style={{ boxShadow: 'none', background: 'var(--bg-patient)' }}
                  >
                    <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                      <strong>{item.medication_name}</strong>
                      <span
                        className={`badge ${
                          item.validation_status === 'NEGLIGENCE_ALERT'
                            ? 'badge-danger'
                            : item.validation_status === 'CAUTION'
                              ? 'badge-warn'
                              : 'badge-ok'
                        }`}
                      >
                        {item.validation_status === 'NEGLIGENCE_ALERT'
                          ? '🛑 Riesgo alto — revisar con médico'
                          : item.validation_status === 'CAUTION'
                            ? '⚠ Consultar con médico'
                            : '✔ Dosis dentro de rango'}
                      </span>
                    </div>
                    <span className="field-hint">
                      {item.therapeutic_class} · {item.specialty || 'Sin especialidad'}
                    </span>
                    <div className="rag-purpose-box">
                      <strong>¿Para qué sirve?</strong>
                      <p className="easy-read-copy" style={{ margin: '0.25rem 0 0' }}>
                        {item.purpose_easy_read}
                      </p>
                    </div>
                    <p style={{ margin: 0 }}>
                      <strong>Dosis diaria estimada:</strong>{' '}
                      {item.estimated_daily_dose_mg != null ? `${item.estimated_daily_dose_mg} mg/día` : 'Según pauta'}
                      {item.recommended_max_elderly_mg != null
                        ? ` (máx. ≥65 años: ${item.recommended_max_elderly_mg} mg/día)`
                        : ''}
                    </p>
                    <p className="field-hint" style={{ margin: 0 }}>
                      {item.validation_summary}
                    </p>
                    <span className="field-hint">
                      Fuente: {item.source_citation} ({item.citation_id})
                    </span>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Preguntas rápidas y dosis olvidadas */}
          <section className="card stack-md no-print" aria-labelledby="rag-ask-heading">
            <h3 id="rag-ask-heading" style={{ margin: 0 }}>
              Pregunte sobre este tratamiento (incluyendo dosis olvidadas)
            </h3>

            <div className="row-wrap">
              {QUICK_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  className="btn btn-compact"
                  disabled={busy}
                  onClick={() => void handleRunRagQuery(q)}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  <span>{q}</span>
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleRunRagQuery(ragQuestion);
              }}
              className="row-wrap"
            >
              <label htmlFor="rag-question-input" className="visually-hidden">
                Escriba su pregunta sobre los medicamentos
              </label>
              <input
                id="rag-question-input"
                type="text"
                className="field-input"
                style={{ flex: 1, minInlineSize: '16rem' }}
                placeholder="Ej: Mi mamá se olvidó la pastilla de la presión, ¿se la doy ahora?"
                value={ragQuestion}
                onChange={(e) => setRagQuestion(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={busy || !ragQuestion.trim()}>
                <Send size={17} aria-hidden="true" />
                <span>Preguntar</span>
              </button>
            </form>

            {ragHistory.map((ragRes, i) => (
              <div key={`${ragRes.question}-${i}`} className="transcript-box stack-sm" aria-live="polite">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <strong>Pregunta: {ragRes.question}</strong>
                  <button
                    type="button"
                    className="btn btn-compact"
                    disabled={busy}
                    onClick={() => void onSpeakText(ragRes.answer.slice(0, 620))}
                  >
                    <Volume2 size={16} aria-hidden="true" />
                    <span>Escuchar respuesta</span>
                  </button>
                </div>
                <div style={{ whiteSpace: 'pre-line', lineHeight: 1.6 }} className="easy-read-copy">
                  {ragRes.answer}
                </div>
                <div className="row-wrap">
                  {ragRes.sources.map((src) => (
                    <span key={src.doc_id} className="rag-source-chip">
                      [{src.doc_id}] {src.display_name} ({src.source_citation})
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>

        {/* PESTAÑA 3: Tomas y llamadas */}
        <div
          id="panel-schedule"
          role="tabpanel"
          aria-labelledby="tab-schedule"
          hidden={activeTab !== 'schedule'}
          className="stack-md no-print"
          style={{ marginTop: '1.1rem' }}
        >
          <section className="card stack-md" aria-labelledby="schedule-heading">
            <div className="page-title-row">
              <div>
                <h2 id="schedule-heading" style={{ margin: 0 }}>
                  Tomas del día y recordatorios automáticos
                </h2>
                <p className="field-hint easy-read-copy" style={{ margin: '0.3rem 0 0' }}>
                  Confirme una toma en nombre del familiar, cambie horarios o pruebe una llamada de recordatorio.
                </p>
              </div>

              <div className="field-group no-print">
                <label htmlFor="wait-seconds-select" className="field-label">
                  Espera antes de avisar al familiar:
                </label>
                <select
                  id="wait-seconds-select"
                  className="field-input"
                  value={waitSeconds}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setWaitSeconds(val);
                    void onUpdateSettings({
                      patient_name: dashboard.patient.patient_name,
                      caregiver_name: dashboard.patient.caregiver_name,
                      caregiver_email: dashboard.patient.caregiver_email,
                      caregiver_phone: dashboard.patient.caregiver_phone,
                      demo_wait_seconds: val,
                      patient_language: dashboard.patient.patient_language || 'es',
                    });
                  }}
                >
                  <option value={15}>15 segundos (prueba rápida)</option>
                  <option value={25}>25 segundos (prueba recomendada)</option>
                  <option value={45}>45 segundos (prueba cómoda)</option>
                  <option value={900}>15 minutos (uso real)</option>
                </select>
              </div>
            </div>

            {dashboard.doses.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Cargue al menos una receta o agregue un medicamento para ver las tomas del día.
              </p>
            ) : (
              <div className="grid-2">
                {dashboard.doses.map((dose) => {
                  const badge = doseStatusLabel(dose.status);
                  const draftTime = timeDrafts[dose.dose_id] ?? dose.scheduled_time;
                  const isAsNeeded = Boolean(dose.as_needed) || dose.status === 'AS_NEEDED';
                  const isOnHold = dose.status === 'ON_HOLD';
                  return (
                    <article
                      key={dose.dose_id}
                      className="card stack-sm"
                      style={{ boxShadow: 'none', background: 'var(--bg-patient)' }}
                    >
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <span className="badge">
                          {isAsNeeded ? 'Solo si hay dolor (a demanda)' : formatHumanTime(dose.scheduled_time)}
                        </span>
                        <span className={`badge ${badge.badgeClass}`}>{badge.text}</span>
                      </div>
                      <h3 style={{ margin: 0 }}>{dose.medication_name}</h3>
                      <div>
                        <span className={`pill-box-emblem ${getBoxSwatchClass(dose.packaging_description)}`}>
                          <span className="pill-dot" aria-hidden="true" />
                          <span>
                            {dose.dosage} · {dose.packaging_description}
                          </span>
                        </span>
                      </div>
                      {dose.status === 'CONFIRMED' && (
                        <p className="field-hint" style={{ margin: 0 }}>
                          Anotada por {dose.confirmed_by || 'Familiar'}
                          {dose.confirmed_at ? ` · ${formatDateTime(dose.confirmed_at)}` : ''}
                        </p>
                      )}
                      {dose.confirmation_transcript && (
                        <p className="field-hint" style={{ margin: 0 }}>
                          Confirmación hablada: &ldquo;{dose.confirmation_transcript}&rdquo;
                        </p>
                      )}

                      {!isAsNeeded && !isOnHold && (
                        <div className="row-wrap no-print" style={{ gap: '0.45rem' }}>
                          <label htmlFor={`reschedule-${dose.dose_id}`} className="field-hint" style={{ fontWeight: 700 }}>
                            Cambiar hora:
                          </label>
                          <input
                            id={`reschedule-${dose.dose_id}`}
                            type="time"
                            className="field-input"
                            style={{ width: 'auto' }}
                            value={draftTime}
                            onChange={(e) =>
                              setTimeDrafts((prev) => ({ ...prev, [dose.dose_id]: e.target.value }))
                            }
                          />
                          <button
                            type="button"
                            className="btn btn-compact"
                            disabled={busy || draftTime === dose.scheduled_time || !draftTime}
                            onClick={() => void onRescheduleDose(dose.dose_id, draftTime)}
                          >
                            Guardar hora
                          </button>
                        </div>
                      )}

                      <div className="row-wrap no-print" style={{ marginTop: '0.25rem' }}>
                        {dose.status === 'CONFIRMED' ? (
                          <button
                            type="button"
                            className="btn btn-compact"
                            disabled={busy}
                            onClick={() => void onUndoConfirmDose(dose.dose_id)}
                          >
                            <RotateCcw size={16} aria-hidden="true" />
                            <span>Deshacer confirmación</span>
                          </button>
                        ) : !isOnHold ? (
                          <button
                            type="button"
                            className="btn btn-success btn-compact"
                            disabled={busy}
                            onClick={() => void onConfirmDose(dose.dose_id)}
                          >
                            <CheckCircle2 size={16} aria-hidden="true" />
                            <span>{isAsNeeded ? 'Anotar toma por dolor' : 'Confirmar toma'}</span>
                          </button>
                        ) : null}

                        {!isAsNeeded && !isOnHold && (
                          <button
                            type="button"
                            className="btn btn-primary btn-compact"
                            disabled={busy}
                            onClick={() => void onTriggerCall(dose.dose_id, waitSeconds)}
                          >
                            <PhoneCall size={16} aria-hidden="true" />
                            <span>Probar llamada</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-compact"
                          disabled={busy}
                          onClick={() => onOpenVerifier(dose)}
                        >
                          <Camera size={16} aria-hidden="true" />
                          <span>Verificar caja</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* PESTAÑA 4: Historial con fotos y Reporte médico */}
        <div
          id="panel-history"
          role="tabpanel"
          aria-labelledby="tab-history"
          hidden={activeTab !== 'history'}
          className="stack-md"
          style={{ marginTop: '1.1rem' }}
        >
          <section className="card stack-md no-print" aria-labelledby="verifications-history-heading">
            <div className="page-title-row" style={{ alignItems: 'center' }}>
              <h2 id="verifications-history-heading" style={{ margin: 0 }}>
                Historial visual de cajas verificadas ({orderedVerifications.length})
              </h2>
              <button
                type="button"
                className="btn btn-primary btn-compact no-print"
                onClick={() => onOpenVerifier(dashboard.next_dose)}
                disabled={busy}
              >
                <Camera size={16} aria-hidden="true" />
                <span>Nueva verificación con foto</span>
              </button>
            </div>
            {orderedVerifications.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Aún no hay verificaciones con cámara. Pruebe &ldquo;Verificar caja con cámara&rdquo;.
              </p>
            ) : (
              <ol className="patient-timeline">
                {orderedVerifications.map((v) => (
                  <li key={v.verification_id} className="timeline-item" style={{ alignItems: 'flex-start' }}>
                    <div style={{ display: 'flex', gap: '0.85rem', alignItems: 'flex-start', flex: 1 }}>
                      {v.image_url && (
                        <img
                          src={v.image_url}
                          alt={`Foto verificada: ${v.detected_medication}`}
                          className="history-thumb"
                          decoding="async"
                        />
                      )}
                      <div className="stack-sm" style={{ gap: '0.25rem', flex: 1 }}>
                        <div className="row-wrap">
                          <span
                            className={`badge ${
                              v.verdict === 'MATCH'
                                ? 'badge-ok'
                                : v.verdict === 'MISMATCH'
                                  ? 'badge-danger'
                                  : 'badge-warn'
                            }`}
                          >
                            {v.verdict === 'MATCH'
                              ? '✔ Correcta'
                              : v.verdict === 'MISMATCH'
                                ? '✖ Caja o dosis equivocada'
                                : v.verdict === 'DOSE_UNCONFIRMED'
                                  ? '⚠ Dosis no confirmada'
                                  : '⚠ Pastilla suelta / No verificable'}
                          </span>
                          <strong>
                            Esperado: {v.expected_medication} → Detectado: {v.detected_medication}
                          </strong>
                        </div>
                        <p className="field-hint easy-read-copy" style={{ margin: 0 }}>
                          {v.easy_read_message} (Confianza: {Math.round(v.confidence * 100)}%)
                        </p>
                        <span className="field-hint">Tomada el {formatDateTime(v.created_at)}</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="card stack-md no-print" aria-labelledby="rx-gallery-heading">
            <h2 id="rx-gallery-heading" style={{ margin: 0 }}>
              Archivo de recetas ({orderedPrescriptions.length})
            </h2>
            {orderedPrescriptions.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Aún no hay recetas archivadas.
              </p>
            ) : (
              <div className="grid-2">
                {orderedPrescriptions.map((rx) => (
                  <article
                    key={rx.prescription_id}
                    className="card stack-sm"
                    style={{
                      boxShadow: 'none',
                      background: 'var(--bg-patient)',
                      display: 'flex',
                      flexDirection: 'row',
                      gap: '0.85rem',
                      alignItems: 'flex-start',
                    }}
                  >
                    {rx.image_url && (
                      <img
                        src={rx.image_url}
                        alt={`Receta ${rx.specialty || 'médica'}`}
                        className="history-thumb"
                        style={{ height: '6.5rem' }}
                        decoding="async"
                      />
                    )}
                    <div className="stack-sm" style={{ gap: '0.25rem', flex: 1 }}>
                      <strong>{rx.specialty || 'Receta médica'}</strong>
                      <span className="field-hint">
                        {rx.doctor_name} · {formatDateTime(rx.created_at)}
                      </span>
                      <p className="easy-read-copy" style={{ margin: 0 }}>
                        {rx.easy_read_summary}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <DoctorSheet
            dashboard={dashboard}
            totalAlertsCount={totalAlertsCount}
            criticalCount={criticalCount}
            safetyScore={safetyScore}
            recentQuestions={ragHistory.map((r) => r.question)}
          />
        </div>

        {/* PESTAÑA 5: Arquitectura técnica en AWS */}
        <div
          id="panel-architecture"
          role="tabpanel"
          aria-labelledby="tab-architecture"
          hidden={activeTab !== 'architecture'}
          className="no-print"
          style={{ marginTop: '1.1rem' }}
        >
          <ArchitecturePanel mode={dashboard.mode} telemetry={dashboard.telemetry} />
        </div>
      </div>

      <CaregiverDialogs
        patient={dashboard.patient}
        busy={busy}
        settingsDialogRef={settingsDialogRef}
        onSaveSettings={onUpdateSettings}
        addMedDialogRef={addMedDialogRef}
        onCreateMedication={onCreateMedication}
        deleteMedDialogRef={deleteMedDialogRef}
        pendingDeleteMed={pendingDeleteMed}
        onConfirmDelete={handleConfirmDelete}
        reviewRxDialogRef={reviewRxDialogRef}
        previewData={rxPreview}
        onConfirmPreview={handleConfirmPreview}
      />
    </div>
  );
};
