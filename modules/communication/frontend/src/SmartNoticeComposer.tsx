import { useEffect, useState, type ChangeEvent } from 'react';
import {
  DialogModal,
  FormField,
  InlineNotice,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import type { BroadcastCategory, CommActorMeta, CommPriority } from './types';

type ComposerTab = 'write' | 'erp' | 'upload';
type FormatMode = 'FORMAL' | 'INFORMAL';

type AttachmentMeta = {
  fileId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'IMAGE' | 'PDF';
};

type FormattedPreview = {
  header: string;
  subject: string;
  body: string;
  issuedByName: string;
  issuedByDesignation: string;
  issuedAt: string;
  refNumber: string;
  dateLabel: string;
  formatMode: FormatMode;
  renderedText: string;
};

type SampleRecipient = {
  userId: string;
  studentId: string;
  rollNumber: string;
  fullName: string;
  classId: string;
};

type AudienceResolution = {
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  detectedSummary: string;
  recipientsCount: number;
  parentsCount: number;
  sampleRecipients: SampleRecipient[];
  matchedSignals: string[];
  outOfScopeBlockedSummary: string;
  excludedOutOfScopeCount: number;
  selectableManualOptions: {
    courses: Array<{ id: string; courseCode: string; title: string; classId: string; semester: number }>;
    sections: string[];
    semesters: number[];
    students: SampleRecipient[];
  };
};

type ExamSummary = {
  _id: string;
  examCode: string;
  title: string;
  semester: number;
};

type SeatingDraft = {
  _id: string;
  status: string;
  allocations: Array<{
    studentId: string;
    rollNo: string;
    courseCode: string;
    roomNumber: string;
    seatLabel: string;
  }>;
};

type ApiFetchFn = <T>(path: string, csrf: string, init?: RequestInit) => Promise<T>;

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const ALLOWED_UPLOAD_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

/**
 * Purpose: Read a browser File into a raw base64 string (without data URL prefix) for attachment upload.
 */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.replace(/^data:[^;]+;base64,/i, ''));
    };
    reader.onerror = () => reject(new Error('Failed to read the selected file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Purpose: 3-tab Swiss Academic Smart Notice Studio embedded inside EmbeddedCommDesk:
 * 1. Write & Format (Formal Circular / Quick Class Note + live editable preview + scope-isolated audience check)
 * 2. Generate from ERP (Exam Cell Datesheet / Result Date / Bench-Wise Seating Plan, Finance shortcut, Low Attendance prefill)
 * 3. Upload Photo / PDF (GridFS 3MB max upload, extracted text clues, privacy warning guard, auto-audience prefill).
 * Inputs: csrf token, apiFetch helper, actorMeta capability flags, callbacks.
 * Outputs: Rendered React section element.
 * Side Effects: Calls /api/comm/notices/* and (for Exam Cell) /api/exam/* endpoints.
 */
export function SmartNoticeComposer({
  csrf,
  apiFetch,
  actorMeta,
  onCreated,
  onError,
  onNotice,
  canDirectCollegePush,
}: {
  csrf: string;
  apiFetch: ApiFetchFn;
  actorMeta?: CommActorMeta;
  onCreated: () => void;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
  canDirectCollegePush: boolean;
}) {
  // All React hooks unconditionally declared at top (Rules of Hooks).
  const [activeTab, setActiveTab] = useState<ComposerTab>('write');

  // Write & Format state
  const [title, setTitle] = useState('');
  const [rawBody, setRawBody] = useState('');
  const [category, setCategory] = useState<BroadcastCategory>('GENERAL_NOTICE');
  const [priority, setPriority] = useState<CommPriority>('NORMAL');
  const [formatMode, setFormatMode] = useState<FormatMode>('FORMAL');
  const [includeParents, setIncludeParents] = useState(false);
  const [requestCommonPortalPush, setRequestCommonPortalPush] = useState(false);

  const [preview, setPreview] = useState<FormattedPreview | null>(null);
  const [editedBody, setEditedBody] = useState('');
  const [resolution, setResolution] = useState<AudienceResolution | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [viewRecipientsOpen, setViewRecipientsOpen] = useState(false);

  const [manualCourseId, setManualCourseId] = useState('');
  const [manualSemester, setManualSemester] = useState('');
  const [manualSection, setManualSection] = useState('');

  const [busyPreview, setBusyPreview] = useState(false);
  const [busyResolve, setBusyResolve] = useState(false);
  const [busySend, setBusySend] = useState(false);

  // Attachment Upload state
  const [uploadedAttachment, setUploadedAttachment] = useState<AttachmentMeta | null>(null);
  const [uploadCaption, setUploadCaption] = useState('');
  const [uploadCategory, setUploadCategory] = useState<BroadcastCategory>('GENERAL_NOTICE');
  const [extractedPreview, setExtractedPreview] = useState('');
  const [privacyWarning, setPrivacyWarning] = useState(false);
  const [privacyWarningMsg, setPrivacyWarningMsg] = useState('');
  const [privacyConfirmed, setPrivacyConfirmed] = useState(false);
  const [busyUpload, setBusyUpload] = useState(false);
  const [busyRemoveAttachment, setBusyRemoveAttachment] = useState(false);

  // 15-second Gmail-style post-send Undo bar state
  const [pendingUndo, setPendingUndo] = useState<{
    id: string;
    refNumber: string;
    recipientsCount: number;
    expiresAt: number;
  } | null>(null);
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(0);
  const [busyUndo, setBusyUndo] = useState(false);

  useEffect(() => {
    if (!pendingUndo) {
      setUndoSecondsLeft(0);
      return undefined;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((pendingUndo.expiresAt - Date.now()) / 1000));
      setUndoSecondsLeft(left);
      if (left <= 0) setPendingUndo(null);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [pendingUndo]);

  /**
   * Purpose: Cancel a newly published notice within its 15-second grace window and restore the draft back into the composer.
   * Inputs: None (uses pendingUndo state).
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /comm/broadcasts/:id/undo, restores form fields, and refreshes notice feed.
   */
  async function handleUndoSend() {
    if (!pendingUndo || busyUndo) return;
    setBusyUndo(true);
    onError('');
    try {
      const res = await apiFetch<{
        cancelledOutboxCount: number;
        draft: {
          title: string;
          body: string;
          category: BroadcastCategory;
          priority: CommPriority;
          formatMode: FormatMode;
          attachments: AttachmentMeta[];
          includeParents: boolean;
        };
      }>(`/comm/broadcasts/${pendingUndo.id}/undo`, csrf, { method: 'POST', body: '{}' });
      setPendingUndo(null);
      setTitle(res.draft.title);
      setRawBody(res.draft.body);
      setCategory(res.draft.category);
      setPriority(res.draft.priority);
      setFormatMode(res.draft.formatMode);
      setIncludeParents(res.draft.includeParents);
      if (res.draft.attachments[0]) setUploadedAttachment(res.draft.attachments[0]);
      setActiveTab('write');
      onNotice(`Notice undone (${res.cancelledOutboxCount} queued alert(s) cancelled). Draft restored below.`);
      onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not undo notice.');
    } finally {
      setBusyUndo(false);
    }
  }

  /**
   * Purpose: Remove an un-sent uploaded attachment and delete its orphaned temp GridFS file.
   * Inputs: None (reads uploadedAttachment state).
   * Outputs: Promise<void>.
   * Side Effects: Calls DELETE /comm/notices/attachments/:fileId and clears local attachment state.
   */
  async function handleRemoveAttachment() {
    if (!uploadedAttachment || busyRemoveAttachment) return;
    setBusyRemoveAttachment(true);
    onError('');
    try {
      await apiFetch(`/comm/notices/attachments/${uploadedAttachment.fileId}`, csrf, { method: 'DELETE' });
      setUploadedAttachment(null);
      setExtractedPreview('');
      setPrivacyWarning(false);
      setPrivacyWarningMsg('');
      setPrivacyConfirmed(false);
      onNotice('Attachment removed.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not remove attachment.');
    } finally {
      setBusyRemoveAttachment(false);
    }
  }

  // ERP Generator state (Exam Cell)
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [examLoading, setExamLoading] = useState(false);
  const [datesheetDraft, setDatesheetDraft] = useState<{
    refNumber: string;
    recipientsCount: number;
    formatted: FormattedPreview;
    rowsCount: number;
  } | null>(null);
  const [datesheetBody, setDatesheetBody] = useState('');
  const [expectedResultDate, setExpectedResultDate] = useState('');
  const [resultNote, setResultNote] = useState('');
  const [seatExamDate, setSeatExamDate] = useState('');
  const [seatShift, setSeatShift] = useState<'MORNING' | 'AFTERNOON' | 'EVENING'>('MORNING');
  const [seatRoom, setSeatRoom] = useState('R204');
  const [seatRows, setSeatRows] = useState('5');
  const [seatCols, setSeatCols] = useState('4');
  const [seatsPerBench, setSeatsPerBench] = useState('2');
  const [seatInterleave, setSeatInterleave] = useState(true);
  const [seatingDraft, setSeatingDraft] = useState<SeatingDraft | null>(null);
  const [busyErp, setBusyErp] = useState(false);

  const canExamGenerate = Boolean(
    actorMeta?.isExamAdmin || actorMeta?.isAdmin || actorMeta?.isPrincipal,
  );
  const canFinanceShortcut = Boolean(actorMeta?.isFinanceStaff || actorMeta?.isAdmin);
  const canAttendancePrefill = Boolean(
    actorMeta?.isHod || actorMeta?.isDean || actorMeta?.isFaculty || actorMeta?.isAdmin || actorMeta?.isPrincipal,
  );

  useEffect(() => {
    if (activeTab !== 'erp' || !canExamGenerate || exams.length > 0) return;
    let cancelled = false;
    setExamLoading(true);
    apiFetch<ExamSummary[]>('/exam/examinations', csrf)
      .then((rows) => {
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        setExams(list);
        if (list.length > 0) setSelectedExamId(list[0]._id);
      })
      .catch((err) => {
        if (!cancelled) onError(err instanceof Error ? err.message : 'Unable to load examinations.');
      })
      .finally(() => {
        if (!cancelled) setExamLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, canExamGenerate, csrf, apiFetch, exams.length, onError]);

  async function runPreviewAndDetect(nextMode: FormatMode = formatMode, overrideTitle?: string, overrideBody?: string, overrideCategory?: BroadcastCategory) {
    const activeTitle = (overrideTitle ?? title).trim();
    const activeBody = (overrideBody ?? rawBody).trim();
    const activeCategory = overrideCategory ?? category;
    if (!activeBody) {
      onError('Write a message first before formatting or detecting audience.');
      return;
    }
    onError('');
    setBusyPreview(true);
    setBusyResolve(true);
    try {
      const [fmt, aud] = await Promise.all([
        apiFetch<FormattedPreview>('/comm/notices/preview-format', csrf, {
          method: 'POST',
          body: JSON.stringify({
            title: activeTitle || 'Official Notice',
            body: activeBody,
            category: activeCategory,
            formatMode: nextMode,
          }),
        }),
        apiFetch<AudienceResolution>('/comm/notices/resolve-audience', csrf, {
          method: 'POST',
          body: JSON.stringify({
            title: activeTitle,
            body: activeBody,
            category: activeCategory,
            includeParents,
          }),
        }),
      ]);
      setPreview(fmt);
      setEditedBody(fmt.body);
      setResolution(aud);
      if (aud.confidence === 'LOW') {
        setManualOpen(true);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to preview or detect audience.');
    } finally {
      setBusyPreview(false);
      setBusyResolve(false);
    }
  }

  async function applyManualFilter() {
    const sourceText = rawBody.trim() || extractedPreview.trim() || uploadedAttachment?.filename || '';
    if (!sourceText) return;
    setBusyResolve(true);
    onError('');
    try {
      const manualOverride: {
        courseOfferingIds?: string[];
        semester?: number | null;
        section?: string;
        includeParents?: boolean;
      } = { includeParents };
      if (manualCourseId) manualOverride.courseOfferingIds = [manualCourseId];
      if (manualSemester) manualOverride.semester = Number(manualSemester);
      if (manualSection) manualOverride.section = manualSection;

      const aud = await apiFetch<AudienceResolution>('/comm/notices/resolve-audience', csrf, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim() || uploadedAttachment?.filename || '',
          body: sourceText,
          category,
          includeParents,
          manualOverride,
        }),
      });
      setResolution(aud);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Manual filter failed.');
    } finally {
      setBusyResolve(false);
    }
  }

  async function handleSend() {
    const activeTitle = title.trim() || uploadedAttachment?.filename || '';
    const activeBody = rawBody.trim() || uploadCaption.trim() || extractedPreview.trim() || '';
    if (!activeTitle || !activeBody) {
      onError('Provide both a notice title and message body.');
      return;
    }
    if (uploadedAttachment && privacyWarning && !privacyConfirmed) {
      onError('Confirm the privacy warning before sharing an attachment containing sensitive student data.');
      return;
    }
    setBusySend(true);
    onError('');
    try {
      const manualOverride =
        manualCourseId || manualSemester || manualSection
          ? {
              ...(manualCourseId ? { courseOfferingIds: [manualCourseId] } : {}),
              ...(manualSemester ? { semester: Number(manualSemester) } : {}),
              ...(manualSection ? { section: manualSection } : {}),
            }
          : undefined;

      const res = await apiFetch<{
        id: string;
        refNumber: string;
        status: string;
        undoWindowUntil?: string | null;
        recipientsCount: number;
      }>('/comm/notices/smart', csrf, {
        method: 'POST',
        body: JSON.stringify({
          title: activeTitle.slice(0, 160),
          body: activeBody.slice(0, 2500),
          editedFormattedBody: editedBody.trim() || undefined,
          category,
          priority,
          formatMode,
          includeParents,
          manualOverride,
          requestCommonPortalPush,
          ...(uploadedAttachment ? { attachments: [uploadedAttachment] } : {}),
        }),
      });

      if (res.status === 'APPROVED' && res.id) {
        const expiresAt = res.undoWindowUntil ? new Date(res.undoWindowUntil).getTime() : Date.now() + 15_000;
        setPendingUndo({
          id: res.id,
          refNumber: res.refNumber || '',
          recipientsCount: res.recipientsCount,
          expiresAt,
        });
      }
      onNotice(
        res.status === 'PENDING_HOD'
          ? `Submitted for HOD approval (${res.refNumber || 'Pending'}).`
          : `Sent${res.refNumber ? ` (${res.refNumber})` : ''} to ${res.recipientsCount} recipient(s) · alerts wait 15s for Undo.`,
      );
      setTitle('');
      setRawBody('');
      setPreview(null);
      setEditedBody('');
      setResolution(null);
      setManualCourseId('');
      setManualSemester('');
      setManualSection('');
      setManualOpen(false);
      setRequestCommonPortalPush(false);
      setUploadedAttachment(null);
      setUploadCaption('');
      setExtractedPreview('');
      setPrivacyWarning(false);
      setPrivacyWarningMsg('');
      setPrivacyConfirmed(false);
      onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to send smart notice.');
    } finally {
      setBusySend(false);
    }
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!ALLOWED_UPLOAD_MIMES.has(file.type)) {
      onError('Only JPEG, PNG, WebP images and PDF circulars are allowed.');
      return;
    }
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      onError('Attachment must be non-empty and at most 3 MB.');
      return;
    }

    setBusyUpload(true);
    setPrivacyConfirmed(false);
    onError('');
    try {
      const previousFileId = uploadedAttachment?.fileId ?? null;
      const dataBase64 = await fileToBase64(file);
      const res = await apiFetch<{
        attachment: AttachmentMeta;
        extractedTextPreview: string;
        privacyWarning: boolean;
        privacyWarningMessage: string;
        suggestedAudience: AudienceResolution | null;
      }>('/comm/notices/attachments', csrf, {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type,
          dataBase64,
          caption: uploadCaption.trim(),
          category: uploadCategory,
        }),
      });
      if (previousFileId && previousFileId !== res.attachment.fileId) {
        void apiFetch(`/comm/notices/attachments/${previousFileId}`, csrf, { method: 'DELETE' }).catch(() => undefined);
      }
      setUploadedAttachment(res.attachment);
      setExtractedPreview(res.extractedTextPreview);
      setPrivacyWarning(res.privacyWarning);
      setPrivacyWarningMsg(res.privacyWarningMessage);
      setCategory(uploadCategory);
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 160));
      if (!rawBody.trim() && (uploadCaption.trim() || res.extractedTextPreview)) {
        setRawBody((uploadCaption.trim() || res.extractedTextPreview).slice(0, 2500));
      }
      if (res.suggestedAudience) {
        setResolution(res.suggestedAudience);
        if (res.suggestedAudience.confidence === 'LOW') setManualOpen(true);
      }
      onNotice(`Uploaded ${res.attachment.filename}. Verify audience below before sending.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Attachment upload failed.');
    } finally {
      setBusyUpload(false);
    }
  }

  async function handleBuildDatesheet() {
    if (!selectedExamId) return;
    setBusyErp(true);
    onError('');
    try {
      const draft = await apiFetch<{
        refNumber: string;
        recipientsCount: number;
        formatted: FormattedPreview;
        rowsCount: number;
      }>(`/exam/examinations/${selectedExamId}/datesheet-draft`, csrf);
      setDatesheetDraft(draft);
      setDatesheetBody(draft.formatted.body);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not build datesheet draft.');
    } finally {
      setBusyErp(false);
    }
  }

  async function handlePublishDatesheet() {
    if (!selectedExamId) return;
    setBusyErp(true);
    onError('');
    try {
      const res = await apiFetch<{ refNumber: string; recipientsCount: number }>(
        `/exam/examinations/${selectedExamId}/publish-datesheet`,
        csrf,
        { method: 'POST', body: JSON.stringify({ editedBody: datesheetBody.trim() || undefined }) },
      );
      setDatesheetDraft(null);
      onNotice(`Published Datesheet ${res.refNumber} to ${res.recipientsCount} student(s).`);
      onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not publish datesheet.');
    } finally {
      setBusyErp(false);
    }
  }

  async function handleAnnounceResultDate() {
    if (!selectedExamId || !expectedResultDate) {
      onError('Select an examination and expected result date.');
      return;
    }
    setBusyErp(true);
    onError('');
    try {
      const res = await apiFetch<{ notifiedCount: number; expectedResultDate: string }>(
        `/exam/examinations/${selectedExamId}/announce-result-date`,
        csrf,
        {
          method: 'POST',
          body: JSON.stringify({
            expectedResultDate,
            note: resultNote.trim() || undefined,
            publishNotice: true,
          }),
        },
      );
      onNotice(`Announced expected result date (${expectedResultDate}) to ${res.notifiedCount} student(s).`);
      setResultNote('');
      onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to announce expected result date.');
    } finally {
      setBusyErp(false);
    }
  }

  async function handleGenerateSeating() {
    if (!selectedExamId || !seatExamDate || !seatRoom.trim()) {
      onError('Select an exam, date, and room number.');
      return;
    }
    setBusyErp(true);
    onError('');
    try {
      const draft = await apiFetch<SeatingDraft>('/exam/seating-plans/generate', csrf, {
        method: 'POST',
        body: JSON.stringify({
          examinationId: selectedExamId,
          examDate: seatExamDate,
          shift: seatShift,
          interleaveBySubject: seatInterleave,
          rooms: [
            {
              roomNumber: seatRoom.trim(),
              rows: Number(seatRows) || 5,
              cols: Number(seatCols) || 4,
              seatsPerBench: Number(seatsPerBench) || 2,
            },
          ],
        }),
      });
      setSeatingDraft(draft);
      onNotice(`Generated draft seating plan for ${draft.allocations.length} student(s).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not generate seating plan.');
    } finally {
      setBusyErp(false);
    }
  }

  async function handlePublishSeating() {
    if (!seatingDraft) return;
    setBusyErp(true);
    onError('');
    try {
      const res = await apiFetch<{ allocatedCount: number }>(`/exam/seating-plans/${seatingDraft._id}/publish`, csrf, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSeatingDraft(null);
      onNotice(`Published seating plan, synced Admit Cards & queued seat alerts for ${res.allocatedCount} student(s).`);
      onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not publish seating plan.');
    } finally {
      setBusyErp(false);
    }
  }

  function applyLowAttendancePrefill() {
    const nextTitle = 'Low Attendance Advisory';
    const nextBody =
      'Students with attendance below the mandatory 75% requirement are requested to meet their Class Mentor immediately and attend all upcoming lectures without fail.';
    setTitle(nextTitle);
    setRawBody(nextBody);
    setCategory('LOW_ATTENDANCE');
    setPriority('HIGH');
    setFormatMode('FORMAL');
    setActiveTab('write');
    void runPreviewAndDetect('FORMAL', nextTitle, nextBody, 'LOW_ATTENDANCE');
  }

  const audienceBar = resolution && (
    <div style={{ border: '1px solid var(--border-grid)', padding: '10px 12px', background: 'var(--bg-paper)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <StatusBadge
            status={`Confidence: ${resolution.confidence}`}
            tone={resolution.confidence === 'HIGH' ? 'success' : resolution.confidence === 'MEDIUM' ? 'warning' : 'danger'}
          />
          <span style={{ fontSize: '13px', fontWeight: 600 }}>{resolution.detectedSummary}</span>
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className="btn btn-sm" onClick={() => setViewRecipientsOpen(true)}>
            View
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setManualOpen((o) => !o)}>
            {manualOpen ? 'Hide Manual Edit' : 'Edit Manually'}
          </button>
        </div>
      </div>
      {resolution.outOfScopeBlockedSummary && (
        <div style={{ marginTop: '8px' }}>
          <InlineNotice tone="warning">{resolution.outOfScopeBlockedSummary}</InlineNotice>
        </div>
      )}
      {manualOpen && (
        <div style={{ marginTop: '10px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', alignItems: 'end' }}>
          <FormField label="Course (Your Scope)">
            <select className="input" value={manualCourseId} onChange={(e) => setManualCourseId(e.target.value)}>
              <option value="">Auto / All Allowed</option>
              {resolution.selectableManualOptions.courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.courseCode} — {c.classId} (Sem {c.semester})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Semester">
            <select className="input" value={manualSemester} onChange={(e) => setManualSemester(e.target.value)}>
              <option value="">Any</option>
              {resolution.selectableManualOptions.semesters.map((s) => (
                <option key={s} value={String(s)}>Sem {s}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Section">
            <select className="input" value={manualSection} onChange={(e) => setManualSection(e.target.value)}>
              <option value="">Any</option>
              {resolution.selectableManualOptions.sections.map((sec) => (
                <option key={sec} value={sec}>Sec {sec}</option>
              ))}
            </select>
          </FormField>
          <button type="button" className="btn btn-sm" onClick={() => void applyManualFilter()} disabled={busyResolve}>
            Apply Scope Filter
          </button>
        </div>
      )}
    </div>
  );

  return (
    <SectionBlock
      title="Smart Notice Studio"
      caption="Write roughly, auto-generate from ERP records, or upload an official Photo/PDF circular with scope-isolated audience verification."
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', borderBottom: '1px solid var(--border-grid)', paddingBottom: '10px' }}>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'write' ? 'btn-primary' : ''}`}
            onClick={() => setActiveTab('write')}
          >
            Write &amp; Format
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'erp' ? 'btn-primary' : ''}`}
            onClick={() => setActiveTab('erp')}
          >
            Generate from ERP
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'upload' ? 'btn-primary' : ''}`}
            onClick={() => setActiveTab('upload')}
          >
            Upload Photo / PDF
          </button>
        </div>

        {activeTab === 'write' && (
          <>
            {uploadedAttachment && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
                <span style={{ fontSize: '12px' }}>
                  Attached {uploadedAttachment.kind}: <strong>{uploadedAttachment.filename}</strong> ({Math.ceil(uploadedAttachment.sizeBytes / 1024)} KB)
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setUploadedAttachment(null);
                    setPrivacyWarning(false);
                    setPrivacyConfirmed(false);
                  }}
                >
                  Remove
                </button>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
              <FormField label="Notice Title">
                <input
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Tomorrow 10 AM class shifted to 12 PM"
                  maxLength={160}
                />
              </FormField>
              <FormField label="Category">
                <select className="input" value={category} onChange={(e) => setCategory(e.target.value as BroadcastCategory)}>
                  <option value="GENERAL_NOTICE">General Notice</option>
                  <option value="LOW_ATTENDANCE">Attendance Advisory</option>
                  <option value="EXAM_NOTICE">Exam Notice</option>
                  <option value="DATESHEET">Datesheet</option>
                  <option value="FINE_ALERT">Fee / Fine Alert</option>
                  <option value="URGENT_CIRCULAR">Urgent Circular</option>
                </select>
              </FormField>
              <FormField label="Priority">
                <select className="input" value={priority} onChange={(e) => setPriority(e.target.value as CommPriority)}>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </select>
              </FormField>
            </div>

            <FormField label="Message (Hinglish or rough note works — auto-detects class, roll numbers, sem & time)">
              <textarea
                className="input"
                rows={3}
                value={rawBody}
                onChange={(e) => setRawBody(e.target.value)}
                placeholder="e.g. BCA Sem 4 Sec A — kal 10 baje ki DBMS class 12 baje Room 204 me hogi."
                maxLength={2500}
              />
            </FormField>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${formatMode === 'FORMAL' ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setFormatMode('FORMAL');
                    if (rawBody.trim()) void runPreviewAndDetect('FORMAL');
                  }}
                >
                  Formal Circular
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${formatMode === 'INFORMAL' ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setFormatMode('INFORMAL');
                    if (rawBody.trim()) void runPreviewAndDetect('INFORMAL');
                  }}
                >
                  Quick Class Note
                </button>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', marginLeft: '6px' }}>
                  <input
                    type="checkbox"
                    checked={includeParents}
                    onChange={(e) => setIncludeParents(e.target.checked)}
                  />
                  Include Guardians
                </label>
                {!canDirectCollegePush && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                    <input
                      type="checkbox"
                      checked={requestCommonPortalPush}
                      onChange={(e) => setRequestCommonPortalPush(e.target.checked)}
                    />
                    Request Common Portal / Dept Push (HOD Approval)
                  </label>
                )}
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyPreview || busyResolve || !rawBody.trim()}
                  onClick={() => void runPreviewAndDetect()}
                >
                  {busyPreview || busyResolve ? 'Analyzing…' : 'Format & Detect Audience'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busySend || !title.trim() || !rawBody.trim()}
                  onClick={() => void handleSend()}
                >
                  {busySend ? 'Sending…' : requestCommonPortalPush && !canDirectCollegePush ? 'Submit for HOD Approval' : 'Send Notice'}
                </button>
              </div>
            </div>

            {audienceBar}

            {preview && (
              <div style={{ border: '1px solid var(--border-grid)', padding: '12px', background: 'var(--bg-surface)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--ink-secondary)', marginBottom: '6px' }}>
                  <span>{preview.header}</span>
                  <span>{preview.refNumber ? `Ref: ${preview.refNumber} · ` : ''}{preview.dateLabel}</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: '14px', marginBottom: '8px' }}>{preview.subject}</div>
                <textarea
                  className="input"
                  rows={5}
                  value={editedBody}
                  onChange={(e) => setEditedBody(e.target.value)}
                />
                <div style={{ fontSize: '11px', color: 'var(--ink-secondary)', marginTop: '6px' }}>
                  Issued by: <strong>{preview.issuedByName}</strong> — {preview.issuedByDesignation}
                </div>
              </div>
            )}
          </>
        )}

        {activeTab === 'erp' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {canExamGenerate && (
              <div style={{ border: '1px solid var(--border-grid)', padding: '12px', background: 'var(--bg-paper)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ fontWeight: 600, fontSize: '13px' }}>Examination Cell Generators</div>
                {examLoading ? (
                  <p style={{ fontSize: '12px', color: 'var(--ink-secondary)' }}>Loading examinations…</p>
                ) : exams.length === 0 ? (
                  <InlineNotice tone="info">No examinations found yet. Create an examination inside the Exam Portal first.</InlineNotice>
                ) : (
                  <>
                    <FormField label="Select Examination">
                      <select className="input" value={selectedExamId} onChange={(e) => setSelectedExamId(e.target.value)}>
                        {exams.map((ex) => (
                          <option key={ex._id} value={ex._id}>
                            {ex.examCode} — {ex.title} (Sem {ex.semester})
                          </option>
                        ))}
                      </select>
                    </FormField>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                      <div style={{ border: '1px solid var(--border-grid)', padding: '10px', background: 'var(--bg-surface)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontWeight: 600, fontSize: '12px' }}>1-Click Datesheet Circular</div>
                        <button type="button" className="btn btn-sm" disabled={busyErp} onClick={() => void handleBuildDatesheet()}>
                          Build Datesheet Preview
                        </button>
                      </div>

                      <div style={{ border: '1px solid var(--border-grid)', padding: '10px', background: 'var(--bg-surface)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontWeight: 600, fontSize: '12px' }}>Expected Result Date</div>
                        <input className="input" type="date" value={expectedResultDate} onChange={(e) => setExpectedResultDate(e.target.value)} />
                        <input className="input" placeholder="Optional note" value={resultNote} onChange={(e) => setResultNote(e.target.value)} maxLength={400} />
                        <button type="button" className="btn btn-sm btn-primary" disabled={busyErp || !expectedResultDate} onClick={() => void handleAnnounceResultDate()}>
                          Announce Result Date
                        </button>
                      </div>

                      <div style={{ border: '1px solid var(--border-grid)', padding: '10px', background: 'var(--bg-surface)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontWeight: 600, fontSize: '12px' }}>Bench-Wise Seating Plan</div>
                        <input className="input" type="date" value={seatExamDate} onChange={(e) => setSeatExamDate(e.target.value)} />
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                          <input className="input" placeholder="Room" value={seatRoom} onChange={(e) => setSeatRoom(e.target.value)} />
                          <select className="input" value={seatShift} onChange={(e) => setSeatShift(e.target.value as 'MORNING' | 'AFTERNOON' | 'EVENING')}>
                            <option value="MORNING">Morning</option>
                            <option value="AFTERNOON">Afternoon</option>
                            <option value="EVENING">Evening</option>
                          </select>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                          <input className="input" type="number" min={1} max={40} title="Rows" value={seatRows} onChange={(e) => setSeatRows(e.target.value)} />
                          <input className="input" type="number" min={1} max={30} title="Cols" value={seatCols} onChange={(e) => setSeatCols(e.target.value)} />
                          <input className="input" type="number" min={1} max={4} title="Seats/Bench" value={seatsPerBench} onChange={(e) => setSeatsPerBench(e.target.value)} />
                        </div>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                          <input type="checkbox" checked={seatInterleave} onChange={(e) => setSeatInterleave(e.target.checked)} />
                          Interleave subjects
                        </label>
                        <button type="button" className="btn btn-sm" disabled={busyErp || !seatExamDate} onClick={() => void handleGenerateSeating()}>
                          Generate Draft Plan
                        </button>
                      </div>
                    </div>

                    {datesheetDraft && (
                      <div style={{ border: '1px solid var(--border-grid)', padding: '10px', background: 'var(--bg-surface)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 600 }}>
                          {datesheetDraft.refNumber} · {datesheetDraft.rowsCount} slot(s) · {datesheetDraft.recipientsCount} student(s)
                        </div>
                        <textarea className="input" rows={6} value={datesheetBody} onChange={(e) => setDatesheetBody(e.target.value)} />
                        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                          <button type="button" className="btn btn-sm" onClick={() => setDatesheetDraft(null)}>Cancel</button>
                          <button type="button" className="btn btn-sm btn-primary" disabled={busyErp} onClick={() => void handlePublishDatesheet()}>
                            Publish Datesheet
                          </button>
                        </div>
                      </div>
                    )}

                    {seatingDraft && (
                      <div style={{ border: '1px solid var(--border-grid)', padding: '10px', background: 'var(--bg-surface)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 600 }}>
                          Draft Seating Plan: {seatingDraft.allocations.length} student(s) allocated
                        </div>
                        <div style={{ maxHeight: '160px', overflowY: 'auto' }}>
                          <table className="data-table">
                            <thead>
                              <tr>
                                <th>Roll No</th>
                                <th>Subject</th>
                                <th>Seat</th>
                              </tr>
                            </thead>
                            <tbody>
                              {seatingDraft.allocations.slice(0, 20).map((a) => (
                                <tr key={a.studentId}>
                                  <td className="tabular-nums">{a.rollNo}</td>
                                  <td>{a.courseCode}</td>
                                  <td>{a.seatLabel}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                          <button type="button" className="btn btn-sm" onClick={() => setSeatingDraft(null)}>Discard</button>
                          <button type="button" className="btn btn-sm btn-primary" disabled={busyErp} onClick={() => void handlePublishSeating()}>
                            Publish Plan &amp; Sync Admit Cards
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
              {canFinanceShortcut && (
                <div style={{ border: '1px solid var(--border-grid)', padding: '12px', background: 'var(--bg-paper)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontWeight: 600, fontSize: '13px' }}>Finance Fee Due Reminders</div>
                  <p style={{ fontSize: '12px', color: 'var(--ink-secondary)', margin: 0 }}>
                    Open the <strong>Fee notices</strong> tab in the Finance Portal sidebar to filter overdue invoices and dispatch Student + Parent reminders.
                  </p>
                </div>
              )}

              {canAttendancePrefill && (
                <div style={{ border: '1px solid var(--border-grid)', padding: '12px', background: 'var(--bg-paper)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontWeight: 600, fontSize: '13px' }}>Low Attendance Warning</div>
                  <p style={{ fontSize: '12px', color: 'var(--ink-secondary)', margin: 0 }}>
                    Pre-fill a formal 75% attendance advisory draft and verify recipients strictly inside your scope.
                  </p>
                  <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={applyLowAttendancePrefill}>
                    Load Advisory Draft
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'upload' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
              <FormField label="Notice Category">
                <select className="input" value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value as BroadcastCategory)}>
                  <option value="GENERAL_NOTICE">General Notice</option>
                  <option value="DATESHEET">Datesheet</option>
                  <option value="EXAM_NOTICE">Exam Notice</option>
                  <option value="LOW_ATTENDANCE">Attendance Advisory</option>
                  <option value="FINE_ALERT">Fee / Fine Alert</option>
                  <option value="URGENT_CIRCULAR">Urgent Circular</option>
                </select>
              </FormField>
              <FormField label="Caption / Clues (helps detect audience)">
                <input
                  className="input"
                  value={uploadCaption}
                  onChange={(e) => setUploadCaption(e.target.value)}
                  placeholder="e.g. BCA Sem 4 Sec A revised schedule"
                  maxLength={1000}
                />
              </FormField>
            </div>

            <div style={{ border: '1px dashed var(--border-grid)', padding: '16px', background: 'var(--bg-paper)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <div style={{ fontSize: '12px', color: 'var(--ink-secondary)' }}>
                Upload signed circular Photo (JPEG/PNG/WebP) or digital PDF (max 3 MB). Stored privately in GridFS for authorized recipients only.
              </div>
              <label className="btn btn-sm" style={{ cursor: busyUpload ? 'wait' : 'pointer' }}>
                {busyUpload ? 'Uploading…' : 'Choose Photo / PDF'}
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf"
                  disabled={busyUpload}
                  onChange={(e) => void handleFileSelect(e)}
                  style={{ display: 'none' }}
                />
              </label>
            </div>

            {uploadedAttachment && (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between', border: '1px solid var(--border-grid)', padding: '8px 12px', background: 'var(--bg-surface)' }}>
                  <span style={{ fontSize: '13px' }}>
                    <strong>{uploadedAttachment.filename}</strong> ({uploadedAttachment.kind}, {Math.ceil(uploadedAttachment.sizeBytes / 1024)} KB)
                  </span>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-sm" onClick={() => setActiveTab('write')}>
                      Edit Full Circular
                    </button>
                    <label className="btn btn-sm" style={{ cursor: busyUpload ? 'wait' : 'pointer' }}>
                      {busyUpload ? 'Replacing…' : 'Replace File'}
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp,.pdf"
                        disabled={busyUpload}
                        onChange={(e) => void handleFileSelect(e)}
                        style={{ display: 'none' }}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ color: 'var(--accent-red)', borderColor: 'rgba(178, 58, 58, 0.35)' }}
                      disabled={busyRemoveAttachment}
                      onClick={() => void handleRemoveAttachment()}
                    >
                      {busyRemoveAttachment ? 'Removing…' : 'Remove'}
                    </button>
                  </div>
                </div>

                {extractedPreview && (
                  <div style={{ border: '1px solid var(--border-grid)', padding: '10px 12px', background: 'var(--bg-surface)' }}>
                    <div style={{ fontSize: '11px', color: 'var(--ink-secondary)', marginBottom: '4px' }}>Extracted Text Clues</div>
                    <div style={{ fontSize: '12px', whiteSpace: 'pre-wrap' }}>{extractedPreview}</div>
                  </div>
                )}

                {privacyWarning && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <InlineNotice tone="warning">{privacyWarningMsg}</InlineNotice>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                      <input
                        type="checkbox"
                        checked={privacyConfirmed}
                        onChange={(e) => setPrivacyConfirmed(e.target.checked)}
                      />
                      I confirm sharing this full attachment with the verified audience below.
                    </label>
                  </div>
                )}

                {audienceBar}

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busySend || (privacyWarning && !privacyConfirmed)}
                    onClick={() => void handleSend()}
                  >
                    {busySend ? 'Sending…' : 'Publish Circular Attachment'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {pendingUndo && undoSecondsLeft > 0 && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 18,
            right: 18,
            zIndex: 90,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            background: 'var(--ink-primary)',
            color: '#fff',
            borderRadius: 'var(--radius-xs)',
            boxShadow: 'var(--shadow-soft)',
            fontSize: 13,
          }}
        >
          <span>
            Notice sent{pendingUndo.refNumber ? ` (${pendingUndo.refNumber})` : ''}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            style={{ background: '#fff', color: 'var(--ink-primary)', fontWeight: 700 }}
            disabled={busyUndo}
            onClick={() => void handleUndoSend()}
          >
            {busyUndo ? 'Undoing…' : `Undo (${undoSecondsLeft}s)`}
          </button>
        </div>
      )}

      {viewRecipientsOpen && resolution && (
        <DialogModal title={`Matched Recipients (${resolution.recipientsCount})`} onClose={() => setViewRecipientsOpen(false)}>
          <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Name</th>
                  <th>Class</th>
                </tr>
              </thead>
              <tbody>
                {resolution.sampleRecipients.map((r) => (
                  <tr key={r.userId}>
                    <td className="tabular-nums">{r.rollNumber}</td>
                    <td>{r.fullName}</td>
                    <td>{r.classId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {resolution.recipientsCount > resolution.sampleRecipients.length && (
            <div className="helper" style={{ marginTop: '8px' }}>
              Showing first {resolution.sampleRecipients.length} of {resolution.recipientsCount} authorized student(s).
            </div>
          )}
        </DialogModal>
      )}
    </SectionBlock>
  );
}
