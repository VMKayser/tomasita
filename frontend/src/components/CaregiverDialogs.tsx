import React, { useEffect, useState } from 'react';
import { AlertTriangle, Plus, Trash2, X } from 'lucide-react';
import type {
  Medication,
  PatientLanguage,
  PatientProfile,
  PrescriptionPreviewResponse,
  PreviewMedicationDraft,
} from '../types';
import { formatHumanTime } from '../utils/formatters';

interface CaregiverDialogsProps {
  patient: PatientProfile;
  busy: boolean;

  settingsDialogRef: React.RefObject<HTMLDialogElement>;
  onSaveSettings: (payload: {
    patient_name: string;
    caregiver_name: string;
    caregiver_email: string;
    caregiver_phone: string;
    demo_wait_seconds: number;
    patient_language: PatientLanguage;
  }) => Promise<void>;

  addMedDialogRef: React.RefObject<HTMLDialogElement>;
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

  deleteMedDialogRef: React.RefObject<HTMLDialogElement>;
  pendingDeleteMed: Medication | null;
  onConfirmDelete: () => Promise<void>;

  reviewRxDialogRef: React.RefObject<HTMLDialogElement>;
  previewData: PrescriptionPreviewResponse | null;
  onConfirmPreview: (medsOverride: PreviewMedicationDraft[], doctorOverride: string) => Promise<void>;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const CaregiverDialogs: React.FC<CaregiverDialogsProps> = ({
  patient,
  busy,
  settingsDialogRef,
  onSaveSettings,
  addMedDialogRef,
  onCreateMedication,
  deleteMedDialogRef,
  pendingDeleteMed,
  onConfirmDelete,
  reviewRxDialogRef,
  previewData,
  onConfirmPreview,
}) => {
  // Configuración familiar
  const [patientName, setPatientName] = useState(patient.patient_name);
  const [caregiverName, setCaregiverName] = useState(patient.caregiver_name);
  const [caregiverEmail, setCaregiverEmail] = useState(patient.caregiver_email);
  const [caregiverPhone, setCaregiverPhone] = useState(patient.caregiver_phone);
  const [waitSeconds, setWaitSeconds] = useState(patient.demo_wait_seconds || 25);
  const [patientLanguage, setPatientLanguage] = useState<PatientLanguage>(patient.patient_language || 'es');

  // Formulario manual sin valores clínicos inventados
  const [newMedName, setNewMedName] = useState('');
  const [newMedDosage, setNewMedDosage] = useState('');
  const [newMedTimes, setNewMedTimes] = useState<string[]>(['']);
  const [newMedAsNeeded, setNewMedAsNeeded] = useState(false);
  const [newMedPackaging, setNewMedPackaging] = useState('');
  const [newMedDoctor, setNewMedDoctor] = useState('');
  const [newMedSpecialty, setNewMedSpecialty] = useState('');
  const [newMedInstructions, setNewMedInstructions] = useState('');
  const [newMedFood, setNewMedFood] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Revisión previa de receta (P0-3)
  const [draftMeds, setDraftMeds] = useState<PreviewMedicationDraft[]>([]);
  const [draftDoctor, setDraftDoctor] = useState('');

  useEffect(() => {
    setPatientName(patient.patient_name);
    setCaregiverName(patient.caregiver_name);
    setCaregiverEmail(patient.caregiver_email);
    setCaregiverPhone(patient.caregiver_phone);
    setWaitSeconds(patient.demo_wait_seconds || 25);
    setPatientLanguage(patient.patient_language || 'es');
  }, [patient]);

  useEffect(() => {
    if (!previewData) {
      setDraftMeds([]);
      setDraftDoctor('');
      return;
    }
    setDraftDoctor(previewData.doctor_name === 'Sin indicar' ? '' : previewData.doctor_name || '');
    setDraftMeds(
      previewData.medications.map((m) => ({
        ...m,
        packaging_description:
          !m.packaging_description || m.packaging_description.startsWith('Sin indicar')
            ? ''
            : m.packaging_description,
        schedule_times: m.as_needed
          ? ['A demanda']
          : m.schedule_times.length > 0
            ? [...m.schedule_times]
            : [''],
      })),
    );
  }, [previewData]);

  const handleSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSettings({
      patient_name: patientName,
      caregiver_name: caregiverName,
      caregiver_email: caregiverEmail,
      caregiver_phone: caregiverPhone,
      demo_wait_seconds: waitSeconds,
      patient_language: patientLanguage,
    });
    settingsDialogRef.current?.close();
  };

  const resetManualForm = () => {
    setNewMedName('');
    setNewMedDosage('');
    setNewMedTimes(['']);
    setNewMedAsNeeded(false);
    setNewMedPackaging('');
    setNewMedDoctor('');
    setNewMedSpecialty('');
    setNewMedInstructions('');
    setNewMedFood(false);
    setFormErrors({});
  };

  const handleManualMedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!newMedName.trim()) {
      errs.name = 'Escriba el nombre y la concentración (por ejemplo, Enalapril 10 mg).';
    }
    if (!newMedDosage.trim()) {
      errs.dosage = 'Indique la dosis por toma (por ejemplo, 1 tableta).';
    }
    const cleanTimes = newMedTimes.map((t) => t.trim()).filter(Boolean);
    if (!newMedAsNeeded) {
      if (cleanTimes.length === 0) {
        errs.times = 'Elija al menos un horario con el selector de hora, o marque "Solo si hay dolor".';
      } else if (cleanTimes.some((t) => !TIME_RE.test(t))) {
        errs.times = 'Use solo horas válidas entre 00:00 y 23:59.';
      }
    }
    if (!newMedPackaging.trim()) {
      errs.packaging = 'Describa el color o empaque de la caja para evitar confusiones visuales.';
    }

    setFormErrors(errs);
    if (Object.keys(errs).length > 0) {
      return;
    }

    try {
      await onCreateMedication({
        name: newMedName.trim(),
        active_ingredient: newMedName.trim(),
        dosage: newMedDosage.trim(),
        schedule_times: newMedAsNeeded ? [] : Array.from(new Set(cleanTimes)),
        as_needed: newMedAsNeeded,
        packaging_description: newMedPackaging.trim(),
        doctor_name: newMedDoctor.trim(),
        specialty: newMedSpecialty.trim(),
        instructions_easy: newMedInstructions.trim(),
        take_with_food: newMedFood,
      });
      resetManualForm();
      addMedDialogRef.current?.close();
    } catch (err) {
      setFormErrors({
        submit: err instanceof Error ? err.message : 'Revise los campos antes de guardar.',
      });
    }
  };

  const updateDraftMed = (idx: number, patch: Partial<PreviewMedicationDraft>) => {
    setDraftMeds((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const handleConfirmPreviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draftMeds.map((m) => ({
      ...m,
      doctor_name: draftDoctor.trim() || undefined,
      schedule_times: m.as_needed
        ? ['A demanda']
        : m.schedule_times.map((t) => t.trim()).filter((t) => TIME_RE.test(t)),
    }));
    await onConfirmPreview(cleaned, draftDoctor.trim());
    reviewRxDialogRef.current?.close();
  };

  const previewAlertsCount =
    (previewData?.projected_audit.findings.length || 0) + (previewData?.projected_interactions.length || 0);

  return (
    <>
      {/* 1. Pantalla de revisión previa de receta (P0-3) */}
      <dialog ref={reviewRxDialogRef} aria-labelledby="review-rx-title">
        <div className="dialog-body">
          <div className="dialog-header">
            <div>
              <span className="badge badge-warn">Revisión antes de guardar</span>
              <h1 id="review-rx-title" className="dialog-title" style={{ marginTop: '0.4rem' }}>
                Confirme lo que se leyó de la receta
              </h1>
            </div>
            <button
              type="button"
              className="btn btn-compact"
              aria-label="Cerrar revisión de receta"
              onClick={() => reviewRxDialogRef.current?.close()}
            >
              <X size={19} aria-hidden="true" />
              <span>Cerrar</span>
            </button>
          </div>

          {previewData && (
            <form onSubmit={handleConfirmPreviewSubmit} className="stack-md">
              {previewData.unrecognized_segments.length > 0 && (
                <div className="banner banner-danger" role="alert">
                  <AlertTriangle size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <div className="stack-sm" style={{ flex: 1, gap: '0.25rem' }}>
                    <strong>No pude leer este texto de la receta:</strong>
                    <span>{previewData.unrecognized_segments.join(', ')}</span>
                    <span className="field-hint" style={{ color: 'inherit' }}>
                      Agrégüelo manualmente con &ldquo;Agregar medicamento&rdquo; si el paciente debe tomarlo.
                    </span>
                  </div>
                </div>
              )}

              {previewAlertsCount > 0 && (
                <div className="banner banner-warn" role="alert">
                  <AlertTriangle size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <div className="stack-sm" style={{ flex: 1, gap: '0.25rem' }}>
                    <strong>
                      Se detectaron {previewAlertsCount} alerta{previewAlertsCount === 1 ? '' : 's'} de seguridad:
                    </strong>
                    <span>
                      {(previewData.projected_audit.findings[0]?.title ||
                        previewData.projected_interactions[0]?.title) ??
                        'Requiere aprobación antes de programar.'}{' '}
                      Los medicamentos con riesgo quedarán en pausa hasta que usted los revise.
                    </span>
                  </div>
                </div>
              )}

              <div className="field-group">
                <label htmlFor="review-doctor-name" className="field-label">
                  Médico que firmó la receta {!draftDoctor && <span className="badge badge-warn">Sin indicar</span>}
                </label>
                <input
                  id="review-doctor-name"
                  type="text"
                  className="field-input"
                  placeholder="Opcional: escriba el nombre si figura en la receta"
                  value={draftDoctor}
                  onChange={(e) => setDraftDoctor(e.target.value)}
                />
              </div>

              {draftMeds.length === 0 ? (
                <div className="banner banner-warn">
                  <AlertTriangle size={20} aria-hidden="true" />
                  <span>No se identificó ningún medicamento completo en este texto.</span>
                </div>
              ) : (
                <div className="stack-sm">
                  {draftMeds.map((med, idx) => (
                    <div
                      key={`${med.name}-${idx}`}
                      className="card stack-sm"
                      style={{ boxShadow: 'none', background: 'var(--bg-patient)' }}
                    >
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <strong>
                          Medicamento {idx + 1}: {med.name}
                        </strong>
                        {med.duration_days ? (
                          <span className="badge badge-ok">Duración: {med.duration_days} días</span>
                        ) : null}
                      </div>

                      <div className="grid-2">
                        <div className="field-group">
                          <label htmlFor={`rev-name-${idx}`} className="field-label">
                            Nombre y concentración
                          </label>
                          <input
                            id={`rev-name-${idx}`}
                            type="text"
                            className="field-input"
                            value={med.name}
                            onChange={(e) => updateDraftMed(idx, { name: e.target.value })}
                            required
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor={`rev-box-${idx}`} className="field-label">
                            Color o empaque de la caja{' '}
                            {!med.packaging_description.trim() && (
                              <span className="badge badge-warn">Falta indicar</span>
                            )}
                          </label>
                          <input
                            id={`rev-box-${idx}`}
                            type="text"
                            className="field-input"
                            placeholder="Ej: Caja blanca con franja azul"
                            value={med.packaging_description}
                            onChange={(e) => updateDraftMed(idx, { packaging_description: e.target.value })}
                          />
                        </div>
                      </div>

                      <label className="row-wrap" style={{ cursor: 'pointer', gap: '0.5rem' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(med.as_needed)}
                          onChange={(e) =>
                            updateDraftMed(idx, {
                              as_needed: e.target.checked,
                              schedule_times: e.target.checked ? ['A demanda'] : ['08:00'],
                            })
                          }
                        />
                        <span>Solo si hay dolor (a demanda, sin llamada automática)</span>
                      </label>

                      {!med.as_needed && (
                        <div className="field-group">
                          <span className="field-label">
                            Horarios {!med.schedule_times.some((t) => TIME_RE.test(t)) && <span className="badge badge-warn">Falta confirmar</span>}
                          </span>
                          <div className="row-wrap">
                            {med.schedule_times.map((slot, slotIdx) => (
                              <div key={slotIdx} className="row-wrap" style={{ gap: '0.35rem' }}>
                                <input
                                  type="time"
                                  className="field-input"
                                  style={{ width: 'auto' }}
                                  aria-label={`Horario ${slotIdx + 1} de ${med.name}`}
                                  value={TIME_RE.test(slot) ? slot : ''}
                                  onChange={(e) => {
                                    const next = [...med.schedule_times];
                                    next[slotIdx] = e.target.value;
                                    updateDraftMed(idx, { schedule_times: next });
                                  }}
                                />
                                {TIME_RE.test(slot) && (
                                  <span className="field-hint">{formatHumanTime(slot)}</span>
                                )}
                              </div>
                            ))}
                            <button
                              type="button"
                              className="btn btn-compact"
                              onClick={() =>
                                updateDraftMed(idx, { schedule_times: [...med.schedule_times, ''] })
                              }
                            >
                              <Plus size={15} aria-hidden="true" />
                              <span>Agregar hora</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => reviewRxDialogRef.current?.close()}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Confirmar y guardar en el plan
                </button>
              </div>
            </form>
          )}
        </div>
      </dialog>

      {/* 2. Configuración familiar (sin jerga técnica) */}
      <dialog ref={settingsDialogRef} aria-labelledby="caregiver-settings-title">
        <div className="dialog-body">
          <div className="dialog-header">
            <h1 id="caregiver-settings-title" className="dialog-title">
              Configurar datos del paciente y avisos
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

          <form onSubmit={handleSettingsSubmit} className="stack-md">
            <div className="field-group">
              <label htmlFor="cfg-patient-name" className="field-label">
                Nombre del paciente (use un dato de prueba)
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
                Idioma preferido del paciente
              </label>
              <select
                id="cfg-patient-lang"
                className="field-input"
                value={patientLanguage}
                onChange={(e) => setPatientLanguage(e.target.value as PatientLanguage)}
              >
                <option value="es">Español</option>
                <option value="en">English</option>
                <option value="pt">Português</option>
                <option value="fr">Français</option>
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="cfg-caregiver-name" className="field-label">
                Nombre del familiar o cuidador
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
                Correo para avisos (solo de prueba)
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
                Teléfono para avisos urgentes por SMS
              </label>
              <span id="cfg-phone-hint" className="field-hint">
                Incluya código de país (por ejemplo +520000000000 en modo demostración sin envío real).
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
                Guardar cambios
              </button>
            </div>
          </form>
        </div>
      </dialog>

      {/* 3. Formulario manual estricto (P0-4): selector real de hora, cero valores por defecto */}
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

          <form onSubmit={handleManualMedSubmit} noValidate className="stack-md">
            {formErrors.submit && (
              <div className="banner banner-danger" role="alert">
                <AlertTriangle size={20} aria-hidden="true" />
                <span>{formErrors.submit}</span>
              </div>
            )}

            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="new-med-name" className="field-label">
                  Nombre y concentración *
                </label>
                <input
                  id="new-med-name"
                  type="text"
                  className="field-input"
                  placeholder="Ej: Omeprazol 20 mg"
                  value={newMedName}
                  aria-invalid={formErrors.name ? 'true' : undefined}
                  aria-describedby={formErrors.name ? 'err-med-name' : undefined}
                  onChange={(e) => {
                    setNewMedName(e.target.value);
                    if (formErrors.name) setFormErrors((prev) => ({ ...prev, name: '' }));
                  }}
                  autoFocus
                />
                {formErrors.name && (
                  <p id="err-med-name" className="field-error" role="alert">
                    {formErrors.name}
                  </p>
                )}
              </div>

              <div className="field-group">
                <label htmlFor="new-med-dosage" className="field-label">
                  Dosis por toma *
                </label>
                <input
                  id="new-med-dosage"
                  type="text"
                  className="field-input"
                  placeholder="Ej: 1 cápsula"
                  value={newMedDosage}
                  aria-invalid={formErrors.dosage ? 'true' : undefined}
                  aria-describedby={formErrors.dosage ? 'err-med-dosage' : undefined}
                  onChange={(e) => {
                    setNewMedDosage(e.target.value);
                    if (formErrors.dosage) setFormErrors((prev) => ({ ...prev, dosage: '' }));
                  }}
                />
                {formErrors.dosage && (
                  <p id="err-med-dosage" className="field-error" role="alert">
                    {formErrors.dosage}
                  </p>
                )}
              </div>
            </div>

            <div className="stack-sm">
              <label className="row-wrap" htmlFor="new-med-as-needed" style={{ cursor: 'pointer' }}>
                <input
                  id="new-med-as-needed"
                  type="checkbox"
                  checked={newMedAsNeeded}
                  onChange={(e) => {
                    setNewMedAsNeeded(e.target.checked);
                    if (formErrors.times) setFormErrors((prev) => ({ ...prev, times: '' }));
                  }}
                />
                <span>Solo si hay dolor (a demanda, sin llamada automática)</span>
              </label>

              {!newMedAsNeeded && (
                <div className="field-group">
                  <span className="field-label">Horarios diarios *</span>
                  <div className="row-wrap">
                    {newMedTimes.map((slot, idx) => (
                      <div key={idx} className="row-wrap" style={{ gap: '0.35rem' }}>
                        <input
                          id={idx === 0 ? 'new-med-times' : undefined}
                          type="time"
                          className="field-input"
                          style={{ width: 'auto' }}
                          aria-label={`Horario ${idx + 1}`}
                          aria-invalid={formErrors.times ? 'true' : undefined}
                          aria-describedby={formErrors.times ? 'err-med-times' : 'new-med-times-hint'}
                          value={slot}
                          onChange={(e) => {
                            const next = [...newMedTimes];
                            next[idx] = e.target.value;
                            setNewMedTimes(next);
                            if (formErrors.times) setFormErrors((prev) => ({ ...prev, times: '' }));
                          }}
                        />
                        {TIME_RE.test(slot) && <span className="field-hint">{formatHumanTime(slot)}</span>}
                        {newMedTimes.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-compact"
                            aria-label={`Quitar horario ${idx + 1}`}
                            onClick={() => setNewMedTimes((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <X size={15} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => setNewMedTimes((prev) => [...prev, ''])}
                    >
                      <Plus size={15} aria-hidden="true" />
                      <span>Agregar otro horario</span>
                    </button>
                  </div>
                  <span id="new-med-times-hint" className="field-hint">
                    Use el selector de hora (entre 00:00 y 23:59).
                  </span>
                  {formErrors.times && (
                    <p id="err-med-times" className="field-error" role="alert">
                      {formErrors.times}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="field-group">
              <label htmlFor="new-med-pack" className="field-label">
                Color o descripción de la caja *
              </label>
              <input
                id="new-med-pack"
                type="text"
                className="field-input"
                placeholder="Ej: Caja morada con letras blancas"
                value={newMedPackaging}
                aria-invalid={formErrors.packaging ? 'true' : undefined}
                aria-describedby={formErrors.packaging ? 'err-med-pack' : undefined}
                onChange={(e) => {
                  setNewMedPackaging(e.target.value);
                  if (formErrors.packaging) setFormErrors((prev) => ({ ...prev, packaging: '' }));
                }}
              />
              {formErrors.packaging && (
                <p id="err-med-pack" className="field-error" role="alert">
                  {formErrors.packaging}
                </p>
              )}
            </div>

            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="new-med-doctor" className="field-label">
                  Médico tratante (opcional)
                </label>
                <input
                  id="new-med-doctor"
                  type="text"
                  className="field-input"
                  placeholder="Ej: Dra. Méndez"
                  value={newMedDoctor}
                  onChange={(e) => setNewMedDoctor(e.target.value)}
                />
              </div>

              <div className="field-group">
                <label htmlFor="new-med-spec" className="field-label">
                  Especialidad (opcional)
                </label>
                <input
                  id="new-med-spec"
                  type="text"
                  className="field-input"
                  placeholder="Ej: Cardiología"
                  value={newMedSpecialty}
                  onChange={(e) => setNewMedSpecialty(e.target.value)}
                />
              </div>
            </div>

            <div className="field-group">
              <label htmlFor="new-med-inst" className="field-label">
                Indicación sencilla para el paciente
              </label>
              <textarea
                id="new-med-inst"
                rows={2}
                className="field-input"
                placeholder="Ej: Tome 1 cápsula en ayunas antes del desayuno."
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
              <span>Indicar que debe tomarse con alimentos</span>
            </label>

            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  resetManualForm();
                  addMedDialogRef.current?.close();
                }}
              >
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Guardar medicamento
              </button>
            </div>
          </form>
        </div>
      </dialog>

      {/* 4. Confirmación antes de suspender medicamento */}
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
            Al suspender <strong>{pendingDeleteMed?.name}</strong>, se quitarán sus tomas pendientes y se actualizará
            automáticamente la revisión de seguridad.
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
              onClick={() => void onConfirmDelete()}
            >
              <Trash2 size={18} aria-hidden="true" />
              <span>Sí, suspender medicamento</span>
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
};
