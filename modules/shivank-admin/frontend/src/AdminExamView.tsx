import { useCallback, useEffect, useState } from 'react';
import {
  EmptyState,
  FilterToolbar,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatStrip,
  StatusBadge,
} from '../../../../shared/components/src';

type ExamOverviewPayload = {
  scope: 'college_wide' | 'department_scoped';
  summary: {
    totalExaminations: number;
    scheduledOrOngoing: number;
    publishedTimetables: number;
    publishedResults: number;
    pendingRevaluations: number;
  };
  examinations: Array<{
    id: string;
    examCode: string;
    title: string;
    academicYear: string;
    semester: number;
    examType: string;
    status: string;
    departmentLabel: string;
    startDate: string;
    endDate: string;
    durationMinutes: number;
  }>;
  timetables: Array<{
    id: string;
    subjectCode: string;
    subjectTitle: string;
    departmentLabel: string;
    semester: number;
    examDate: string;
    startTime: string;
    endTime: string;
    roomNumber: string;
    isPublished: boolean;
  }>;
  results: Array<{
    id: string;
    studentId: string;
    rollNumber: string;
    studentName: string;
    classId: string;
    semester: number;
    percentage: number;
    sgpa: number;
    resultStatus: string;
    isPublished: boolean;
  }>;
  revaluations: Array<{
    id: string;
    requestNumber: string;
    studentId: string;
    studentName: string;
    subjectCode: string;
    requestType: string;
    status: string;
    originalTotalMarks: number;
    revisedTotalMarks: number | null;
  }>;
  notifications: Array<{
    id: string;
    title: string;
    message: string;
    category: string;
    isPinned: boolean;
    createdByName: string;
    createdAt: string;
  }>;
};

function formatDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Purpose: Render live Examination Cell oversight inside Admin Portal Operations -> Examinations.
 * Inputs: Search query, refresh counter, and optional portalSwitcher to jump directly into /exam.
 * Outputs: Swiss Academic view showing exam schedules, timetables, results, revaluations, and exam notices.
 * Side Effects: Fetches GET /api/admin/examinations/overview.
 */
export function AdminExaminationsView({
  query,
  refresh,
}: {
  query: string;
  refresh: number;
}) {
  const [data, setData] = useState<ExamOverviewPayload | null>(null);
  const [status, setStatus] = useState('ALL');
  const [tab, setTab] = useState<'examinations' | 'timetables' | 'results' | 'revaluations' | 'notices'>('examinations');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const examPortalHref = '/exam';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ status });
      if (query.trim()) params.set('q', query.trim());
      const res = await fetch(`/api/admin/examinations/overview?${params}`, { credentials: 'include' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to load examinations overview.');
      setData(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load examinations overview.');
    } finally {
      setLoading(false);
    }
  }, [query, status]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  const summary = data?.summary;

  return (
    <>
      <PageHeader
        eyebrow="EXAMINATION CELL OVERSIGHT"
        title="Examinations"
        subtitle="Live examination schedules, timetables, published results, and revaluation requests from Examination Cell."
        actions={
          <a className="btn btn-primary" href={examPortalHref}>
            Open Exam Cell Portal
          </a>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Total exams', value: summary ? summary.totalExaminations : '—', note: data?.scope === 'college_wide' ? 'College-wide' : 'Department scope' },
          { label: 'Scheduled / ongoing', value: summary ? summary.scheduledOrOngoing : '—', note: 'Active exam cycles' },
          { label: 'Published timetables', value: summary ? summary.publishedTimetables : '—', note: 'Live subject dates' },
          { label: 'Published results', value: summary ? summary.publishedResults : '—', note: 'Student mark sheets' },
          { label: 'Pending revaluations', value: summary ? summary.pendingRevaluations : '—', note: 'Submitted / in review' },
        ]}
      />

      <FilterToolbar
        left={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {(['examinations', 'timetables', 'results', 'revaluations', 'notices'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className={`btn ${tab === key ? 'btn-primary' : ''}`}
                onClick={() => setTab(key)}
              >
                {key === 'examinations'
                  ? 'Examinations'
                  : key === 'timetables'
                    ? 'Timetables'
                    : key === 'results'
                      ? 'Results'
                      : key === 'revaluations'
                        ? 'Revaluations'
                        : 'Exam Notices'}
              </button>
            ))}
          </div>
        }
        right={
          tab === 'examinations' ? (
            <select className="input" aria-label="Filter by exam status" value={status} onChange={(e) => setStatus(e.target.value)} style={{ maxWidth: 200 }}>
              <option value="ALL">All statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="ONGOING">Ongoing</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          ) : undefined
        }
      />

      {tab === 'examinations' && (
        <SectionBlock title="Examination cycles" caption="Connected live to nishta-exam Examination records" flushBody>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code & Title</th>
                  <th>Type</th>
                  <th>Department</th>
                  <th>Sem / Year</th>
                  <th>Window</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(data?.examinations ?? []).map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="primary-text">{item.title}</div>
                      <div className="secondary-text tabular-nums">{item.examCode}</div>
                    </td>
                    <td>{item.examType}</td>
                    <td>{item.departmentLabel}</td>
                    <td className="tabular-nums">Sem {item.semester} · {item.academicYear}</td>
                    <td className="tabular-nums">{formatDate(item.startDate)} – {formatDate(item.endDate)}</td>
                    <td><StatusBadge status={item.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loading && <EmptyState message="Loading examinations…" />}
            {!loading && !(data?.examinations.length) && <EmptyState message="No examinations found." />}
          </div>
        </SectionBlock>
      )}

      {tab === 'timetables' && (
        <SectionBlock title="Exam timetable slots" caption="Subject-wise schedule and hall allocation" flushBody>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Department</th>
                  <th>Semester</th>
                  <th>Date & Time</th>
                  <th>Room</th>
                  <th>Visibility</th>
                </tr>
              </thead>
              <tbody>
                {(data?.timetables ?? []).map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="primary-text">{item.subjectTitle}</div>
                      <div className="secondary-text tabular-nums">{item.subjectCode}</div>
                    </td>
                    <td>{item.departmentLabel}</td>
                    <td className="tabular-nums">Sem {item.semester}</td>
                    <td className="tabular-nums">{formatDate(item.examDate)} · {item.startTime}–{item.endTime}</td>
                    <td className="tabular-nums">{item.roomNumber}</td>
                    <td><StatusBadge status={item.isPublished ? 'PUBLISHED' : 'DRAFT'} tone={item.isPublished ? 'success' : 'neutral'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && !(data?.timetables.length) && <EmptyState message="No exam timetable slots found." />}
          </div>
        </SectionBlock>
      )}

      {tab === 'results' && (
        <SectionBlock title="Published & draft results" caption="Recent student semester result summaries" flushBody>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Class / Sem</th>
                  <th>Percentage</th>
                  <th>SGPA</th>
                  <th>Outcome</th>
                  <th>Visibility</th>
                </tr>
              </thead>
              <tbody>
                {(data?.results ?? []).map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="primary-text">{item.studentName}</div>
                      <div className="secondary-text tabular-nums">{item.rollNumber} · {item.studentId}</div>
                    </td>
                    <td className="tabular-nums">{item.classId} · Sem {item.semester}</td>
                    <td className="tabular-nums">{item.percentage.toFixed(1)}%</td>
                    <td className="tabular-nums">{item.sgpa.toFixed(2)}</td>
                    <td><StatusBadge status={item.resultStatus} /></td>
                    <td><StatusBadge status={item.isPublished ? 'PUBLISHED' : 'DRAFT'} tone={item.isPublished ? 'success' : 'neutral'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && !(data?.results.length) && <EmptyState message="No exam results found." />}
          </div>
        </SectionBlock>
      )}

      {tab === 'revaluations' && (
        <SectionBlock title="Revaluation & rechecking requests" caption="Student review requests tracked by Examination Cell" flushBody>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Request #</th>
                  <th>Student</th>
                  <th>Subject</th>
                  <th>Type</th>
                  <th>Marks (Orig → Rev)</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(data?.revaluations ?? []).map((item) => (
                  <tr key={item.id}>
                    <td className="tabular-nums primary-text">{item.requestNumber}</td>
                    <td>
                      <div className="primary-text">{item.studentName}</div>
                      <div className="secondary-text tabular-nums">{item.studentId}</div>
                    </td>
                    <td className="tabular-nums">{item.subjectCode}</td>
                    <td>{item.requestType}</td>
                    <td className="tabular-nums">{item.originalTotalMarks} → {item.revisedTotalMarks ?? 'Pending'}</td>
                    <td><StatusBadge status={item.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && !(data?.revaluations.length) && <EmptyState message="No revaluation requests found." />}
          </div>
        </SectionBlock>
      )}

      {tab === 'notices' && (
        <SectionBlock title="Examination Cell notices" caption="Announcements published from Examination Cell" flushBody>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Title & Message</th>
                  <th>Category</th>
                  <th>By</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {(data?.notifications ?? []).map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="primary-text">{item.title}</div>
                      <div className="secondary-text">{item.message}</div>
                    </td>
                    <td><StatusBadge status={item.category} tone="neutral" /></td>
                    <td>{item.createdByName}</td>
                    <td className="tabular-nums">{formatDate(item.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && !(data?.notifications.length) && <EmptyState message="No examination notices found." />}
          </div>
        </SectionBlock>
      )}
    </>
  );
}
