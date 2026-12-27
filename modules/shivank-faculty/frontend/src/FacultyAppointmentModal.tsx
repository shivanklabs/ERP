import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { DialogModal, FormField, InlineNotice, StatusBadge } from '../../../../shared/components/src';
import type { ApiRequestFn } from './FacultyViews';

export type AppointmentType =
  | 'SUBJECT_TEACHER'
  | 'CLASS_COORDINATOR'
  | 'FUNCTIONAL_COORDINATOR'
  | 'CUSTOM_MODULE';

export interface FacultyAppointmentDto {
  id: string;
  facultyUserId: string;
  facultyName: string;
  facultyLoginId: string;
  departmentCode: string;
  appointmentType: AppointmentType;
  title: string;
  customModuleKey: string;
  classId: string;
  section: string;
  semester: number | null;
  courseOfferingId: string | null;
  courseCode: string;
  subjectLabel: string;
  notes: string;
  appointedByLoginId: string;
  status: 'active' | 'revoked';
}

interface CourseLite {
  id: string;
  courseCode: string;
  title: string;
  classId: string;
  semester: number;
}

const COORDINATOR_PRESETS = [
  'Exam Coordinator',
  'Placement Coordinator',
  'NAAC / IQAC Coordinator',
  'Lab In-Charge',
  'Attendance Coordinator',
  'Timetable Coordinator',
  'Library Liaison',
  'Sports & Cultural Coordinator',
];

/**
 * Purpose: Modal enabling HOD/Dean/Principal/Admin to appoint a faculty member to Subject Teacher,
 * Class Coordinator, Functional Coordinator, or Custom Module duties and revoke active ones.
 * Inputs: api helper, target faculty member ({ id, displayName, loginId }), and onClose/onUpdated callbacks.
 * Outputs: Swiss Academic DialogModal JSX element.
 * Side Effects: Calls GET/POST /api/faculty/appointments and PATCH /api/faculty/appointments/:id/revoke.
 */
export function FacultyAppointmentModal({
  api,
  faculty,
  onClose,
  onUpdated,
}: {
  api: ApiRequestFn;
  faculty: { id: string; displayName: string; loginId: string };
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [appointments, setAppointments] = useState<FacultyAppointmentDto[]>([]);
  const [courses, setCourses] = useState<CourseLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [appointmentType, setAppointmentType] = useState<AppointmentType>('SUBJECT_TEACHER');
  const [title, setTitle] = useState('');
  const [preset, setPreset] = useState(COORDINATOR_PRESETS[0]);
  const [customModuleKey, setCustomModuleKey] = useState('');
  const [courseOfferingId, setCourseOfferingId] = useState('');
  const [subjectLabel, setSubjectLabel] = useState('');
  const [classId, setClassId] = useState('');
  const [section, setSection] = useState('A');
  const [semester, setSemester] = useState('1');
  const [notes, setNotes] = useState('');
  const [notifyByEmail, setNotifyByEmail] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [apptRes, courseRes] = await Promise.all([
        api<{ items: FacultyAppointmentDto[] }>(`/faculty/appointments?facultyUserId=${encodeURIComponent(faculty.id)}&status=active`),
        api<{ items: CourseLite[] }>('/faculty/courses').catch(() => ({ items: [] as CourseLite[] })),
      ]);
      setAppointments(apptRes.items);
      setCourses(courseRes.items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load appointments.');
    } finally {
      setLoading(false);
    }
  }, [api, faculty.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function handleCourseSelect(id: string) {
    setCourseOfferingId(id);
    const chosen = courses.find((c) => c.id === id);
    if (chosen) {
      setSubjectLabel(chosen.title);
      setClassId(chosen.classId);
      setSemester(String(chosen.semester));
      if (!title.trim()) setTitle(`${chosen.title} Teacher`);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');

    const resolvedTitle =
      appointmentType === 'FUNCTIONAL_COORDINATOR'
        ? preset
        : appointmentType === 'CLASS_COORDINATOR'
          ? (title.trim() || `Class Coordinator${classId.trim() ? ` — ${classId.trim().toUpperCase()}` : ''}`)
          : title.trim() || (subjectLabel.trim() ? `${subjectLabel.trim()} Teacher` : '');

    if (resolvedTitle.length < 2) {
      setError('Enter a position, subject, or custom duty title.');
      return;
    }

    setBusy(true);
    try {
      const res = await api<{
        id: string;
        title: string;
        dispatch?: Array<{ channel: string; status: string; detail?: string }>;
      }>('/faculty/appointments', {
        method: 'POST',
        body: JSON.stringify({
          facultyUserId: faculty.id,
          appointmentType,
          title: resolvedTitle,
          customModuleKey: appointmentType === 'CUSTOM_MODULE' ? customModuleKey.trim() || 'CUSTOM' : '',
          classId: classId.trim().toUpperCase(),
          section: section.trim().toUpperCase(),
          semester:
            appointmentType === 'SUBJECT_TEACHER' || appointmentType === 'CLASS_COORDINATOR'
              ? Number(semester) || 1
              : null,
          courseOfferingId: appointmentType === 'SUBJECT_TEACHER' && courseOfferingId ? courseOfferingId : null,
          subjectLabel: appointmentType === 'SUBJECT_TEACHER' ? subjectLabel.trim() : '',
          notes: notes.trim(),
          notifyByEmail,
        }),
      });
      const emailStatus = res.dispatch?.[0]?.status;
      setNotice(
        emailStatus === 'SENT'
          ? `Appointed as "${res.title}" — confirmation email sent.`
          : `Appointed as "${res.title}".`,
      );
      setTitle('');
      setSubjectLabel('');
      setCustomModuleKey('');
      setNotes('');
      setCourseOfferingId('');
      await loadData();
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save appointment.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string, label: string) {
    if (!window.confirm(`Revoke "${label}" from ${faculty.displayName}?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/faculty/appointments/${id}/revoke`, { method: 'PATCH', body: '{}' });
      setNotice(`Revoked "${label}".`);
      await loadData();
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to revoke appointment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogModal
      title={`Appoint / Assign Duties — ${faculty.displayName}`}
      subtitle={`${faculty.loginId} · Auto-syncs teaching bindings, student roster, and class groups`}
      onClose={() => { if (!busy) onClose(); }}
    >
      <div style={{ display: 'grid', gap: 16 }}>
        {error && <InlineNotice tone="error">{error}</InlineNotice>}
        {notice && <InlineNotice tone="info">{notice}</InlineNotice>}

        <form onSubmit={(e) => { void handleSubmit(e); }} style={{ display: 'grid', gap: 12 }}>
          <FormField label="Appointment Type">
            <select
              className="input"
              value={appointmentType}
              onChange={(e) => setAppointmentType(e.target.value as AppointmentType)}
            >
              <option value="SUBJECT_TEACHER">Subject Teacher (e.g., Maths, English + Class)</option>
              <option value="CLASS_COORDINATOR">Class Coordinator / Mentor</option>
              <option value="FUNCTIONAL_COORDINATOR">Functional Coordinator (Exam, Placement, NAAC, Lab…)</option>
              <option value="CUSTOM_MODULE">Custom Module / Duty</option>
            </select>
          </FormField>

          {appointmentType === 'SUBJECT_TEACHER' && (
            <>
              {courses.length > 0 && (
                <FormField label="Linked Course Offering (optional — auto-fills class & semester)">
                  <select className="input" value={courseOfferingId} onChange={(e) => handleCourseSelect(e.target.value)}>
                    <option value="">Select course or type custom subject below</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.courseCode} — {c.title} ({c.classId} · Sem {c.semester})
                      </option>
                    ))}
                  </select>
                </FormField>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <FormField label="Subject Name *">
                  <input
                    className="input"
                    value={subjectLabel}
                    onChange={(e) => setSubjectLabel(e.target.value)}
                    placeholder="e.g., Mathematics, English"
                  />
                </FormField>
                <FormField label="Display Title">
                  <input
                    className="input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Maths Teacher"
                  />
                </FormField>
              </div>
            </>
          )}

          {appointmentType === 'FUNCTIONAL_COORDINATOR' && (
            <FormField label="Coordinator Role">
              <select className="input" value={preset} onChange={(e) => setPreset(e.target.value)}>
                {COORDINATOR_PRESETS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </FormField>
          )}

          {appointmentType === 'CUSTOM_MODULE' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <FormField label="Custom Duty / Position Title *">
                <input
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Robotics Lab Lead"
                  required
                />
              </FormField>
              <FormField label="Module Key (optional)">
                <input
                  className="input"
                  value={customModuleKey}
                  onChange={(e) => setCustomModuleKey(e.target.value)}
                  placeholder="e.g., ROBOTICS, NAAC, SPORTS"
                />
              </FormField>
            </div>
          )}

          {(appointmentType === 'SUBJECT_TEACHER' || appointmentType === 'CLASS_COORDINATOR') && (
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
              <FormField label="Class ID (e.g., BCA01, BTECH-CS)">
                <input
                  className="input"
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  placeholder="BCA01"
                />
              </FormField>
              <FormField label="Section">
                <input className="input" value={section} onChange={(e) => setSection(e.target.value)} placeholder="A" />
              </FormField>
              <FormField label="Semester">
                <input
                  className="input tabular-nums"
                  type="number"
                  min={1}
                  max={12}
                  value={semester}
                  onChange={(e) => setSemester(e.target.value)}
                />
              </FormField>
            </div>
          )}

          <FormField label="Notes / Instructions (optional)">
            <input
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional instructions for faculty"
              maxLength={400}
            />
          </FormField>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={notifyByEmail}
              onChange={(e) => setNotifyByEmail(e.target.checked)}
            />
            Send automatic Brevo Email notification to faculty
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Appoint / Assign'}
            </button>
          </div>
        </form>

        <div style={{ borderTop: '1px solid var(--border-grid)', paddingTop: 12 }}>
          <strong style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Active Appointments ({appointments.length})
          </strong>
          {loading ? (
            <p className="muted" style={{ fontSize: 12 }}>Loading appointments…</p>
          ) : appointments.length === 0 ? (
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>No active appointments yet.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              {appointments.map((a) => (
                <div
                  key={a.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 10px',
                    border: '1px solid var(--border-grid)',
                    background: 'var(--bg-paper)',
                  }}
                >
                  <div style={{ fontSize: 12 }}>
                    <strong>{a.title}</strong>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {a.appointmentType.replaceAll('_', ' ')}
                      {a.classId ? ` · ${a.classId}${a.section ? `-${a.section}` : ''}` : ''}
                      {a.subjectLabel ? ` · ${a.subjectLabel}` : ''}
                      {a.customModuleKey ? ` · ${a.customModuleKey}` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <StatusBadge tone="ok">ACTIVE</StatusBadge>
                    <button
                      type="button"
                      className="table-action"
                      style={{ color: '#B83232' }}
                      disabled={busy}
                      onClick={() => void handleRevoke(a.id, a.title)}
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </DialogModal>
  );
}
