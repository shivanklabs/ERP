import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { StatStrip, SwissIcon } from '../../../../../shared/components/src';
import {
  formatParentDate,
  parentRequest,
  type ChildAcademicsData,
  type ChildAttendanceData,
  type ChildFeesData,
  type ChildLibraryData,
  type ChildOverviewData,
  type ChildResultsData,
  type ChildSummaryCardItem,
  type GuardianInquiryItem,
  type ParentContextData,
  type ParentNotificationItem,
  type VerifiedChildSummary,
} from '../parentApi';

/**
 * Purpose: Render a consistent section heading with eyebrow label, title, subtitle, and optional right actions.
 * Inputs: title, subtitle, optional eyebrow, and optional actions ReactNode.
 * Outputs: Page heading JSX element.
 * Side Effects: None.
 */
export function ParentHeading({
  title,
  subtitle,
  eyebrow = 'GUARDIAN READ-ONLY PORTAL',
  actions,
}: {
  title: string;
  subtitle: string;
  eyebrow?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      <div className="heading-actions">
        <span className="parent-readonly-pill" title="Initial guardian access is strictly read-only">
          Read-only access
        </span>
        {actions}
      </div>
    </div>
  );
}

/**
 * Purpose: Format a numeric INR currency value safely for read-only fee summaries.
 * Inputs: Amount number or null.
 * Outputs: Formatted currency string or em-dash.
 * Side Effects: None.
 */
function formatInr(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '—';
  return `₹${amount.toLocaleString('en-IN')}`;
}

/**
 * Purpose: Render the Overview view for the selected verified child, including attendance, GPA, fee due, co-guardians, and alerts.
 * Inputs: child StudentSummary, refresh counter, and navigation callback.
 * Outputs: Read-only child overview JSX.
 * Side Effects: Fetches /api/parent/children/:studentId/overview.
 */
export function ChildOverviewView({
  child,
  refresh,
  onNavigate,
}: {
  child: VerifiedChildSummary;
  refresh: number;
  onNavigate: (section: string) => void;
}) {
  const [data, setData] = useState<ChildOverviewData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    parentRequest<ChildOverviewData>(`/parent/children/${encodeURIComponent(child.studentId)}/overview`, '')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load ward overview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [child.studentId, refresh]);

  if (loading) return <section className="panel"><div className="empty-state">Loading {child.fullName}’s overview…</div></section>;
  if (error || !data) {
    return (
      <>
        <ParentHeading title={child.fullName} subtitle={`${child.rollNumber} · ${child.departmentName} · Sem ${child.semester}`} />
        <div className="notice-banner warn">{error || 'Child overview is unavailable.'}</div>
      </>
    );
  }

  return (
    <>
      <ParentHeading
        title={`${data.student.fullName} — Overview`}
        subtitle={`${data.student.rollNumber} · ${data.student.program} (${data.student.departmentCode}) · Class ${data.student.classId} · Sem ${data.student.semester}`}
        actions={
          <button type="button" className="btn" onClick={() => window.print()}>
            Print Report
          </button>
        }
      />

      {data.lowAttendanceAlerts.length > 0 && (
        <div className="notice-banner warn">
          <strong>Attendance alert:</strong> {data.lowAttendanceAlerts.length} subject(s) are below the 75% threshold (
          {data.lowAttendanceAlerts.map((item) => `${item.courseCode}: ${item.percentage}%`).join(', ')}).
        </div>
      )}

      <StatStrip
        items={[
          {
            label: 'Overall Attendance',
            value: data.metrics.overallAttendancePercent !== null ? `${data.metrics.overallAttendancePercent}%` : '—',
            note:
              data.metrics.attendedClasses !== null && data.metrics.totalClasses !== null
                ? `${data.metrics.attendedClasses} of ${data.metrics.totalClasses} classes attended`
                : 'Attendance scope disabled',
          },
          {
            label: 'Academic Progress',
            value: data.metrics.enrolledCourses !== null ? data.metrics.enrolledCourses : '—',
            note:
              data.metrics.pendingAssignments !== null
                ? `${data.metrics.pendingAssignments} pending · ${data.metrics.gradedAssignments ?? 0} graded`
                : 'Academics scope disabled',
          },
          {
            label: 'Latest Published SGPA',
            value: data.metrics.latestSgpa !== null ? data.metrics.latestSgpa.toFixed(2) : '—',
            note:
              data.metrics.latestCgpa !== null ? `Cumulative CGPA: ${data.metrics.latestCgpa.toFixed(2)}` : 'No published result yet',
          },
          {
            label: 'Authorized Fee Balance',
            value: formatInr(data.metrics.totalFeeDue),
            note:
              data.metrics.totalFeePaid !== null
                ? `Paid ${formatInr(data.metrics.totalFeePaid)} of ${formatInr(data.metrics.totalFeeBilled)}`
                : 'Fee ledger unavailable',
          },
        ]}
      />

      <div className="parent-two-col">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Subject Attendance Snapshot</div>
              <div className="panel-caption">Semester {data.student.semester} live attendance ratios</div>
            </div>
            <button type="button" className="btn" onClick={() => onNavigate('Attendance')}>
              Full Attendance ↗
            </button>
          </div>

          {data.subjectAttendance.length === 0 ? (
            <div className="empty-state">No subject attendance records published for this semester.</div>
          ) : (
            data.subjectAttendance.map((subject) => (
              <div key={subject.courseCode} className="attendance-row-bar">
                <div>
                  <div className="primary-text">{subject.courseCode}</div>
                  <div className="secondary-text">{subject.courseTitle}</div>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${subject.percentage < 75 ? 'warn' : ''}`}
                    style={{ width: `${Math.min(100, Math.max(0, subject.percentage))}%` }}
                  />
                </div>
                <div className="progress-value">{subject.percentage}%</div>
              </div>
            ))
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Verified Guardians & Ward Info</div>
              <div className="panel-caption">Multiple guardians supported with read-only access</div>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 10, fontSize: 12 }}>
            <div>
              <span className="secondary-text">Class Mentor</span>
              <div className="primary-text">{data.student.mentorName}</div>
            </div>
            <div>
              <span className="secondary-text">Academic Year & Batch</span>
              <div className="primary-text">
                {data.student.academicYear} · {data.student.admissionBatch}
              </div>
            </div>
            <div>
              <span className="secondary-text">Verified Guardians for {data.student.fullName}</span>
              <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
                {data.coGuardians.map((guardian) => (
                  <div
                    key={guardian.parentProfileId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: guardian.isSelf ? '#eefaf6' : '#f7f9fc',
                      border: '1px solid #e8edf4',
                    }}
                  >
                    <div>
                      <div className="primary-text">
                        {guardian.fullName} {guardian.isSelf ? '(You)' : ''}
                      </div>
                      <div className="secondary-text">
                        {guardian.relationship.replaceAll('_', ' ')}
                        {guardian.isPrimaryGuardian ? ' · Primary guardian' : ''}
                      </div>
                    </div>
                    <span className="status-pill">verified</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="parent-two-col">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Recent Notifications & Announcements</div>
              <div className="panel-caption">Scoped to {data.student.fullName}’s class and guardian notices</div>
            </div>
            <button type="button" className="btn" onClick={() => onNavigate('Notifications')}>
              View all ↗
            </button>
          </div>
          {data.recentNotices.length === 0 ? (
            <div className="empty-state">No recent notifications.</div>
          ) : (
            <div className="notifications">
              {data.recentNotices.slice(0, 4).map((item) => (
                <div key={item.id} className="notice">
                  <div className="notice-mark">{item.tone === 'warning' || item.tone === 'alert' ? '!' : 'i'}</div>
                  <div>
                    <div className="notice-title">{item.title}</div>
                    <div className="notice-copy">{item.message}</div>
                    <div className="secondary-text">{formatParentDate(item.publishedAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Upcoming Examinations</div>
              <div className="panel-caption">Published by Examination Cell</div>
            </div>
            <button type="button" className="btn" onClick={() => onNavigate('Published Results')}>
              Results & Schedule ↗
            </button>
          </div>
          {data.upcomingExams.length === 0 ? (
            <div className="empty-state">No upcoming examination dates published yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Course</th>
                    <th>Type</th>
                    <th>Date</th>
                    <th>Venue</th>
                  </tr>
                </thead>
                <tbody>
                  {data.upcomingExams.map((exam) => (
                    <tr key={exam.examCode}>
                      <td>
                        <div className="primary-text">{exam.courseCode}</div>
                        <div className="secondary-text">{exam.courseTitle}</div>
                      </td>
                      <td>{exam.examType}</td>
                      <td>{formatParentDate(exam.examDate)}</td>
                      <td>{exam.venue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

/**
 * Purpose: Render detailed read-only attendance view for a verified child with semester, month, and year filtering.
 * Inputs: VerifiedChildSummary and refresh counter.
 * Outputs: Child attendance JSX view.
 * Side Effects: Fetches /api/parent/children/:studentId/attendance.
 */
export function ChildAttendanceView({ child, refresh }: { child: VerifiedChildSummary; refresh: number }) {
  const [scope, setScope] = useState<'semester' | 'month' | 'year'>('semester');
  const [month, setMonth] = useState('');
  const [data, setData] = useState<ChildAttendanceData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    const params = new URLSearchParams({ scope });
    if (scope === 'month' && month) params.set('month', month);
    parentRequest<ChildAttendanceData>(
      `/parent/children/${encodeURIComponent(child.studentId)}/attendance?${params.toString()}`,
      '',
    )
      .then((res) => {
        if (active) setData(res);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load attendance.');
      });
    return () => {
      active = false;
    };
  }, [child.studentId, scope, month, refresh]);

  return (
    <>
      <ParentHeading
        title={`${child.fullName} — Attendance`}
        subtitle={`Read-only subject attendance, recent class logs, and upcoming holidays`}
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <select
              className="input"
              aria-label="Attendance scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as 'semester' | 'month' | 'year')}
            >
              <option value="semester">Current Semester</option>
              <option value="month">Monthly Breakdown</option>
              <option value="year">Academic Year</option>
            </select>
            {scope === 'month' && data?.availableMonths.length ? (
              <select
                className="input"
                aria-label="Select month"
                value={month || data.activeMonth}
                onChange={(e) => setMonth(e.target.value)}
              >
                {data.availableMonths.map((item) => (
                  <option key={item.month} value={item.month}>
                    {item.label}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        }
      />

      {error && <div className="notice-banner warn">{error}</div>}
      {!data && !error && <section className="panel"><div className="empty-state">Loading attendance records…</div></section>}

      {data && (
        <>
          <div className="metric-grid">
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Overall Percentage</span></div>
              <div className="metric-number">{data.overallPercentage !== null ? `${data.overallPercentage}%` : '—'}</div>
              <div className="metric-foot">Minimum institutional requirement: 75%</div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Classes Attended</span></div>
              <div className="metric-number">{data.attendedClasses}</div>
              <div className="metric-foot">Out of {data.totalClasses} held classes</div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Subjects Monitored</span></div>
              <div className="metric-number">{data.subjects.length}</div>
              <div className="metric-foot">Semester {data.semester} · {data.academicYear}</div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Below 75% Warning</span></div>
              <div className="metric-number">{data.subjects.filter((s) => s.belowThreshold).length}</div>
              <div className="metric-foot">Subject(s) requiring attention</div>
            </article>
          </div>

          <section className="panel" style={{ marginTop: 15 }}>
            <div className="panel-heading">
              <div>
                <div className="panel-title">Subject-Wise Attendance & Recent Logs</div>
                <div className="panel-caption">Parents cannot alter attendance records</div>
              </div>
            </div>
            {data.subjects.length === 0 ? (
              <div className="empty-state">No attendance records available for this filter.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th>Attended</th>
                      <th>Percentage</th>
                      <th>Status</th>
                      <th>Recent Class Logs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.subjects.map((subj) => (
                      <tr key={subj.id}>
                        <td>
                          <div className="primary-text">{subj.courseCode}</div>
                          <div className="secondary-text">{subj.courseTitle}</div>
                        </td>
                        <td>{subj.attendedClasses} / {subj.totalClasses}</td>
                        <td><strong>{subj.percentage !== null ? `${subj.percentage}%` : '—'}</strong></td>
                        <td>
                          <span className={`status-pill ${subj.belowThreshold ? 'pending' : ''}`}>
                            {subj.belowThreshold ? 'Below 75%' : 'On track'}
                          </span>
                        </td>
                        <td>
                          {subj.recentLogs.length === 0
                            ? '—'
                            : subj.recentLogs.slice(0, 3).map((log, idx) => (
                                <span key={`${subj.id}-${idx}`} className="scope-tag" style={{ marginRight: 5 }}>
                                  {formatParentDate(log.date)}: {log.status}
                                </span>
                              ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {data.upcomingHolidays.length > 0 && (
            <section className="panel" style={{ marginTop: 15 }}>
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Upcoming Academic Holidays</div>
                  <div className="panel-caption">College calendar reference</div>
                </div>
              </div>
              <div className="notifications">
                {data.upcomingHolidays.map((holiday) => (
                  <div key={holiday.id} className="notice">
                    <div className="notice-mark" aria-hidden="true"><SwissIcon name="calendar" size={13} /></div>
                    <div>
                      <div className="notice-title">{holiday.title} — {formatParentDate(holiday.date)}</div>
                      <div className="notice-copy">{holiday.description || holiday.holidayType}</div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

/**
 * Purpose: Render read-only academic progress (enrolled courses, assignment scores/status, and timetable) for a verified child.
 * Inputs: VerifiedChildSummary and refresh counter.
 * Outputs: Child academics JSX view.
 * Side Effects: Fetches /api/parent/children/:studentId/academics.
 */
export function ChildAcademicsView({ child, refresh }: { child: VerifiedChildSummary; refresh: number }) {
  const [data, setData] = useState<ChildAcademicsData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    parentRequest<ChildAcademicsData>(`/parent/children/${encodeURIComponent(child.studentId)}/academics`, '')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load academic progress.');
      });
    return () => {
      active = false;
    };
  }, [child.studentId, refresh]);

  return (
    <>
      <ParentHeading
        title={`${child.fullName} — Academic Progress`}
        subtitle={`Enrolled courses, assignment submission/grading status, and class timetable (Sem ${child.semester})`}
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {!data && !error && <section className="panel"><div className="empty-state">Loading academic records…</div></section>}

      {data && (
        <>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Enrolled Courses ({data.courses.length})</div>
                <div className="panel-caption">Class {data.classId} · {data.academicYear}</div>
              </div>
            </div>
            {data.courses.length === 0 ? (
              <div className="empty-state">No enrolled courses found for this semester.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Course Title</th>
                      <th>Credits</th>
                      <th>Faculty</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.courses.map((course) => (
                      <tr key={course.id}>
                        <td className="primary-text">{course.courseCode}</td>
                        <td>{course.title}</td>
                        <td>{course.credits}</td>
                        <td>{course.facultyName}</td>
                        <td><span className="status-pill">{course.enrollmentStatus}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel" style={{ marginTop: 15 }}>
            <div className="panel-heading">
              <div>
                <div className="panel-title">Assignment Progress & Grades</div>
                <div className="panel-caption">Read-only view of coursework submissions and faculty feedback</div>
              </div>
            </div>
            {data.assignments.length === 0 ? (
              <div className="empty-state">No assignments published yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th>Assignment</th>
                      <th>Due Date</th>
                      <th>Status</th>
                      <th>Marks</th>
                      <th>Feedback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.assignments.map((item) => (
                      <tr key={item.id}>
                        <td className="primary-text">{item.courseCode}</td>
                        <td>{item.title}</td>
                        <td>{formatParentDate(item.dueDate)}</td>
                        <td>
                          <span className={`status-pill ${item.status === 'pending' || item.status === 'late' ? 'pending' : ''}`}>
                            {item.status}
                          </span>
                        </td>
                        <td>
                          {item.marksObtained !== null ? `${item.marksObtained} / ${item.maxMarks}` : `— / ${item.maxMarks}`}
                        </td>
                        <td>{item.feedback || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel" style={{ marginTop: 15 }}>
            <div className="panel-heading">
              <div>
                <div className="panel-title">Weekly Class Timetable</div>
                <div className="panel-caption">Schedule for {data.classId}</div>
              </div>
            </div>
            {data.timetable.slots.length === 0 ? (
              <div className="empty-state">No timetable slots published yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>Time</th>
                      <th>Course</th>
                      <th>Faculty</th>
                      <th>Room</th>
                      <th>Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.timetable.slots.map((slot) => (
                      <tr key={slot.id}>
                        <td className="primary-text">{slot.dayOfWeek}</td>
                        <td>{slot.startTime} – {slot.endTime}</td>
                        <td>{slot.courseCode} · {slot.courseTitle}</td>
                        <td>{slot.facultyName}</td>
                        <td>{slot.room}</td>
                        <td>{slot.slotType}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

/**
 * Purpose: Render read-only published examination results, internal marks, and exam schedule for a verified child.
 * Inputs: VerifiedChildSummary and refresh counter.
 * Outputs: Child results JSX view.
 * Side Effects: Fetches /api/parent/children/:studentId/results.
 */
export function ChildResultsView({ child, refresh }: { child: VerifiedChildSummary; refresh: number }) {
  const [semester, setSemester] = useState('all');
  const [data, setData] = useState<ChildResultsData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    parentRequest<ChildResultsData>(
      `/parent/children/${encodeURIComponent(child.studentId)}/results?semester=${encodeURIComponent(semester)}`,
      '',
    )
      .then((res) => {
        if (active) setData(res);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load published results.');
      });
    return () => {
      active = false;
    };
  }, [child.studentId, semester, refresh]);

  return (
    <>
      <ParentHeading
        title={`${child.fullName} — Published Results`}
        subtitle="Verified read-only access to published semester results and internal marks"
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={() => window.print()}>
              Print Transcript
            </button>
            {data?.semestersAvailable.length ? (
              <select
                className="input"
                aria-label="Filter semester"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
              >
                <option value="all">All semesters</option>
                {data.semestersAvailable.map((sem) => (
                  <option key={sem} value={String(sem)}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        }
      />

      {error && <div className="notice-banner warn">{error}</div>}
      {!data && !error && <section className="panel"><div className="empty-state">Loading examination records…</div></section>}

      {data && (
        <>
          <div className={`notice-banner ${data.available ? '' : 'warn'}`}>
            {data.note} {data.readOnlyNotice}
          </div>

          {data.publishedResults.length === 0 ? (
            <section className="panel">
              <div className="empty-state">No published examination results available yet.</div>
            </section>
          ) : (
            data.publishedResults.map((res) => (
              <section key={`${res.semester}-${res.academicYear}`} className="panel" style={{ marginBottom: 15 }}>
                <div className="panel-heading">
                  <div>
                    <div className="panel-title">
                      Semester {res.semester} ({res.academicYear}) — SGPA {res.sgpa.toFixed(2)} · CGPA {res.cgpa.toFixed(2)}
                    </div>
                    <div className="panel-caption">Published on {formatParentDate(res.publishedAt)}</div>
                  </div>
                  <span className={`status-pill ${res.resultStatus === 'PASS' ? '' : 'pending'}`}>{res.resultStatus}</span>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Course</th>
                        <th>Credits</th>
                        <th>Internal</th>
                        <th>External</th>
                        <th>Total</th>
                        <th>Grade</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {res.subjects.map((sub) => (
                        <tr key={sub.courseCode}>
                          <td>
                            <div className="primary-text">{sub.courseCode}</div>
                            <div className="secondary-text">{sub.courseTitle}</div>
                          </td>
                          <td>{sub.credits}</td>
                          <td>{sub.internalMarks}</td>
                          <td>{sub.externalMarks}</td>
                          <td>{sub.totalMarks} / {sub.maxMarks}</td>
                          <td><strong>{sub.grade}</strong> ({sub.gradePoints})</td>
                          <td><span className={`status-pill ${sub.status === 'PASS' ? '' : 'pending'}`}>{sub.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))
          )}

          {data.internalMarks.length > 0 && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Internal Assessment Breakdown</div>
                  <div className="panel-caption">Continuous evaluation components</div>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Sem</th>
                      <th>Course</th>
                      <th>Test 1</th>
                      <th>Test 2</th>
                      <th>Assignment</th>
                      <th>Attendance</th>
                      <th>Total Internal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.internalMarks.map((m) => (
                      <tr key={`${m.semester}-${m.courseCode}`}>
                        <td>{m.semester}</td>
                        <td>
                          <div className="primary-text">{m.courseCode}</div>
                          <div className="secondary-text">{m.courseTitle}</div>
                        </td>
                        <td>{m.test1Marks}</td>
                        <td>{m.test2Marks}</td>
                        <td>{m.assignmentMarks}</td>
                        <td>{m.attendanceMarks}</td>
                        <td><strong>{m.totalInternal} / {m.maxInternal}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

/**
 * Purpose: Render read-only authorized fee ledger, invoices, and payment receipts for a verified child.
 * Inputs: VerifiedChildSummary and refresh counter.
 * Outputs: Child fees JSX view.
 * Side Effects: Fetches /api/parent/children/:studentId/fees.
 */
export function ChildFeesView({ child, refresh }: { child: VerifiedChildSummary; refresh: number }) {
  const [data, setData] = useState<ChildFeesData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    parentRequest<ChildFeesData>(`/parent/children/${encodeURIComponent(child.studentId)}/fees`, '')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load fee status.');
      });
    return () => {
      active = false;
    };
  }, [child.studentId, refresh]);

  return (
    <>
      <ParentHeading
        title={`${child.fullName} — Authorized Fee Status`}
        subtitle="Read-only fee ledger, invoices, and receipts synced from Finance Cell"
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {!data && !error && <section className="panel"><div className="empty-state">Loading fee status…</div></section>}

      {data && (
        <>
          <div className={`notice-banner ${data.available ? '' : 'warn'}`}>
            {data.note} {data.readOnlyOnlyNotice}
          </div>

          <div className="metric-grid">
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Total Billed</span></div>
              <div className="metric-number">{formatInr(data.totalBilled)}</div>
              <div className="metric-foot">Currency: {data.currency}</div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Total Paid</span></div>
              <div className="metric-number">{formatInr(data.totalPaid)}</div>
              <div className="metric-foot">Verified fee receipts</div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Outstanding Balance</span></div>
              <div className="metric-number">{formatInr(data.totalDue)}</div>
              <div className="metric-foot">{data.totalDue > 0 ? 'Payment due at Accounts Office' : 'All dues settled'}</div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-label">Payment Mode</span></div>
              <div className="metric-number" style={{ fontSize: 18 }}>Read-Only</div>
              <div className="metric-foot">Online payment gateway disabled</div>
            </article>
          </div>

          <div className="parent-two-col">
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Fee Invoices</div>
                  <div className="panel-caption">Semester-wise fee demands</div>
                </div>
              </div>
              {data.invoices.length === 0 ? (
                <div className="empty-state">No fee invoices published yet.</div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Title</th>
                        <th>Due Date</th>
                        <th>Amount</th>
                        <th>Balance</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.invoices.map((inv) => (
                        <tr key={inv.invoiceNo}>
                          <td className="primary-text">{inv.invoiceNo}</td>
                          <td>{inv.title} (Sem {inv.semester})</td>
                          <td>{formatParentDate(inv.dueDate)}</td>
                          <td>{formatInr(inv.amount)}</td>
                          <td>{formatInr(inv.balanceAmount)}</td>
                          <td><span className={`status-pill ${inv.status === 'PAID' ? '' : 'pending'}`}>{inv.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Payment Receipts</div>
                  <div className="panel-caption">Issued by college accounts</div>
                </div>
              </div>
              {data.receipts.length === 0 ? (
                <div className="empty-state">No payment receipts recorded yet.</div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Receipt</th>
                        <th>Invoice</th>
                        <th>Date</th>
                        <th>Amount</th>
                        <th>Mode</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.receipts.map((rec) => (
                        <tr key={rec.receiptNo}>
                          <td className="primary-text">{rec.receiptNo}</td>
                          <td>{rec.invoiceNo}</td>
                          <td>{formatParentDate(rec.issuedAt)}</td>
                          <td>{formatInr(rec.amount)}</td>
                          <td>{rec.mode}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}

/**
 * Purpose: Render read-only library book circulation and fine status for a verified child.
 * Inputs: VerifiedChildSummary and refresh counter.
 * Outputs: Child library JSX view.
 * Side Effects: Fetches /api/parent/children/:studentId/library.
 */
export function ChildLibraryView({ child, refresh }: { child: VerifiedChildSummary; refresh: number }) {
  const [data, setData] = useState<ChildLibraryData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    parentRequest<ChildLibraryData>(`/parent/children/${encodeURIComponent(child.studentId)}/library`, '')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load library status.');
      });
    return () => {
      active = false;
    };
  }, [child.studentId, refresh]);

  return (
    <>
      <ParentHeading
        title={`${child.fullName} — Library Summary`}
        subtitle="Read-only view of issued books and overdue fines"
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {!data && !error && <section className="panel"><div className="empty-state">Loading library summary…</div></section>}
      {data && (
        <>
          <div className={`notice-banner ${data.available ? '' : 'warn'}`}>{data.note}</div>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Issued Books ({data.books.length})</div>
                <div className="panel-caption">Total accrued fine: {formatInr(data.totalFineInr)}</div>
              </div>
            </div>
            {data.books.length === 0 ? (
              <div className="empty-state">No library books recorded for this student.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Book</th>
                      <th>Issued</th>
                      <th>Due Date</th>
                      <th>Overdue Days</th>
                      <th>Fine</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.books.map((book) => (
                      <tr key={book.issueId}>
                        <td>
                          <div className="primary-text">{book.bookTitle}</div>
                          <div className="secondary-text">{book.author} · ISBN {book.isbn}</div>
                        </td>
                        <td>{formatParentDate(book.issuedAt)}</td>
                        <td>{formatParentDate(book.dueDate)}</td>
                        <td>{book.overdueDays}</td>
                        <td>{formatInr(book.fineAmount)}</td>
                        <td><span className={`status-pill ${book.status === 'OVERDUE' ? 'pending' : ''}`}>{book.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

/**
 * Purpose: Display notifications across verified children with category filtering and read acknowledgement.
 * Inputs: CSRF token, ParentContextData, refresh counter, and callback when unread count changes.
 * Outputs: Parent notifications JSX view.
 * Side Effects: Fetches /api/parent/notifications and posts acknowledgement requests.
 */
export function ParentNotificationsView({
  csrf,
  context,
  refresh,
  onAcknowledged,
}: {
  csrf: string;
  context: ParentContextData;
  refresh: number;
  onAcknowledged: () => void;
}) {
  const [studentFilter, setStudentFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [items, setItems] = useState<ParentNotificationItem[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    const params = new URLSearchParams({ studentId: studentFilter, category: categoryFilter });
    parentRequest<{ items: ParentNotificationItem[]; unreadCount: number }>(
      `/parent/notifications?${params.toString()}`,
      csrf,
    )
      .then((res) => {
        if (active) setItems(res.items);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load notifications.');
      });
    return () => {
      active = false;
    };
  }, [csrf, studentFilter, categoryFilter, refresh]);

  /**
   * Purpose: Mark an eligible parent notification as acknowledged in the database.
   * Inputs: Notification ID string.
   * Outputs: Promise<void>.
   * Side Effects: Sends POST /api/parent/notifications/:id/acknowledge and refreshes local state.
   */
  async function handleAcknowledge(id: string) {
    setBusyId(id);
    try {
      await parentRequest(`/parent/notifications/${encodeURIComponent(id)}/acknowledge`, csrf, { method: 'POST' });
      setItems((prev) => prev.map((item) => (item.id === id ? { ...item, acknowledged: true } : item)));
      onAcknowledged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to acknowledge notification.');
    } finally {
      setBusyId('');
    }
  }

  return (
    <>
      <ParentHeading
        title="Notifications & Alerts"
        subtitle="Academic, attendance, examination, and fee alerts for your verified wards"
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <select
              className="input"
              aria-label="Filter by child"
              value={studentFilter}
              onChange={(e) => setStudentFilter(e.target.value)}
            >
              <option value="all">All verified wards</option>
              {context.verifiedChildren.map((child) => (
                <option key={child.studentId} value={child.studentId}>
                  {child.fullName}
                </option>
              ))}
            </select>
            <select
              className="input"
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">All categories</option>
              <option value="academic">Academic</option>
              <option value="attendance">Attendance</option>
              <option value="exam">Examination</option>
              <option value="fee">Fee</option>
              <option value="general">General</option>
            </select>
          </div>
        }
      />

      {error && <div className="notice-banner warn">{error}</div>}

      <section className="panel">
        {items.length === 0 ? (
          <div className="empty-state">No notifications match the selected filters.</div>
        ) : (
          <div className="notifications">
            {items.map((item) => (
              <div key={`${item.source}-${item.id}`} className="notice" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: 10 }}>
                  <div className="notice-mark">{item.tone === 'warning' || item.tone === 'alert' ? '!' : 'i'}</div>
                  <div>
                    <div className="notice-title">
                      {item.title}{' '}
                      {!item.acknowledged && item.canAcknowledge && (
                        <span className="status-pill pending" style={{ marginLeft: 6 }}>Unread</span>
                      )}
                    </div>
                    <div className="notice-copy">{item.message}</div>
                    <div className="secondary-text">
                      {item.studentName} · {item.category} · {formatParentDate(item.publishedAt)}
                    </div>
                  </div>
                </div>
                {item.canAcknowledge && !item.acknowledged && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busyId === item.id}
                    onClick={() => void handleAcknowledge(item.id)}
                  >
                    {busyId === item.id ? 'Saving…' : 'Mark read'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/**
 * Purpose: Display all verified and pending/restricted guardian-student links and read-only scope permissions.
 * Inputs: ParentContextData.
 * Outputs: Guardian links overview JSX view.
 * Side Effects: None.
 */
export function GuardianLinksOverviewView({ context }: { context: ParentContextData }) {
  const scopeLabels: Array<[keyof VerifiedChildSummary['scopes'], string]> = [
    ['academics', 'Academics'],
    ['attendance', 'Attendance'],
    ['results', 'Results'],
    ['fees', 'Fee Status'],
    ['notifications', 'Notifications'],
    ['library', 'Library'],
  ];

  return (
    <>
      <ParentHeading
        title="Guardian Links & Access Scopes"
        subtitle="Verified parent-student relationships and authorized read-only permissions"
      />
      <div className="notice-banner">{context.accessPolicy.notice}</div>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Guardian Profile</div>
            <div className="panel-caption">ID: {context.parentProfile.parentProfileId}</div>
          </div>
        </div>
        <div className="form-grid" style={{ fontSize: 12 }}>
          <div><span className="secondary-text">Full Name</span><div className="primary-text">{context.parentProfile.fullName}</div></div>
          <div><span className="secondary-text">Phone</span><div className="primary-text">{context.parentProfile.phone}</div></div>
          <div><span className="secondary-text">Email</span><div className="primary-text">{context.parentProfile.email || '—'}</div></div>
          <div><span className="secondary-text">Address</span><div className="primary-text">{context.parentProfile.address || '—'}</div></div>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 15 }}>
        <div className="panel-heading">
          <div>
            <div className="panel-title">Verified Children ({context.verifiedChildren.length})</div>
            <div className="panel-caption">Supports multiple children and co-guardians</div>
          </div>
        </div>
        {context.verifiedChildren.length === 0 ? (
          <div className="empty-state">No verified student links are currently active on this account.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Program & Class</th>
                  <th>Relationship</th>
                  <th>Access Mode</th>
                  <th>Authorized Scopes</th>
                </tr>
              </thead>
              <tbody>
                {context.verifiedChildren.map((child) => (
                  <tr key={child.linkId}>
                    <td>
                      <div className="primary-text">{child.fullName}</div>
                      <div className="secondary-text">{child.studentId} · {child.rollNumber}</div>
                    </td>
                    <td>{child.program} · {child.classId} · Sem {child.semester}</td>
                    <td>
                      {child.relationship.replaceAll('_', ' ')}
                      {child.isPrimaryGuardian ? ' (Primary)' : ''}
                    </td>
                    <td><span className="status-pill">read-only</span></td>
                    <td>
                      <div className="scope-pills">
                        {scopeLabels.map(([key, label]) => (
                          <span key={key} className={`scope-tag ${child.scopes[key] ? 'enabled' : ''}`}>
                            {label}: {child.scopes[key] ? 'Yes' : 'Off'}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {context.pendingOrRestrictedLinks.length > 0 && (
        <section className="panel" style={{ marginTop: 15 }}>
          <div className="panel-heading">
            <div>
              <div className="panel-title">Pending or Restricted Links ({context.pendingOrRestrictedLinks.length})</div>
              <div className="panel-caption">Child data remains hidden until verified by college administration</div>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Student ID</th>
                  <th>Relationship</th>
                  <th>Verification Status</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {context.pendingOrRestrictedLinks.map((link) => (
                  <tr key={link.linkId}>
                    <td className="primary-text">{link.studentId}</td>
                    <td>{link.relationship.replaceAll('_', ' ')}</td>
                    <td><span className="status-pill pending">{link.verificationStatus}</span></td>
                    <td>{link.verificationNote || 'Awaiting verification'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

/**
 * Purpose: Render a consolidated All-Wards comparison dashboard across all verified linked children for multi-child guardians.
 * Inputs: Refresh counter and callback to select a child and open their Overview tab.
 * Outputs: Multi-child summary JSX view.
 * Side Effects: Fetches /api/parent/children.
 */
export function AllWardsOverviewView({
  refresh,
  onSelectChild,
}: {
  refresh: number;
  onSelectChild: (studentId: string) => void;
}) {
  const [items, setItems] = useState<ChildSummaryCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    parentRequest<{ items: ChildSummaryCardItem[] }>('/parent/children', '')
      .then((res) => {
        if (active) setItems(res.items);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load linked wards.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  return (
    <>
      <ParentHeading
        title="All Verified Wards"
        subtitle="Consolidated read-only snapshot across every verified student linked to your guardian account"
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {loading && <section className="panel"><div className="empty-state">Loading linked wards…</div></section>}
      {!loading && items.length === 0 && (
        <section className="panel">
          <div className="empty-state">No verified linked children are currently available.</div>
        </section>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: 15 }}>
        {items.map((ward) => (
          <section key={ward.studentId} className="panel">
            <div className="panel-heading">
              <div>
                <div className="panel-title">{ward.fullName}</div>
                <div className="panel-caption">
                  {ward.rollNumber} · {ward.program} ({ward.departmentCode}) · {ward.classId} · Sem {ward.semester}
                </div>
              </div>
              <span className="status-pill">{ward.relationship.replaceAll('_', ' ')}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
              <div style={{ padding: 10, borderRadius: 9, background: '#f7f9fc' }}>
                <div className="secondary-text">Attendance</div>
                <div className="primary-text" style={{ fontSize: 16 }}>
                  {ward.attendancePercent !== null ? `${ward.attendancePercent}%` : '—'}
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 9, background: '#f7f9fc' }}>
                <div className="secondary-text">Latest SGPA / CGPA</div>
                <div className="primary-text" style={{ fontSize: 16 }}>
                  {ward.latestSgpa !== null ? `${ward.latestSgpa.toFixed(2)} / ${(ward.latestCgpa ?? ward.latestSgpa).toFixed(2)}` : '—'}
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 9, background: '#f7f9fc' }}>
                <div className="secondary-text">Fee Due</div>
                <div className="primary-text" style={{ fontSize: 16 }}>
                  {formatInr(ward.totalFeeDue)}
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 9, background: '#f7f9fc' }}>
                <div className="secondary-text">Class Mentor</div>
                <div className="primary-text" style={{ fontSize: 12 }}>{ward.mentorName}</div>
              </div>
            </div>
            <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={() => onSelectChild(ward.studentId)}>
              Open {ward.fullName}’s Portal →
            </button>
          </section>
        ))}
      </div>
    </>
  );
}

/**
 * Purpose: Allow verified guardians to submit PTM or academic/attendance/fee clarification inquiries and track staff responses.
 * Inputs: CSRF token, ParentContextData, refresh counter, and callback after creation.
 * Outputs: Guardian Inquiries & PTM JSX view.
 * Side Effects: Fetches /api/parent/inquiries and submits POST /api/parent/inquiries.
 */
export function ParentInquiriesView({
  csrf,
  context,
  refresh,
  onSubmitted,
}: {
  csrf: string;
  context: ParentContextData;
  refresh: number;
  onSubmitted: () => void;
}) {
  const [items, setItems] = useState<GuardianInquiryItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [studentId, setStudentId] = useState(context.verifiedChildren[0]?.studentId ?? '');
  const [category, setCategory] = useState<GuardianInquiryItem['category']>('ptm_request');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [preferredMeetingDate, setPreferredMeetingDate] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    parentRequest<{ items: GuardianInquiryItem[] }>(`/parent/inquiries?status=${encodeURIComponent(statusFilter)}`, csrf)
      .then((res) => {
        if (active) setItems(res.items);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load inquiries.');
      });
    return () => {
      active = false;
    };
  }, [csrf, statusFilter, refresh]);

  /**
   * Purpose: Submit a new guardian inquiry or PTM request for a verified child.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/parent/inquiries and resets form inputs.
   */
  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!studentId) return;
    setBusy(true);
    setError('');
    try {
      await parentRequest('/parent/inquiries', csrf, {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          category,
          subject,
          message,
          preferredMeetingDate,
        }),
      });
      setSubject('');
      setMessage('');
      setPreferredMeetingDate('');
      onSubmitted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit inquiry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ParentHeading
        title="Mentor Inquiries & PTM Requests"
        subtitle="Send questions or Parent-Teacher Meeting requests to your verified ward’s Class Mentor or Department"
      />
      {error && <div className="notice-banner warn">{error}</div>}

      <div className="parent-two-col">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">New Guardian Inquiry / PTM Request</div>
              <div className="panel-caption">Only verified wards can be selected</div>
            </div>
          </div>
          {context.verifiedChildren.length === 0 ? (
            <div className="empty-state">Verify a guardian-student link before submitting inquiries.</div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Ward</label>
                  <select className="input" value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
                    {context.verifiedChildren.map((child) => (
                      <option key={child.studentId} value={child.studentId}>
                        {child.fullName} ({child.classId})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Category</label>
                  <select className="input" value={category} onChange={(e) => setCategory(e.target.value as GuardianInquiryItem['category'])}>
                    <option value="ptm_request">PTM / Meeting Request</option>
                    <option value="academic_progress">Academic Progress</option>
                    <option value="attendance_clarification">Attendance Clarification</option>
                    <option value="fee_clarification">Fee Clarification</option>
                    <option value="general">General Query</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Subject</label>
                <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} required minLength={4} maxLength={160} placeholder="e.g. Request for mid-semester academic discussion" />
              </div>
              <div className="field">
                <label>Preferred Meeting Date (Optional)</label>
                <input className="input" type="date" value={preferredMeetingDate} onChange={(e) => setPreferredMeetingDate(e.target.value)} />
              </div>
              <div className="field">
                <label>Message</label>
                <textarea className="input" rows={4} style={{ height: 'auto', padding: 10 }} value={message} onChange={(e) => setMessage(e.target.value)} required minLength={10} maxLength={1200} />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Submitting…' : 'Submit Inquiry'}
              </button>
            </form>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Submitted Inquiries ({items.length})</div>
              <div className="panel-caption">Track mentor & admin responses</div>
            </div>
            <select className="input" aria-label="Filter inquiry status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="in_review">In review</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </div>
          {items.length === 0 ? (
            <div className="empty-state">No guardian inquiries submitted yet.</div>
          ) : (
            <div className="notifications">
              {items.map((item) => (
                <div key={item.id} className="notice" style={{ display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                    <div className="notice-title">{item.subject}</div>
                    <span className={`status-pill ${item.status === 'resolved' || item.status === 'closed' ? '' : 'pending'}`}>
                      {item.status.replaceAll('_', ' ')}
                    </span>
                  </div>
                  <div className="secondary-text">
                    {item.studentName} · {item.category.replaceAll('_', ' ')} · {formatParentDate(item.createdAt)}
                    {item.preferredMeetingDate ? ` · Preferred date: ${formatParentDate(item.preferredMeetingDate)}` : ''}
                  </div>
                  <div className="notice-copy" style={{ color: '#394b63' }}>{item.message}</div>
                  {item.staffResponse && (
                    <div style={{ padding: 9, borderRadius: 8, background: '#eefaf6', fontSize: 11, color: '#1b5f4c' }}>
                      <strong>Response ({item.respondedByLabel || 'Staff'}):</strong> {item.staffResponse}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

/**
 * Purpose: Allow a verified guardian to update their own contact details and communication preferences without editing any child data.
 * Inputs: CSRF token, ParentContextData, and onUpdated callback.
 * Outputs: Guardian Profile & Preferences JSX view.
 * Side Effects: Sends PATCH /api/parent/profile.
 */
export function ParentProfilePreferencesView({
  csrf,
  context,
  onUpdated,
}: {
  csrf: string;
  context: ParentContextData;
  onUpdated: () => void;
}) {
  const [phone, setPhone] = useState(context.parentProfile.phone);
  const [alternatePhone, setAlternatePhone] = useState(context.parentProfile.alternatePhone);
  const [email, setEmail] = useState(context.parentProfile.email);
  const [occupation, setOccupation] = useState(context.parentProfile.occupation);
  const [address, setAddress] = useState(context.parentProfile.address);
  const [preferredContactMethod, setPreferredContactMethod] = useState(context.parentProfile.preferredContactMethod || 'in_app');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  /**
   * Purpose: Save updated guardian contact preferences to ParentProfile.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /api/parent/profile and triggers context refresh.
   */
  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      await parentRequest('/parent/profile', csrf, {
        method: 'PATCH',
        body: JSON.stringify({
          phone,
          alternatePhone,
          email,
          occupation,
          address,
          preferredContactMethod,
        }),
      });
      setSavedNotice('Guardian contact preferences updated.');
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save contact preferences.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <ParentHeading
        title="Guardian Contact Preferences"
        subtitle="Update your own contact phone, address, and alert preference (ward records remain read-only)"
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {savedNotice && <div className="notice-banner">{savedNotice}</div>}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">{context.parentProfile.fullName}</div>
            <div className="panel-caption">Guardian Profile ID: {context.parentProfile.parentProfileId}</div>
          </div>
        </div>
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Primary Phone</label>
              <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} required minLength={7} maxLength={20} />
            </div>
            <div className="field">
              <label>Alternate Phone</label>
              <input className="input" value={alternatePhone} onChange={(e) => setAlternatePhone(e.target.value)} maxLength={20} />
            </div>
            <div className="field">
              <label>Email</label>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} />
            </div>
            <div className="field">
              <label>Preferred Contact Method</label>
              <select className="input" value={preferredContactMethod} onChange={(e) => setPreferredContactMethod(e.target.value)}>
                <option value="in_app">In-App Portal Alerts</option>
                <option value="email">Email</option>
                <option value="phone">Phone / SMS</option>
              </select>
            </div>
            <div className="field">
              <label>Occupation</label>
              <input className="input" value={occupation} onChange={(e) => setOccupation(e.target.value)} maxLength={120} />
            </div>
            <div className="field">
              <label>Residential Address</label>
              <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} />
            </div>
          </div>
          <div>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Contact Preferences'}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
