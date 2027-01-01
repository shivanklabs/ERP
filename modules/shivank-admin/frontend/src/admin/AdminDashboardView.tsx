import { useEffect, useState } from 'react';
import {
  EmptyState,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatStrip,
  StatusBadge,
  SwissIcon,
} from '../../../../../shared/components/src';
import { formatDate, request, type DashboardData, type Department, type Section } from './adminTypes';

/**
 * Purpose: Render the compact department summary table inside the Dashboard section.
 * Inputs: CSRF token and refresh counter.
 * Outputs: Ruled DataTable JSX element.
 * Side Effects: Fetches /api/admin/departments?limit=5.
 */
function DepartmentPreview({ csrf, refresh }: { csrf: string; refresh: number }) {
  const [items, setItems] = useState<Department[]>([]);
  useEffect(() => {
    request<{ items: Department[] }>('/admin/departments?limit=5', csrf)
      .then((result) => setItems(result.items))
      .catch(() => setItems([]));
  }, [csrf, refresh]);

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Department</th>
            <th>Code</th>
            <th>HOD</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item._id}>
              <td className="primary-text">{item.name}</td>
              <td className="tabular-nums">{item.code}</td>
              <td>{item.hodName || '—'}</td>
              <td><StatusBadge status={item.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!items.length && <EmptyState message="No departments have been added yet." />}
    </div>
  );
}

/**
 * Purpose: Render the Admin Dashboard using the Swiss editorial StatStrip and asymmetric 12-column grid.
 * Inputs: CSRF token, refresh counter, and onNavigate callback.
 * Outputs: Dashboard JSX element.
 * Side Effects: Fetches /api/admin/dashboard.
 */
export function Dashboard({ csrf, refresh, onNavigate }: { csrf: string; refresh: number; onNavigate: (section: Section) => void }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    request<DashboardData>('/admin/dashboard', csrf)
      .then(setData)
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load dashboard.'));
  }, [csrf, refresh]);

  return (
    <>
      <PageHeader
        eyebrow="INSTITUTIONAL ADMINISTRATION"
        title="Overview"
        subtitle="Scoped administrative metrics, department governance, and audit activity."
        actions={
          <>
            <button type="button" className="btn" onClick={() => window.print()}>
              <SwissIcon name="download" size={14} />
              Export overview
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onNavigate('Users & Roles')}>
              <SwissIcon name="plus" size={14} />
              Add user
            </button>
          </>
        }
      />

      {error && <InlineNotice tone="warning">Dashboard data could not be loaded: {error}. Check the API connection or sign in again.</InlineNotice>}

      <div className="todays-focus-strip" aria-label="Today's quick actions">
        <div>
          <div className="todays-focus-label">Today&apos;s Focus</div>
          <div className="secondary-text" style={{ fontSize: 12.5 }}>
            Jump straight into departments, approvals, or press <strong>Ctrl+K</strong> to search anywhere.
          </div>
        </div>
        <div className="todays-focus-actions">
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onNavigate('Departments')}>
            Open Departments
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('Faculty requests')}>
            Pending Requests
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('Academics')}>
            Courses &amp; Classes
          </button>
        </div>
      </div>

      {!data ? (
        <SectionBlock title="Institutional snapshot">
          <EmptyState message="Loading college overview…" />
        </SectionBlock>
      ) : (
        <>
          <StatStrip
            items={[
              {
                label: 'Student accounts',
                value: data.students.value === null ? '—' : data.students.value.toLocaleString(),
                note: data.students.note,
                trend: data.students.trend,
              },
              {
                label: 'Active faculty',
                value: data.faculty.value === null ? '—' : data.faculty.value.toLocaleString(),
                note: data.faculty.note,
                trend: data.faculty.trend,
              },
              {
                label: 'Departments',
                value: data.departments.value === null ? '—' : data.departments.value.toLocaleString(),
                note: data.departments.note,
                trend: data.departments.trend,
              },
              {
                label: 'Active courses',
                value: data.courses.value === null ? '—' : data.courses.value.toLocaleString(),
                note: data.courses.note,
                trend: data.courses.trend,
              },
            ]}
          />

          <div className="swiss-grid-12">
            <div className="col-8">
              <SectionBlock
                title="Department directory"
                caption="Active academic units and assigned Heads of Department"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Departments')}>
                    Manage
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
                flushBody
              >
                <DepartmentPreview csrf={csrf} refresh={refresh} />
              </SectionBlock>
            </div>

            <div className="col-4">
              <SectionBlock
                title="Recent audit stream"
                caption="Sensitive administrative mutations"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Audit logs')}>
                    View all
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
                flushBody
              >
                {data.recentActivity.length ? (
                  <div className="activity-list">
                    {data.recentActivity.slice(0, 5).map((entry) => (
                      <div key={entry._id} className="activity-row">
                        <div className="activity-icon" aria-hidden="true">
                          <SwissIcon name="check" size={13} />
                        </div>
                        <div>
                          <div className="activity-title">
                            <strong>{entry.actorLabel}</strong> {entry.summary}
                          </div>
                          <div className="activity-time">{formatDate(entry.createdAt)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState message="No recent activity" detail="Administrative changes will appear here once recorded." />
                )}
              </SectionBlock>
            </div>
          </div>

          <div className="swiss-grid-12">
            <div className="col-7">
              <SectionBlock
                title="Connected institutional operations"
                caption="Live module feeds vs. unintegrated module endpoints"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Reports')}>
                    Full report
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
                flushBody
              >
                <div className="ops-list">
                  <div className="ops-row">
                    <div>
                      <div className="ops-title">Fee collection overview</div>
                      <div className="ops-copy">{data.feeCollection.note}</div>
                    </div>
                    <div className="ops-value tabular-nums">
                      {data.feeCollection.value === null ? 'No records yet' : `₹${data.feeCollection.value.toLocaleString('en-IN')}`}
                    </div>
                  </div>
                  <div className="ops-row">
                    <div>
                      <div className="ops-title">Attendance oversight</div>
                      <div className="ops-copy">{data.attendance.note}</div>
                    </div>
                    <div className="ops-value tabular-nums">
                      {data.attendance.value === null ? 'No records yet' : `${data.attendance.value}%`}
                    </div>
                  </div>
                  <div className="ops-row">
                    <div>
                      <div className="ops-title">Examination schedules &amp; publication</div>
                      <div className="ops-copy">{data.examinations.note}</div>
                    </div>
                    <div className="ops-value tabular-nums">
                      {data.examinations.value === null ? 'No records yet' : `${data.examinations.value} active`}
                    </div>
                  </div>
                </div>
              </SectionBlock>
            </div>

            <div className="col-5">
              <SectionBlock
                title="System notices"
                caption="Platform & integration advisories"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Notifications')}>
                    Manage
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
              >
                <div className="notifications">
                  {data.notifications.map((notice) => (
                    <div key={notice.title} className={`notice ${notice.tone === 'warning' ? 'warning' : ''}`}>
                      <div className="notice-mark" aria-hidden="true">
                        <SwissIcon name={notice.tone === 'warning' ? 'alert' : 'info'} size={13} />
                      </div>
                      <div>
                        <div className="notice-title">{notice.title}</div>
                        <div className="notice-copy">{notice.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </SectionBlock>
            </div>
          </div>
        </>
      )}
    </>
  );
}
