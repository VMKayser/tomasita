import React, { useEffect, useRef, useState } from 'react';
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
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  DashboardData,
  DoseEvent,
  Medication,
  MedicationAuditItem,
  PatientLanguage,
  PrescriptionSampleId,
  RagAskResponse,
} from '../types';
import { compressImageFileToDataUrl } from '../utils/imageResize';
import { getBoxSwatchClass } from '../utils/pillColors';
import { ArchitecturePanel } from './ArchitecturePanel';

type CaregiverTab = 'prescriptions' | 'rag' | 'schedule' | 'history' | 'architecture';

interface CaregiverViewProps {
  dashboard: DashboardData;
  onAnalyzePrescription: (payload: {
    sample_id?: PrescriptionSampleId;
    image_base64?: string;
    filename?: string;
    manual_text?: string;
  }) => Promise<void>;
  onCreateMedication: (payload: {
    name: string;
    active_ingredient?: string;
    dosage: string;
    schedule_times: string[];
    packaging_description: string;
    doctor_name?: string;
    specialty?: string;
    instructions_easy?: string;
    take_with_food?: boolean;
  }) => Promise<void>;
  onDeleteMedication: (medicationId: string) => Promise<void>;
  onRescheduleDose: (doseId: string, scheduledTime: string) => Promise<void>;
  onConfirmDose: (doseId: string) => Promise<void>;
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
    note: 'Tomas 08:00 y 14:00',
  },
  {
    id: 'endocrinologia',
    title: '2. Endocrinología',
    specialtyMatch: 'endocrinolog',
    doctor: 'Dra. Elena Vargas (Metformina 850 mg)',
    img: '/samples/receta-endocrinologia.png',
    note: 'Tomas 08:00 y 20:00',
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
    title: '4. Prueba Negligencia / Sobredosis (RAG)',
    specialtyMatch: 'urgencias',
    doctor: 'Dr. Demo Alerta (Ibuprofeno 800 mg c/6h + Diazepam 10 mg)',
    img: '/samples/receta-riesgo-negligencia.png',
    note: 'Audita sobredosis 3,200 mg/día y riesgo Beers',
  },
];

const TABS: { id: CaregiverTab; label: string }[] = [
  { id: 'prescriptions', label: 'Recetas y Plan' },
  { id: 'rag', label: 'Guardián RAG Clínico' },
  { id: 'schedule', label: 'Tomas y Llamadas' },
  { id: 'history', label: 'Historial con Fotos' },
  { id: 'architecture', label: 'Arquitectura AWS' },
];

const RAG_QUICK_QUESTIONS = [
  '¿Para qué sirve cada medicina del plan?',
  '¿Hay alguna sobredosis o posible negligencia en estas recetas?',
  '¿Por qué son riesgosos el Ibuprofeno o el Diazepam a los 74 años?',
];

function statusLabel(status: DoseEvent['status']): { text: string; badgeClass: string } {
  switch (status) {
    case 'CONFIRMED':
      return { text: '✔ Confirmada', badgeClass: 'badge-ok' };
    case 'RINGING':
      return { text: '📞 Llamando al paciente', badgeClass: 'badge-warn' };
    case 'ESCALATED':
      return { text: '⚠ Sin respuesta — SNS enviado', badgeClass: 'badge-danger' };
    case 'HELP_REQUESTED':
      return { text: '🆘 Pidió ayuda — SNS enviado', badgeClass: 'badge-danger' };
    default:
      return { text: 'Programada', badgeClass: '' };
  }
}

export const CaregiverView: React.FC<CaregiverViewProps> = ({
  dashboard,
  onAnalyzePrescription,
  onCreateMedication,
  onDeleteMedication,
  onRescheduleDose,
  onConfirmDose,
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
  const [previewCaption, setPreviewCaption] = useState<string>('Muestra sintética de Cardiología');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});
  const [pendingDeleteMed, setPendingDeleteMed] = useState<Medication | null>(null);
  const [ragQuestion, setRagQuestion] = useState('');
  const [ragHistory, setRagHistory] = useState<RagAskResponse[]>([]);

  // Settings form state (synced only when opening dialog so background polling never overwrites edits)
  const [patientName, setPatientName] = useState(dashboard.patient.patient_name);
  const [caregiverName, setCaregiverName] = useState(dashboard.patient.caregiver_name);
  const [caregiverEmail, setCaregiverEmail] = useState(dashboard.patient.caregiver_email);
  const [caregiverPhone, setCaregiverPhone] = useState(dashboard.patient.caregiver_phone);
  const [patientLanguage, setPatientLanguage] = useState<PatientLanguage>(
    dashboard.patient.patient_language || 'es',
  );

  // Manual medication form state
  const [newMedName, setNewMedName] = useState('');
  const [newMedDosage, setNewMedDosage] = useState('1 tableta');
  const [newMedTimes, setNewMedTimes] = useState('09:00');
  const [newMedPackaging, setNewMedPackaging] = useState('Caja azul y blanca');
  const [newMedDoctor, setNewMedDoctor] = useState('Dr. Tratante');
  const [newMedSpecialty, setNewMedSpecialty] = useState('Medicina General');
  const [newMedInstructions, setNewMedInstructions] = useState('');
  const [newMedFood, setNewMedFood] = useState(true);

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
    return () => {
      clean1?.();
      clean2?.();
      clean3?.();
    };
  }, []);

  const navigateToTab = (tab: CaregiverTab) => {
    setActiveTab(tab);
    window.requestAnimationFrame(() => {
      tabListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      tabRefs.current[tab]?.focus({ preventScroll: true });
    });
  };

  const openSettingsDialog = () => {
    setPatientName(dashboard.patient.patient_name);
    setCaregiverName(dashboard.patient.caregiver_name);
    setCaregiverEmail(dashboard.patient.caregiver_email);
    setCaregiverPhone(dashboard.patient.caregiver_phone);
    setWaitSeconds(dashboard.patient.demo_wait_seconds || 25);
    setPatientLanguage(dashboard.patient.patient_language || 'es');
    settingsDialogRef.current?.showModal();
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
      await onAnalyzePrescription({
        image_base64: compressedDataUrl,
        filename: file.name,
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualText.trim()) return;
    await onAnalyzePrescription({ manual_text: manualText.trim() });
    setManualText('');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateSettings({
      patient_name: patientName,
      caregiver_name: caregiverName,
      caregiver_email: caregiverEmail,
      caregiver_phone: caregiverPhone,
      demo_wait_seconds: waitSeconds,
      patient_language: patientLanguage,
    });
    settingsDialogRef.current?.close();
  };

  const handleCreateMedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMedName.trim()) return;
    const times = newMedTimes
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await onCreateMedication({
      name: newMedName.trim(),
      active_ingredient: newMedName.trim(),
      dosage: newMedDosage.trim() || '1 tableta',
      schedule_times: times.length > 0 ? times : ['09:00'],
      packaging_description: newMedPackaging.trim() || 'Caja original',
      doctor_name: newMedDoctor.trim() || 'Médico Tratante',
      specialty: newMedSpecialty.trim() || 'Medicina General',
      instructions_easy: newMedInstructions.trim(),
      take_with_food: newMedFood,
    });
    setNewMedName('');
    setNewMedInstructions('');
    addMedDialogRef.current?.close();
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
  const auditByMedId = new Map<string, MedicationAuditItem>(
    (clinicalAudit?.medication_audits || []).map((item) => [item.medication_id, item]),
  );

  const handleRunRagQuery = async (questionText: string) => {
    const clean = questionText.trim();
    if (!clean) return;
    setRagQuestion('');
    const res = await onAskClinicalRag(clean);
    setRagHistory((prev) => [res, ...prev.slice(0, 4)]);
  };

  const totalAlertsCount =
    (clinicalAudit?.critical_count || 0) +
    (clinicalAudit?.high_count || 0) +
    dashboard.interaction_alerts.length;

  const hasUrgentSummary =
    dashboard.summary.unread_caregiver_alerts > 0 ||
    (clinicalAudit?.critical_count || 0) > 0 ||
    dashboard.interaction_alerts.length > 0;

  return (
    <div className="stack-md">
      {/* Print-only Clinical Report Header */}
      <div className="print-only">
        <h1>Tomasita — Reporte Médico Consolidado del Paciente</h1>
        <p>
          <strong>Paciente:</strong> {dashboard.patient.patient_name} | <strong>Cuidador:</strong>{' '}
          {dashboard.patient.caregiver_name} | <strong>Fecha:</strong> {new Date().toLocaleDateString('es-MX')}
        </p>
      </div>

      {/* Header Row */}
      <div className="page-title-row">
        <div>
          <h1 id="main-content" tabIndex={-1} className="page-h1">
            Panel Familiar y Gestión de Recetas
          </h1>
          <p className="field-hint" style={{ margin: '0.3rem 0 0' }}>
            Paciente: <strong>{dashboard.patient.patient_name}</strong> ({dashboard.patient.patient_age_label}) ·
            Cuidador: <strong>{dashboard.patient.caregiver_name}</strong>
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

          <button type="button" className="btn" onClick={openSettingsDialog}>
            <Settings size={18} aria-hidden="true" />
            <span>Configurar alertas</span>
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

      {/* Interactive KPI Cards (Click jumps directly to relevant tab) */}
      <section className="kpi-grid" aria-label="Resumen clínico del día">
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

        <button
          type="button"
          className="kpi-card kpi-card-btn"
          onClick={() => navigateToTab('rag')}
        >
          <span
            className={`kpi-icon ${
              (clinicalAudit?.critical_count || 0) > 0
                ? 'kpi-icon-danger'
                : totalAlertsCount > 0
                  ? 'kpi-icon-warn'
                  : 'kpi-icon-ok'
            }`}
            aria-hidden="true"
          >
            <ShieldCheck size={22} />
          </span>
          <div>
            <span className="kpi-value">{clinicalAudit ? `${clinicalAudit.safety_score}/100` : '100/100'}</span>
            <span className="kpi-label">
              Seguridad RAG {totalAlertsCount > 0 ? `(${totalAlertsCount} alertas)` : '✓'}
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

      {/* Compact Executive Alert Strip (keeps tabs above the fold) */}
      {hasUrgentSummary && (
        <div
          className={`alert-strip ${
            dashboard.summary.unread_caregiver_alerts > 0 || (clinicalAudit?.critical_count || 0) > 0
              ? 'alert-strip-danger'
              : ''
          }`}
          role="region"
          aria-label="Resumen prioritario de alertas"
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flex: 1, minInlineSize: '15rem' }}>
            <ShieldAlert size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
            <div>
              <strong>
                {(clinicalAudit?.critical_count || 0) > 0
                  ? `${clinicalAudit?.critical_count} alerta(s) crítica(s) de sobredosis o seguridad geriátrica`
                  : `${dashboard.interaction_alerts.length} cruce(s) entre médicos detectado(s)`}
                {dashboard.summary.unread_caregiver_alerts > 0
                  ? ` · ${dashboard.summary.unread_caregiver_alerts} aviso(s) SNS al cuidador`
                  : ''}
              </strong>
              <div className="field-hint" style={{ color: 'inherit', opacity: 0.92 }}>
                {clinicalAudit?.critical_count
                  ? clinicalAudit.findings.find((f) => f.severity === 'CRITICAL')?.title
                  : dashboard.caregiver_alerts.find((a) => !a.acknowledged)?.title ||
                    dashboard.interaction_alerts[0]?.title}
              </div>
            </div>
          </div>

          <div className="row-wrap no-print">
            {((clinicalAudit?.critical_count || 0) > 0 || dashboard.interaction_alerts.length > 0) && (
              <button
                type="button"
                className="btn btn-danger btn-compact"
                onClick={() => navigateToTab('rag')}
              >
                <BookOpenCheck size={16} aria-hidden="true" />
                <span>Abrir Guardián RAG →</span>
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

      {/* Critical Unread SNS Caregiver Banner Details */}
      {dashboard.summary.unread_caregiver_alerts > 0 && (
        <section className="card stack-sm" aria-labelledby="sns-alerts-heading">
          <div className="page-title-row">
            <h2 id="sns-alerts-heading" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Bell size={20} aria-hidden="true" />
              <span>Avisos Activos al Cuidador (Amazon SNS)</span>
            </h2>
          </div>
          {dashboard.caregiver_alerts
            .filter((a) => !a.acknowledged)
            .map((alert) => (
              <div key={alert.caregiver_alert_id} className="banner banner-danger" role="status">
                <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
                <div className="stack-sm" style={{ flex: 1 }}>
                  <strong>
                    [{alert.alert_type === 'HELP_REQUESTED' ? 'SOS Paciente' : 'Toma sin confirmar'}] {alert.title}
                  </strong>
                  <p style={{ margin: 0 }}>{alert.message}</p>
                </div>
              </div>
            ))}
        </section>
      )}

      {/* Quick Start Card when empty */}
      {dashboard.prescriptions.length === 0 && dashboard.medications.length === 0 && (
        <section className="card stack-sm no-print" aria-label="Inicio rápido de demostración">
          <div className="page-title-row" style={{ alignItems: 'center' }}>
            <div className="stack-sm">
              <h2 style={{ margin: 0 }}>Empieza en 1 clic</h2>
              <p className="field-hint easy-read-copy" style={{ margin: 0 }}>
                Carga el escenario inicial (Cardiología, Endocrinología, 1 toma confirmada y 2 fotos verificadas) o
                prueba una receta de riesgo para ver al Guardián Clínico RAG en acción.
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => void onLoadScenario()} disabled={busy}>
              <Sparkles size={18} aria-hidden="true" />
              <span>Cargar escenario completo</span>
            </button>
          </div>
        </section>
      )}

      {/* Accessible Tabs */}
      <div>
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="Secciones del panel cuidador"
          className="tab-list"
          style={{ scrollMarginTop: '5.5rem' }}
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
                  <span className={`badge ${(clinicalAudit?.critical_count || 0) > 0 ? 'badge-danger' : 'badge-warn'}`}>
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

        {/* TAB 1: Prescriptions & Consolidated Medication Plan */}
        <div
          id="panel-prescriptions"
          role="tabpanel"
          aria-labelledby="tab-prescriptions"
          hidden={activeTab !== 'prescriptions'}
          className="stack-md"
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
                  <span>{uploadingPhoto ? 'Subiendo...' : 'Subir foto real'}</span>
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
                  const isLoaded = dashboard.prescriptions.some((rx) =>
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
                    placeholder="Ej: Omeprazol 20 mg, tomar 1 cápsula en ayunas 07:30 AM"
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                  />
                  <button type="submit" className="btn" disabled={busy || !manualText.trim()}>
                    Analizar texto con Bedrock y RAG
                  </button>
                </form>
              </details>
            </section>

            <section className="card stack-sm" aria-label="Visor de recetas almacenadas">
              <div className="page-title-row" style={{ alignItems: 'center' }}>
                <h2 style={{ margin: 0 }}>Visor de documento</h2>
                <span className="field-hint">{previewCaption}</span>
              </div>
              <div className="rx-preview-frame">
                <img
                  src={previewUrl}
                  alt="Vista previa de la receta médica seleccionada"
                  decoding="async"
                />
              </div>
              {dashboard.prescriptions.length > 0 && (
                <div className="stack-sm">
                  <strong>Recetas guardadas en historial ({dashboard.prescriptions.length}):</strong>
                  <div className="stack-sm">
                    {dashboard.prescriptions.map((rx) => (
                      <button
                        key={rx.prescription_id}
                        type="button"
                        className="rx-sample-card"
                        style={{ padding: '0.6rem 0.85rem' }}
                        onClick={() => {
                          if (rx.image_url) {
                            setPreviewUrl(rx.image_url);
                            setPreviewCaption(`${rx.specialty} — ${rx.doctor_name}`);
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
                              {rx.specialty} ({rx.doctor_name})
                            </strong>
                            <div className="field-hint">{rx.easy_read_summary}</div>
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
                Plan Consolidado de Medicamentos ({dashboard.medications.length})
              </h2>
              <div className="row-wrap no-print">
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => navigateToTab('rag')}
                >
                  <BookOpenCheck size={16} aria-hidden="true" />
                  <span>Ver auditoría RAG</span>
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
                Aún no hay medicamentos activos. Selecciona una receta o agrega uno manualmente.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="med-table">
                  <caption>Lista unificada de medicamentos en Lectura Fácil y validación RAG</caption>
                  <thead>
                    <tr>
                      <th scope="col">Medicamento y empaque</th>
                      <th scope="col">¿Para qué sirve? y Validación RAG</th>
                      <th scope="col">Médico / Especialidad</th>
                      <th scope="col">Horarios</th>
                      <th scope="col">Instrucción diaria</th>
                      <th scope="col" className="no-print">
                        Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.medications.map((med) => {
                      const medAudit = auditByMedId.get(med.medication_id);
                      return (
                        <tr key={med.medication_id}>
                          <td>
                            <strong>{med.name}</strong>
                            <div style={{ marginTop: '0.35rem' }}>
                              <span className={`pill-box-emblem ${getBoxSwatchClass(med.packaging_description)}`}>
                                <span className="pill-dot" aria-hidden="true" />
                                <span>{med.packaging_description}</span>
                              </span>
                            </div>
                          </td>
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
                                    ? '🛑 Riesgo sobredosis / Beers'
                                    : medAudit.validation_status === 'CAUTION'
                                      ? '⚠ Precaución geriátrica'
                                      : '✔ Uso y dosis válidos'}
                                </span>
                                <span className="easy-read-copy">{medAudit.purpose_easy_read}</span>
                                <span className="field-hint">
                                  [{medAudit.citation_id}] {medAudit.therapeutic_class}
                                </span>
                              </div>
                            ) : (
                              <span className="field-hint">Evaluando con base clínica...</span>
                            )}
                          </td>
                          <td>
                            <strong>{med.specialty}</strong>
                            <div className="field-hint">{med.doctor_name}</div>
                          </td>
                          <td>
                            <span className="badge">{med.schedule_times.join(', ')}</span>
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

        {/* TAB 2: Clinical RAG Guardian (Purpose, Interactions & Negligence Prevention) */}
        <div
          id="panel-rag"
          role="tabpanel"
          aria-labelledby="tab-rag"
          hidden={activeTab !== 'rag'}
          className="stack-md"
          style={{ marginTop: '1.1rem' }}
        >
          <section className="card stack-md" aria-labelledby="rag-overview-heading">
            <div className="page-title-row">
              <div>
                <h2 id="rag-overview-heading" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <ShieldCheck size={24} aria-hidden="true" />
                  <span>Guardián Clínico RAG: ¿Para qué sirve y es seguro?</span>
                </h2>
                <p className="field-hint easy-read-copy" style={{ margin: '0.35rem 0 0' }}>
                  {clinicalAudit?.overall_summary || 'Analiza el propósito de cada medicina y previene posibles negligencias médicas.'}
                </p>
              </div>

              {clinicalAudit && (
                <div className="stack-sm" style={{ alignItems: 'flex-end', minInlineSize: '14rem' }}>
                  <span
                    className={`rag-score-pill ${
                      clinicalAudit.overall_status === 'NEGLIGENCE_RISK_DETECTED'
                        ? 'badge-danger'
                        : clinicalAudit.overall_status === 'REVIEW_RECOMMENDED'
                          ? 'badge-warn'
                          : 'badge-ok'
                    }`}
                  >
                    Índice Clínico: {clinicalAudit.safety_score}/100
                  </span>
                  <progress
                    className="tomasita-progress"
                    max={100}
                    value={clinicalAudit.safety_score}
                    aria-label="Índice de seguridad clínica RAG"
                  />
                  <span className="field-hint">
                    Edad evaluada: {clinicalAudit.rag_metadata.patient_age_evaluated} años ·{' '}
                    {clinicalAudit.rag_metadata.documents_indexed} guías
                  </span>
                </div>
              )}
            </div>

            {clinicalAudit && (
              <div className="row-wrap" style={{ gap: '0.5rem' }}>
                <span className="badge">Base S3: {clinicalAudit.rag_metadata.corpus_source}</span>
                <span className="badge">Motor: {clinicalAudit.rag_metadata.retrieval_engine}</span>
                {clinicalAudit.rag_metadata.standards.map((std) => (
                  <span key={std} className="rag-source-chip">
                    {std}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Unified Clinical Findings + Multi-Doctor Interactions */}
          {clinicalAudit && (clinicalAudit.findings.length > 0 || dashboard.interaction_alerts.length > 0) && (
            <section className="card stack-md" aria-labelledby="rag-findings-heading">
              <h3 id="rag-findings-heading" style={{ margin: 0 }}>
                Alertas Clínicas y Prevención de Negligencias ({clinicalAudit.findings.length + dashboard.interaction_alerts.length})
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
                          [{finding.severity}] {finding.title}
                        </strong>
                        <span className="rag-source-chip">Cita: {finding.citation_id}</span>
                      </div>
                      <p style={{ margin: 0 }}>{finding.explanation}</p>
                      <p style={{ margin: 0 }}>
                        <strong>Recomendación práctica:</strong> {finding.recommended_action}
                      </p>
                      <span className="field-hint">Respaldo clínico: {finding.source_citation}</span>
                    </div>
                  </div>
                ))}

                {dashboard.interaction_alerts.map((alert) => (
                  <div key={alert.alert_id} className="banner banner-warn">
                    <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.15rem' }} />
                    <div className="stack-sm" style={{ flex: 1 }}>
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <strong>[CRUCE ENTRE MÉDICOS] {alert.title}</strong>
                        <span className="rag-source-chip">
                          {alert.specialty_a} × {alert.specialty_b}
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

          {/* Per-Medication Treatment Purpose & Geriatric Dose Ceiling */}
          <section className="card stack-md" aria-labelledby="rag-purpose-heading">
            <h3 id="rag-purpose-heading" style={{ margin: 0 }}>
              Guía de Tratamientos: Propósito en Lectura Fácil y Dosis Segura
            </h3>
            {!clinicalAudit || clinicalAudit.medication_audits.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Carga al menos una receta para explicar para qué sirve cada medicamento y auditar sus dosis.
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
                          ? '🛑 Posible negligencia / sobredosis'
                          : item.validation_status === 'CAUTION'
                            ? '⚠ Revisar con médico'
                            : '✔ Dosis y uso válidos'}
                      </span>
                    </div>
                    <span className="field-hint">
                      {item.therapeutic_class} · Indicado por {item.specialty}
                    </span>
                    <div className="rag-purpose-box">
                      <strong>¿Para qué sirve?</strong>
                      <p className="easy-read-copy" style={{ margin: '0.25rem 0 0' }}>
                        {item.purpose_easy_read}
                      </p>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.94rem' }}>
                      <strong>Dosis estimada vs tope geriátrico:</strong>{' '}
                      {item.estimated_daily_dose_mg != null ? `${item.estimated_daily_dose_mg} mg/día` : 'Según pauta'}
                      {item.recommended_max_elderly_mg != null
                        ? ` (máx. ≥65 años: ${item.recommended_max_elderly_mg} mg/día)`
                        : ''}
                    </p>
                    <p className="field-hint" style={{ margin: 0 }}>
                      {item.validation_summary}
                    </p>
                    <span className="field-hint">
                      Fuente: [{item.citation_id}] {item.source_citation}
                    </span>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Interactive Grounded RAG Q&A */}
          <section className="card stack-md no-print" aria-labelledby="rag-ask-heading">
            <h3 id="rag-ask-heading" style={{ margin: 0 }}>
              Consulta al Guardián RAG Clínico sobre estas Recetas
            </h3>

            <div className="row-wrap">
              {RAG_QUICK_QUESTIONS.map((q) => (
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
                Pregunta clínica sobre este tratamiento
              </label>
              <input
                id="rag-question-input"
                type="text"
                className="field-input"
                style={{ flex: 1, minInlineSize: '16rem' }}
                placeholder="Ej: ¿Para qué sirve el Losartán y es seguro tomar Ibuprofeno 800 mg?"
                value={ragQuestion}
                onChange={(e) => setRagQuestion(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={busy || !ragQuestion.trim()}>
                <Send size={17} aria-hidden="true" />
                <span>Consultar RAG</span>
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
                    <span>Escuchar respuesta (Polly)</span>
                  </button>
                </div>
                <span className="field-hint">Motor: {ragRes.rag_engine}</span>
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

        {/* TAB 3: Autonomous Calls & Daily Schedule */}
        <div
          id="panel-schedule"
          role="tabpanel"
          aria-labelledby="tab-schedule"
          hidden={activeTab !== 'schedule'}
          className="stack-md"
          style={{ marginTop: '1.1rem' }}
        >
          <section className="card stack-md" aria-labelledby="schedule-heading">
            <div className="page-title-row">
              <div>
                <h2 id="schedule-heading" style={{ margin: 0 }}>
                  Tomas del Día y Llamada Autónoma (EventBridge + Step Functions)
                </h2>
                <p className="field-hint easy-read-copy" style={{ margin: '0.3rem 0 0' }}>
                  Confirma una toma con 1 clic sin voz obligatoria, reprograma horarios en EventBridge Scheduler o
                  dispara una llamada autónoma con escalamiento a Amazon SNS.
                </p>
              </div>

              <div className="field-group no-print">
                <label htmlFor="wait-seconds-select" className="field-label">
                  Ventana antes de avisar a familia:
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
                  <option value={15}>15 segundos (Demo ultra rápida)</option>
                  <option value={25}>25 segundos (Demo recomendada)</option>
                  <option value={45}>45 segundos (Demo cómoda)</option>
                  <option value={900}>15 minutos (Uso real)</option>
                </select>
              </div>
            </div>

            {dashboard.doses.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Carga al menos una receta o agrega un medicamento para ver las tomas programadas.
              </p>
            ) : (
              <div className="grid-2">
                {dashboard.doses.map((dose) => {
                  const badge = statusLabel(dose.status);
                  const draftTime = timeDrafts[dose.dose_id] ?? dose.scheduled_time;
                  return (
                    <article
                      key={dose.dose_id}
                      className="card stack-sm"
                      style={{ boxShadow: 'none', background: 'var(--bg-patient)' }}
                    >
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <span className="badge">{dose.scheduled_time} hrs</span>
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
                      {dose.confirmation_transcript && (
                        <p className="field-hint" style={{ margin: 0 }}>
                          Confirmación por voz: &ldquo;{dose.confirmation_transcript}&rdquo;
                        </p>
                      )}

                      <div className="row-wrap no-print" style={{ gap: '0.45rem' }}>
                        <label htmlFor={`reschedule-${dose.dose_id}`} className="field-hint" style={{ fontWeight: 700 }}>
                          Hora:
                        </label>
                        <input
                          id={`reschedule-${dose.dose_id}`}
                          type="time"
                          className="field-input"
                          style={{ width: 'auto', minBlockSize: '2.4rem', padding: '0.3rem 0.6rem' }}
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

                      <div className="row-wrap no-print" style={{ marginTop: '0.25rem' }}>
                        {dose.status !== 'CONFIRMED' && (
                          <button
                            type="button"
                            className="btn btn-success btn-compact"
                            disabled={busy}
                            onClick={() => void onConfirmDose(dose.dose_id)}
                          >
                            <CheckCircle2 size={16} aria-hidden="true" />
                            <span>Confirmar toma</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-primary btn-compact"
                          disabled={busy}
                          onClick={() => void onTriggerCall(dose.dose_id, waitSeconds)}
                        >
                          <PhoneCall size={16} aria-hidden="true" />
                          <span>Llamar ({waitSeconds}s)</span>
                        </button>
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

        {/* TAB 4: Verification History with Real Photos & Printable Medical Report */}
        <div
          id="panel-history"
          role="tabpanel"
          aria-labelledby="tab-history"
          hidden={activeTab !== 'history'}
          className="stack-md"
          style={{ marginTop: '1.1rem' }}
        >
          <section className="card stack-md" aria-labelledby="verifications-history-heading">
            <div className="page-title-row" style={{ alignItems: 'center' }}>
              <h2 id="verifications-history-heading" style={{ margin: 0 }}>
                Historial Visual de Verificaciones con Cámara ({dashboard.verifications.length})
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
            {dashboard.verifications.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Aún no se han realizado verificaciones visuales. Prueba &ldquo;Verificar caja con cámara&rdquo;.
              </p>
            ) : (
              <ol className="patient-timeline">
                {dashboard.verifications.map((v) => (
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
                                ? '✖ Caja equivocada'
                                : '⚠ Pastilla suelta / No verificable'}
                          </span>
                          <strong>
                            Esperado: {v.expected_medication} → Detectado: {v.detected_medication}
                          </strong>
                        </div>
                        <p className="field-hint easy-read-copy" style={{ margin: 0 }}>
                          {v.easy_read_message} (Confianza: {Math.round(v.confidence * 100)}%)
                        </p>
                        <span className="field-hint">
                          Objeto S3: {v.s3_key}
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="card stack-md" aria-labelledby="rx-gallery-heading">
            <h2 id="rx-gallery-heading" style={{ margin: 0 }}>
              Archivo Fotográfico de Recetas ({dashboard.prescriptions.length})
            </h2>
            {dashboard.prescriptions.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Aún no hay recetas archivadas.
              </p>
            ) : (
              <div className="grid-2">
                {dashboard.prescriptions.map((rx) => (
                  <article
                    key={rx.prescription_id}
                    className="card stack-sm"
                    style={{ boxShadow: 'none', background: 'var(--bg-patient)', display: 'flex', flexDirection: 'row', gap: '0.85rem', alignItems: 'flex-start' }}
                  >
                    {rx.image_url && (
                      <img
                        src={rx.image_url}
                        alt={`Receta ${rx.specialty}`}
                        className="history-thumb"
                        style={{ height: '6.5rem' }}
                        decoding="async"
                      />
                    )}
                    <div className="stack-sm" style={{ gap: '0.25rem', flex: 1 }}>
                      <strong>{rx.specialty}</strong>
                      <span className="field-hint">{rx.doctor_name} · {rx.issued_date}</span>
                      <p className="easy-read-copy" style={{ margin: 0 }}>{rx.easy_read_summary}</p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="card stack-md" aria-labelledby="report-heading">
            <div className="page-title-row" style={{ alignItems: 'center' }}>
              <div>
                <h2 id="report-heading" style={{ margin: 0 }}>
                  Reporte Clínico para Consulta Médica
                </h2>
                <p className="field-hint easy-read-copy" style={{ margin: '0.25rem 0 0' }}>
                  Imprime o guarda en PDF la lista consolidada de medicamentos, auditoría RAG y adherencia del día.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary no-print"
                onClick={() => window.print()}
              >
                <Printer size={18} aria-hidden="true" />
                <span>Imprimir / Guardar PDF médico</span>
              </button>
            </div>

            <div className="grid-2">
              <div className="card stack-sm" style={{ boxShadow: 'none', background: 'var(--bg-patient)' }}>
                <h3 style={{ margin: 0 }}>Resumen de Adherencia</h3>
                <p style={{ margin: 0 }}>
                  <strong>Paciente:</strong> {dashboard.patient.patient_name}
                </p>
                <p style={{ margin: 0 }}>
                  <strong>Tomas confirmadas:</strong> {dashboard.summary.confirmed_doses} de{' '}
                  {dashboard.summary.total_doses}
                </p>
                <p style={{ margin: 0 }}>
                  <strong>Escalamientos / Ayuda:</strong> {dashboard.summary.escalated_doses}
                </p>
                <p style={{ margin: 0 }}>
                  <strong>Alertas multi-receta activas:</strong> {dashboard.summary.total_interactions}
                </p>
                {clinicalAudit && (
                  <p style={{ margin: 0 }}>
                    <strong>Índice de Seguridad Clínica RAG:</strong> {clinicalAudit.safety_score}/100 (
                    {clinicalAudit.critical_count} alerta(s) crítica(s))
                  </p>
                )}
              </div>

              <div className="card stack-sm" style={{ boxShadow: 'none', background: 'var(--bg-patient)' }}>
                <h3 style={{ margin: 0 }}>Tratamientos Activos ({dashboard.medications.length})</h3>
                {dashboard.medications.length === 0 ? (
                  <p className="field-hint" style={{ margin: 0 }}>
                    Sin medicamentos registrados.
                  </p>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                    {dashboard.medications.map((m) => {
                      const medAudit = auditByMedId.get(m.medication_id);
                      return (
                        <li key={m.medication_id}>
                          <strong>{m.name}</strong> ({m.dosage}) — {m.schedule_times.join(', ')} · {m.specialty}
                          {medAudit ? ` — Para qué sirve: ${medAudit.purpose_easy_read} [${medAudit.citation_id}]` : ''}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* TAB 5: AWS Architecture & Live Telemetry */}
        <div
          id="panel-architecture"
          role="tabpanel"
          aria-labelledby="tab-architecture"
          hidden={activeTab !== 'architecture'}
          style={{ marginTop: '1.1rem' }}
        >
          <ArchitecturePanel mode={dashboard.mode} telemetry={dashboard.telemetry} />
        </div>
      </div>

      {/* Native <dialog> for Caregiver Settings */}
      <dialog ref={settingsDialogRef} aria-labelledby="caregiver-settings-title">
        <div className="dialog-body">
          <div className="dialog-header">
            <h1 id="caregiver-settings-title" className="dialog-title">
              Configurar Paciente y Alertas SNS
            </h1>
            <button
              type="button"
              className="btn btn-compact"
              aria-label="Cerrar configuración"
              onClick={() => settingsDialogRef.current?.close()}
            >
              <X size={19} aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleSaveSettings} className="stack-md">
            <div className="field-group">
              <label htmlFor="cfg-patient-name" className="field-label">
                Nombre de referencia (usar dato ficticio)
              </label>
              <input
                id="cfg-patient-name"
                type="text"
                className="field-input"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="cfg-patient-lang" className="field-label">
                Idioma preferido del paciente (Amazon Translate + Polly)
              </label>
              <select
                id="cfg-patient-lang"
                className="field-input"
                value={patientLanguage}
                onChange={(e) => setPatientLanguage(e.target.value as PatientLanguage)}
              >
                <option value="es">Español (Voz Mia)</option>
                <option value="en">English (Voz Joanna)</option>
                <option value="pt">Português (Voz Camila)</option>
                <option value="fr">Français (Voz Lea)</option>
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="cfg-caregiver-name" className="field-label">
                Nombre del cuidador / familiar
              </label>
              <input
                id="cfg-caregiver-name"
                type="text"
                className="field-input"
                value={caregiverName}
                onChange={(e) => setCaregiverName(e.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="cfg-caregiver-email" className="field-label">
                Correo de aviso (solo prueba / sandbox SNS)
              </label>
              <input
                id="cfg-caregiver-email"
                type="email"
                className="field-input"
                value={caregiverEmail}
                onChange={(e) => setCaregiverEmail(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="cfg-caregiver-phone" className="field-label">
                Teléfono E.164 (opcional para SMS Amazon SNS en vivo)
              </label>
              <span id="cfg-phone-hint" className="field-hint">
                Usa +520000000000 para modo prueba sin envío SMS real.
              </span>
              <input
                id="cfg-caregiver-phone"
                type="tel"
                aria-describedby="cfg-phone-hint"
                className="field-input"
                value={caregiverPhone}
                onChange={(e) => setCaregiverPhone(e.target.value)}
              />
            </div>

            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => settingsDialogRef.current?.close()}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Guardar configuración
              </button>
            </div>
          </form>
        </div>
      </dialog>

      {/* Native <dialog> for Manual Medication Creation */}
      <dialog ref={addMedDialogRef} aria-labelledby="add-med-title">
        <div className="dialog-body">
          <div className="dialog-header">
            <h1 id="add-med-title" className="dialog-title">
              Agregar medicamento manualmente
            </h1>
            <button
              type="button"
              className="btn btn-compact"
              aria-label="Cerrar formulario de medicamento"
              onClick={() => addMedDialogRef.current?.close()}
            >
              <X size={19} aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleCreateMedSubmit} className="stack-md">
            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="new-med-name" className="field-label">
                  Nombre y concentración
                </label>
                <input
                  id="new-med-name"
                  type="text"
                  className="field-input"
                  placeholder="Ej: Omeprazol 20 mg"
                  value={newMedName}
                  onChange={(e) => setNewMedName(e.target.value)}
                  required
                  autoFocus
                />
              </div>

              <div className="field-group">
                <label htmlFor="new-med-dosage" className="field-label">
                  Dosis por toma
                </label>
                <input
                  id="new-med-dosage"
                  type="text"
                  className="field-input"
                  placeholder="Ej: 1 cápsula"
                  value={newMedDosage}
                  onChange={(e) => setNewMedDosage(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="new-med-times" className="field-label">
                  Horarios (separados por coma)
                </label>
                <input
                  id="new-med-times"
                  type="text"
                  className="field-input"
                  placeholder="07:30, 19:30"
                  value={newMedTimes}
                  onChange={(e) => setNewMedTimes(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <label htmlFor="new-med-pack" className="field-label">
                  Color / descripción de caja
                </label>
                <input
                  id="new-med-pack"
                  type="text"
                  className="field-input"
                  placeholder="Caja morada y blanca"
                  value={newMedPackaging}
                  onChange={(e) => setNewMedPackaging(e.target.value)}
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="new-med-doctor" className="field-label">
                  Médico
                </label>
                <input
                  id="new-med-doctor"
                  type="text"
                  className="field-input"
                  value={newMedDoctor}
                  onChange={(e) => setNewMedDoctor(e.target.value)}
                />
              </div>

              <div className="field-group">
                <label htmlFor="new-med-spec" className="field-label">
                  Especialidad
                </label>
                <input
                  id="new-med-spec"
                  type="text"
                  className="field-input"
                  value={newMedSpecialty}
                  onChange={(e) => setNewMedSpecialty(e.target.value)}
                />
              </div>
            </div>

            <div className="field-group">
              <label htmlFor="new-med-inst" className="field-label">
                Instrucción en Lectura Fácil
              </label>
              <textarea
                id="new-med-inst"
                rows={2}
                className="field-input"
                placeholder="Ej: Toma 1 cápsula en ayunas antes del desayuno."
                value={newMedInstructions}
                onChange={(e) => setNewMedInstructions(e.target.value)}
              />
            </div>

            <label className="row-wrap" htmlFor="new-med-food" style={{ cursor: 'pointer' }}>
              <input
                id="new-med-food"
                type="checkbox"
                checked={newMedFood}
                onChange={(e) => setNewMedFood(e.target.checked)}
              />
              <span>Indicar tomar acompañada de alimentos</span>
            </label>

            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => addMedDialogRef.current?.close()}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Guardar medicamento y programar
              </button>
            </div>
          </form>
        </div>
      </dialog>

      {/* Native <dialog> for Destructive Confirmation (autoFocus on safe Cancel action) */}
      <dialog ref={deleteMedDialogRef} aria-labelledby="delete-med-title">
        <div className="dialog-body">
          <div className="dialog-header">
            <h1 id="delete-med-title" className="dialog-title">
              ¿Suspender este medicamento?
            </h1>
            <button
              type="button"
              className="btn btn-compact"
              aria-label="Cerrar confirmación"
              onClick={() => deleteMedDialogRef.current?.close()}
            >
              <X size={19} aria-hidden="true" />
            </button>
          </div>

          <p className="easy-read-copy" style={{ margin: 0 }}>
            Al suspender <strong>{pendingDeleteMed?.name}</strong>, se eliminarán sus tomas programadas en
            EventBridge Scheduler y se recalcularán automáticamente las alertas de interacción y el análisis RAG.
          </p>

          <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              autoFocus
              className="btn"
              onClick={() => deleteMedDialogRef.current?.close()}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => void handleConfirmDelete()}
            >
              <Trash2 size={18} aria-hidden="true" />
              <span>Sí, suspender medicamento</span>
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
};
