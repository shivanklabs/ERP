import { useCallback, useEffect, useState } from 'react';
import {
  EmptyState,
  InlineNotice,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import type { QrSessionSummaryDto, TeacherSessionDetailDto } from '../../shared/types';
import { formatQrFlag, qrApiRequest } from './qrClient';
import './qrAttendance.css';

interface DeptRow {
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  sessionsCount: number;
  activeCount: number;
  present: number;
  absent: number;
  flagged: number;
  proxies: number;
}

interface CourseRow {
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  sessionsCount: number;
  present: number;
  absent: number;
  flagged: number;
  proxies: number;
}

type DrilldownResponse =
  | { level: 'departments'; items: DeptRow[] }
  | { level: 'courses'; items: CourseRow[] }
  | { level: 'sessions'; items: QrSessionSummaryDto[] }
  | { level: 'session'; detail: TeacherSessionDetailDto };

function pct(present: number, absent: number): string {
  const total = present + absent;
  if (total <= 0) return '—';
  return `${Math.round((present / total) * 1000) / 10}%`;
}

/**
 * Purpose: Top-down Admin/HOD drill-down report for Smart Anti-Proxy QR Attendance:
 * Department -> Course / Subject -> Class/Section Sessions -> Student Record & Audit Log.
 * Inputs: None (reads scoped data from /api/attendance/reports/drilldown based on actor role).
 * Outputs: Interactive breadcrumb drill-down SectionBlock.
 * Side Effects: Read-only GET requests to /api/attendance/reports/drilldown.
 */
export function AdminQrAttendanceReports() {
  const [selectedDept, setSelectedDept] = useState<{ id: string; label: string } | null>(null);
  const [selectedCourse, setSelectedCourse] = useState<{ id: string; label: string } | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [data, setData] = useState<DrilldownResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (selectedSessionId) qs.set('sessionId', selectedSessionId);
      else if (selectedCourse) {
        if (selectedDept) qs.set('departmentId', selectedDept.id);
        qs.set('courseOfferingId', selectedCourse.id);
      } else if (selectedDept) {
        qs.set('departmentId', selectedDept.id);
      }
      const res = await qrApiRequest<DrilldownResponse>(`/attendance/reports/drilldown?${qs.toString()}`);
      setData(res);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load QR attendance drill-down.');
    } finally {
      setLoading(false);
    }
  }, [selectedDept, selectedCourse, selectedSessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <SectionBlock
      title="QR Attendance & Anti-Proxy Reports (Top-Down Drill-Down)"
      caption="Department → Course / Subject → Session → Student Record with GPS flags and audit trail."
      action={<button type="button" className="btn btn-light" disabled={loading} onClick={() => void load()}>{loading ? 'Refreshing…' : 'Refresh'}</button>}
    >
      <div className="qr-breadcrumb">
        <button type="button" onClick={() => { setSelectedDept(null); setSelectedCourse(null); setSelectedSessionId(null); }}>
          All Departments
        </button>
        {selectedDept && (
          <>
            <span>/</span>
            <button type="button" onClick={() => { setSelectedCourse(null); setSelectedSessionId(null); }}>
              {selectedDept.label}
            </button>
          </>
        )}
        {selectedCourse && (
          <>
            <span>/</span>
            <button type="button" onClick={() => setSelectedSessionId(null)}>
              {selectedCourse.label}
            </button>
          </>
        )}
        {selectedSessionId && (
          <>
            <span>/</span>
            <strong>Session Detail</strong>
          </>
        )}
      </div>

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      {loading || !data ? (
        <p style={{ fontSize: 13 }}>Loading drill-down data…</p>
      ) : data.level === 'departments' ? (
        data.items.length === 0 ? (
          <EmptyState title="No departments found" description="Departments appear once configured in Admin." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Department</th>
                  <th>QR Sessions</th>
                  <th>Active Now</th>
                  <th>Avg Attendance</th>
                  <th>Flags</th>
                  <th>Proxies</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((d) => (
                  <tr key={d.departmentId}>
                    <td><strong>{d.departmentCode}</strong> · {d.departmentName}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{d.sessionsCount}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {d.activeCount > 0 ? <StatusBadge tone="warning">{d.activeCount} Live</StatusBadge> : '0'}
                    </td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{pct(d.present, d.absent)}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{d.flagged}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums', color: d.proxies > 0 ? '#B83232' : undefined, fontWeight: d.proxies > 0 ? 700 : 400 }}>{d.proxies}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-light"
                        onClick={() => setSelectedDept({ id: d.departmentId, label: d.departmentCode })}
                      >
                        Drill Into Courses
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : data.level === 'courses' ? (
        data.items.length === 0 ? (
          <EmptyState title="No QR sessions in this department yet" description="Courses will appear here after faculty run QR attendance." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Course</th><th>Sessions</th><th>Present</th><th>Absent</th><th>Avg %</th><th>Flags / Proxy</th><th /></tr>
              </thead>
              <tbody>
                {data.items.map((c) => (
                  <tr key={c.courseOfferingId}>
                    <td><strong>{c.courseCode}</strong> · {c.courseTitle}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{c.sessionsCount}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{c.present}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{c.absent}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{pct(c.present, c.absent)}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{c.flagged} flag · {c.proxies} proxy</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-light"
                        onClick={() => setSelectedCourse({ id: c.courseOfferingId, label: c.courseCode })}
                      >
                        View Sessions
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : data.level === 'sessions' ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Date</th><th>Class</th><th>Teacher</th><th>Status</th><th>GPS Ref</th><th>Present / Total</th><th>Flags / Proxy</th><th /></tr>
            </thead>
            <tbody>
              {data.items.map((s) => (
                <tr key={s.id}>
                  <td style={{ fontVariantNumeric: 'tabular-nums' }}>{s.date}</td>
                  <td>{s.classId}-{s.section}</td>
                  <td>{s.teacherName}</td>
                  <td><StatusBadge tone={s.status === 'SUBMITTED' ? 'success' : s.status === 'ACTIVE' ? 'warning' : 'neutral'}>{s.status}</StatusBadge></td>
                  <td>{s.locationRef.source}</td>
                  <td style={{ fontVariantNumeric: 'tabular-nums' }}>{s.presentCount} / {s.enrolledCount}</td>
                  <td style={{ fontVariantNumeric: 'tabular-nums' }}>{s.flaggedCount} flag · {s.proxyCount} proxy</td>
                  <td style={{ textAlign: 'right' }}>
                    <button type="button" className="btn btn-light" onClick={() => setSelectedSessionId(s.id)}>
                      Inspect Records
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div>
          <div style={{ marginBottom: 12, fontSize: 13 }}>
            <strong>{data.detail.session.courseCode}</strong> · {data.detail.session.classId}-{data.detail.session.section} · {data.detail.session.date} ·
            Teacher: {data.detail.session.teacherName} · GPS: {data.detail.session.locationRef.source} ({data.detail.session.locationRef.radiusMeters}m)
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Roll No</th><th>Student</th><th>Status</th><th>Source</th><th>Distance</th><th>Flags</th><th>Latest Audit</th></tr>
              </thead>
              <tbody>
                {data.detail.records.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.rollNumber}</td>
                    <td>{r.studentName}</td>
                    <td><StatusBadge tone={r.status === 'PRESENT' ? 'success' : r.status === 'PENDING_CHECKOUT' ? 'warning' : 'danger'}>{r.status}</StatusBadge></td>
                    <td>{r.source}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.distanceMeters !== null ? `${r.distanceMeters} m` : '—'}</td>
                    <td>
                      <div className="qr-flag-row">
                        {r.flags.map((f) => <span key={f} className={`qr-flag-tag ${f === 'FLAGGED_PROXY' || f === 'MISSING_CHECKOUT' ? 'danger' : 'warn'}`}>{formatQrFlag(f)}</span>)}
                      </div>
                    </td>
                    <td style={{ fontSize: 11, color: '#52524E' }}>
                      {r.auditLog.length > 0 ? `${r.auditLog[r.auditLog.length - 1].action}: ${r.auditLog[r.auditLog.length - 1].reason}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SectionBlock>
  );
}
