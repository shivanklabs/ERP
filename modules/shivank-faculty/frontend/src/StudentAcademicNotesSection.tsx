import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  StatusBadge,
} from '../../../../shared/components/src';
import type { ApiRequestFn } from './FacultyViews';

interface NoteRow {
  id: string;
  studentId: string;
  courseCode: string;
  category: 'academic' | 'attendance' | 'behavior' | 'achievement' | 'mentoring';
  title: string;
  body: string;
  visibleToStudent: boolean;
  visibleToParent: boolean;
  authorName: string;
  authorRole: string;
  canEdit: boolean;
  createdAt: string;
}

/**
 * Purpose: Inline academic remarks & mentoring notes editor embedded inside the Teacher Student Card modal.
 * Admin-registered personal, identity, contact, and government data remain strictly read-only.
 * Inputs: api helper, studentId string, and toast callback.
 * Outputs: Swiss Academic notes list and quick add/delete form.
 * Side Effects: Calls /api/faculty/teacher-data/students/:studentId/notes endpoints.
 */
export default function StudentAcademicNotesSection({
  api,
  studentId,
  onToast,
}: {
  api: ApiRequestFn;
  studentId: string;
  onToast: (msg: string) => void;
}) {
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [category, setCategory] = useState<NoteRow['category']>('academic');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [visibleToStudent, setVisibleToStudent] = useState(false);
  const [visibleToParent, setVisibleToParent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadNotes = useCallback(async () => {
    setError('');
    try {
      const res = await api<{ items?: NoteRow[] }>(`/faculty/teacher-data/students/${encodeURIComponent(studentId)}/notes`);
      setNotes(Array.isArray(res?.items) ? res.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load academic notes.');
    }
  }, [api, studentId]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/faculty/teacher-data/students/${encodeURIComponent(studentId)}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          category,
          title: title.trim(),
          body: body.trim(),
          visibleToStudent,
          visibleToParent,
        }),
      });
      setTitle('');
      setBody('');
      setVisibleToStudent(false);
      setVisibleToParent(false);
      onToast('Academic note saved.');
      await loadNotes();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save note.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(noteId: string) {
    if (!window.confirm('Delete this academic note?')) return;
    setBusy(true);
    try {
      await api(`/faculty/teacher-data/notes/${noteId}`, { method: 'DELETE' });
      onToast('Academic note deleted.');
      await loadNotes();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete note.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <InlineNotice tone="info">
        Admin-registered personal, identity, contact, and government records are strictly read-only. Teachers can manage academic notes, marks, and attendance here.
      </InlineNotice>
      {error && <InlineNotice tone="error">{error}</InlineNotice>}

      <form onSubmit={(e) => { void handleAdd(e); }} style={{ display: 'grid', gap: 8, padding: 10, border: '1px solid var(--border-grid)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 8 }}>
          <FormField label="Category">
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value as NoteRow['category'])}>
              <option value="academic">Academic</option>
              <option value="attendance">Attendance</option>
              <option value="behavior">Behavior</option>
              <option value="achievement">Achievement</option>
              <option value="mentoring">Mentoring</option>
            </select>
          </FormField>
          <FormField label="Title *">
            <input className="input" required minLength={2} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Improved in Maths Sessional" />
          </FormField>
        </div>
        <FormField label="Remark / Note *">
          <textarea className="input" required minLength={2} maxLength={1000} rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add academic remark or mentoring guidance…" />
        </FormField>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 12, fontSize: 12 }}>
            <label><input type="checkbox" checked={visibleToStudent} onChange={(e) => setVisibleToStudent(e.target.checked)} /> Share with Student</label>
            <label><input type="checkbox" checked={visibleToParent} onChange={(e) => setVisibleToParent(e.target.checked)} /> Share with Parent</label>
          </div>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Add Academic Note'}
          </button>
        </div>
      </form>

      {notes.length === 0 ? (
        <EmptyState message="No academic notes added for this student yet." />
      ) : (
        <div style={{ display: 'grid', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
          {notes.map((n) => (
            <div key={n.id} style={{ padding: 8, border: '1px solid var(--border-grid)', fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <div>
                  <strong>{n.title}</strong>{' '}
                  <StatusBadge tone="neutral">{n.category}</StatusBadge>
                  {n.visibleToStudent && <> <StatusBadge tone="ok">Student</StatusBadge></>}
                  {n.visibleToParent && <> <StatusBadge tone="info">Parent</StatusBadge></>}
                </div>
                {n.canEdit && (
                  <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleDelete(n.id)}>
                    Delete
                  </button>
                )}
              </div>
              <div style={{ marginTop: 4 }}>{n.body}</div>
              <div className="secondary-text" style={{ marginTop: 4, fontSize: 11 }}>
                {n.authorName} ({n.authorRole}) · {new Date(n.createdAt).toLocaleDateString()}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
