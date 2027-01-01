import { lazy, Suspense, useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { SwissIcon } from '../../../../../shared/components/src';
import {
  formatShortDate,
  studentRequest,
  type AttendanceResponse,
  type CoursesResponse,
  type StudentProfileData,
  type TimetableResponse,
} from '../api';
import { AttendanceSubjectBarGraph } from './Charts';

const StudentQrAttendanceView = lazy(() =>
  import('../../../../qr-attendance/frontend/src/StudentQrAttendanceView').then((m) => ({
    default: m.StudentQrAttendanceView,
  })),
);

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const maxSide = 160;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function ProfileView({
  csrf,
  query,
  onSuccess,
  onAuthError,
}: {
  csrf: string;
  query: string;
  onSuccess: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [profile, setProfile] = useState<StudentProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingContact, setSavingContact] = useState(false);

  const [avatarUrl, setAvatarUrl] = useState('');
  const [guardianContactName, setGuardianContactName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [currentAddress, setCurrentAddress] = useState('');

  const [reqPhone, setReqPhone] = useState('');
  const [reqEmail, setReqEmail] = useState('');
  const [reqReason, setReqReason] = useState('');
  const [sendingReq, setSendingReq] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  const [alertChannel, setAlertChannel] = useState<'email' | 'whatsapp' | 'sms' | 'in_app'>('email');
  const [savingAlertChannel, setSavingAlertChannel] = useState(false);
  const [profileSectionView, setProfileSectionView] = useState<'all' | 'identity' | 'courses' | 'security'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await studentRequest<StudentProfileData>('/student/profile', csrf);
      setProfile(data);
      setAvatarUrl(data.avatarUrl);
      setGuardianContactName(data.guardianContactName);
      setGuardianPhone(data.guardianPhone);
      setCurrentAddress(data.currentAddress);
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Could not load student profile.');
    } finally {
      setLoading(false);
    }
  }, [csrf, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAvatarPick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setAvatarUrl(dataUrl);
      onSuccess('Photo prepared — click "Save Profile & Address" to apply.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not process image.');
    }
  }

  async function saveAddressAndPhoto(event: FormEvent) {
    event.preventDefault();
    setSavingContact(true);
    setError('');
    try {
      const updated = await studentRequest<StudentProfileData>('/student/profile/contact', csrf, {
        method: 'PATCH',
        body: JSON.stringify({
          avatarUrl,
          guardianContactName,
          guardianPhone,
          currentAddress,
        }),
      });
      setProfile((prev) => (prev ? { ...prev, ...updated } : updated));
      onSuccess('Profile photo and address details updated.');
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Failed to update profile details.');
    } finally {
      setSavingContact(false);
    }
  }

  async function submitChangeRequest(event: FormEvent) {
    event.preventDefault();
    setSendingReq(true);
    setError('');
    try {
      await studentRequest('/student/profile/contact-request', csrf, {
        method: 'POST',
        body: JSON.stringify({
          requestedPhone: reqPhone,
          requestedAlternateEmail: reqEmail,
          reason: reqReason,
        }),
      });
      setReqPhone('');
      setReqEmail('');
      setReqReason('');
      onSuccess('Mobile/Email change request submitted for review.');
      await load();
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Could not submit change request.');
    } finally {
      setSendingReq(false);
    }
  }

  async function submitPasswordChange(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setChangingPass(true);
    try {
      await studentRequest('/auth/change-password', csrf, {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onSuccess('Password updated securely.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password change failed.');
    } finally {
      setChangingPass(false);
    }
  }

  /**
   * Purpose: Save the student's single preferred alert channel (email, whatsapp, sms, or in_app).
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/auth/update-notification-channel with CSRF token.
   */
  async function submitAlertChannel(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSavingAlertChannel(true);
    try {
      const res = await studentRequest<{ preferredNotificationChannel: 'email' | 'whatsapp' | 'sms' | 'in_app' }>(
        '/auth/update-notification-channel',
        csrf,
        {
          method: 'POST',
          body: JSON.stringify({ channel: alertChannel }),
        },
      );
      setAlertChannel(res.preferredNotificationChannel);
      onSuccess(`Alerts will now be sent only via ${res.preferredNotificationChannel.toUpperCase()}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update alert preference.');
    } finally {
      setSavingAlertChannel(false);
    }
  }

  if (loading) return <div className="panel">Loading your academic profile…</div>;
  if (!profile) return <div className="notice-banner warn">{error || 'Profile unavailable.'}</div>;

  const initialsText = profile.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const q = query.trim().toLowerCase();
  const filteredCourses = (profile.courses ?? []).filter(
    (c) => !q || c.courseCode.toLowerCase().includes(q) || c.title.toLowerCase().includes(q) || c.facultyName.toLowerCase().includes(q),
  );
  const filteredRequests = (profile.changeRequests ?? []).filter(
    (r) =>
      !q ||
      r.requestedPhone.toLowerCase().includes(q) ||
      r.requestedAlternateEmail.toLowerCase().includes(q) ||
      r.status.toLowerCase().includes(q) ||
      r.reason.toLowerCase().includes(q),
  );

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STUDENT RECORD</div>
          <h1 className="page-title">My Profile &amp; Academic Record</h1>
          <p className="page-subtitle">Manage your profile photo, address, enrolled courses, password, and contact update requests.</p>
        </div>
        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="profile-view-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="profile-view-filter"
            className="select-input input"
            value={profileSectionView}
            onChange={(e) => setProfileSectionView(e.target.value as 'all' | 'identity' | 'courses' | 'security')}
          >
            <option value="all">All Sections</option>
            <option value="identity">Personal &amp; Academic Info</option>
            <option value="courses">Enrolled Courses</option>
            <option value="security">Security &amp; Requests</option>
          </select>
        </div>
      </div>

      {error && <div className="notice-banner warn">{error}</div>}

      {(profileSectionView === 'all' || profileSectionView === 'identity') && (
      <div className="student-split">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Personal &amp; Academic Identity</div>
              <div className="panel-caption">Verified enrollment and institutional contact details</div>
            </div>
            <span className="status-pill">{profile.status}</span>
          </div>

          <div className="profile-avatar-row">
            <div className="profile-avatar-lg">
              {avatarUrl ? <img src={avatarUrl} alt={profile.fullName} /> : initialsText}
            </div>
            <div>
              <div className="primary-text" style={{ fontSize: 15 }}>{profile.fullName}</div>
              <div className="secondary-text" style={{ fontSize: 11 }}>{profile.program} · Semester {profile.semester}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <label className="btn btn-light" style={{ display: 'inline-flex', alignItems: 'center' }}>
                  Upload Photo
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleAvatarPick} hidden />
                </label>
                {avatarUrl && (
                  <button className="btn" type="button" onClick={() => setAvatarUrl('')}>Remove Photo</button>
                )}
              </div>
            </div>
          </div>

          <div className="kv-grid">
            <div className="kv-item"><div className="kv-label">Student ID</div><div className="kv-value">{profile.loginId || profile.studentId}</div></div>
            <div className="kv-item"><div className="kv-label">Roll Number</div><div className="kv-value">{profile.rollNumber}</div></div>
            <div className="kv-item"><div className="kv-label">Program</div><div className="kv-value">{profile.program}</div></div>
            <div className="kv-item"><div className="kv-label">Department</div><div className="kv-value">{profile.departmentName} ({profile.departmentCode})</div></div>
            <div className="kv-item"><div className="kv-label">Class / Section</div><div className="kv-value">{profile.classId}</div></div>
            <div className="kv-item"><div className="kv-label">Academic Year / Batch</div><div className="kv-value">{profile.academicYear} ({profile.admissionBatch})</div></div>
            <div className="kv-item"><div className="kv-label">Verified Mobile</div><div className="kv-value">{profile.phone || '—'}</div></div>
            <div className="kv-item"><div className="kv-label">College / Alternate Email</div><div className="kv-value">{profile.collegeEmail || '—'}<br />{profile.alternateEmail}</div></div>
            <div className="kv-item"><div className="kv-label">Class Mentor</div><div className="kv-value">{profile.mentorName}</div></div>
            <div className="kv-item"><div className="kv-label">Current Address</div><div className="kv-value">{profile.currentAddress || '—'}</div></div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Contact &amp; Guardian Details</div>
              <div className="panel-caption">Update your photo, current address, and guardian phone</div>
            </div>
          </div>
          <form className="view-grid" onSubmit={saveAddressAndPhoto}>
            <div className="field">
              <label htmlFor="st-avatar-url">Profile Photo URL (optional https://)</label>
              <input
                id="st-avatar-url"
                className="input"
                value={avatarUrl.startsWith('data:') ? '' : avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                placeholder="https://example.test/avatar.jpg (or use Upload Photo)"
              />
            </div>
            <div className="field">
              <label htmlFor="st-address">Student Address</label>
              <textarea
                id="st-address"
                className="textarea"
                value={currentAddress}
                onChange={(e) => setCurrentAddress(e.target.value)}
                maxLength={300}
              />
            </div>
            <div className="field">
              <label htmlFor="st-guardian-name">Guardian Contact Name</label>
              <input id="st-guardian-name" className="input" value={guardianContactName} onChange={(e) => setGuardianContactName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="st-guardian-phone">Guardian Phone</label>
              <input id="st-guardian-phone" className="input" value={guardianPhone} onChange={(e) => setGuardianPhone(e.target.value)} />
            </div>
            <div>
              <button className="btn btn-primary" type="submit" disabled={savingContact}>
                {savingContact ? 'Saving…' : 'Save Profile & Address'}
              </button>
            </div>
          </form>
        </section>
      </div>
      )}

      {(profileSectionView === 'all' || profileSectionView === 'courses') && (
      <section className="panel table-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Enrolled Courses (Semester {profile.semester})</div>
            <div className="panel-caption">Active subjects, credits, and assigned faculty</div>
          </div>
        </div>
        {filteredCourses.length === 0 ? (
          <div className="empty-state">No courses match your search for this semester.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Subject Name</th>
                  <th>Credits</th>
                  <th>Instructor</th>
                </tr>
              </thead>
              <tbody>
                {filteredCourses.map((course) => (
                  <tr key={course.courseCode}>
                    <td className="primary-text">{course.courseCode}</td>
                    <td>{course.title}</td>
                    <td>{course.credits}</td>
                    <td>{course.facultyName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {(profileSectionView === 'all' || profileSectionView === 'security') && (
      <div className="student-two-col">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Contact Update Request</div>
              <div className="panel-caption">Changes to verified mobile or alternate email require Admin/Mentor approval</div>
            </div>
          </div>
          <form className="view-grid" onSubmit={submitChangeRequest}>
            <div className="field">
              <label htmlFor="req-phone">New Mobile Number</label>
              <input id="req-phone" className="input" value={reqPhone} onChange={(e) => setReqPhone(e.target.value)} placeholder="+91 98000 00000" />
            </div>
            <div className="field">
              <label htmlFor="req-email">New Alternate Email</label>
              <input id="req-email" className="input" type="email" value={reqEmail} onChange={(e) => setReqEmail(e.target.value)} placeholder="new.email@example.test" />
            </div>
            <div className="field">
              <label htmlFor="req-reason">Reason for Change</label>
              <textarea id="req-reason" className="textarea" value={reqReason} onChange={(e) => setReqReason(e.target.value)} required minLength={5} placeholder="Explain why you need to update your contact details…" />
            </div>
            <div>
              <button className="btn btn-primary" type="submit" disabled={sendingReq}>
                {sendingReq ? 'Submitting…' : 'Submit Change Request'}
              </button>
            </div>
          </form>

          {filteredRequests.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div className="panel-title" style={{ marginBottom: 8 }}>Update Request History</div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Requested</th>
                      <th>Date</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRequests.map((item) => (
                      <tr key={item.id}>
                        <td>
                          {item.requestedPhone && <div>Phone: {item.requestedPhone}</div>}
                          {item.requestedAlternateEmail && <div>Email: {item.requestedAlternateEmail}</div>}
                        </td>
                        <td>{formatShortDate(item.createdAt)}</td>
                        <td><span className={`status-pill ${item.status === 'pending' ? 'pending' : item.status === 'rejected' ? 'inactive' : ''}`}>{item.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Password &amp; Security</div>
              <div className="panel-caption">Update your account password and notification preference</div>
            </div>
          </div>
          <form className="view-grid" onSubmit={submitPasswordChange}>
            <div className="field">
              <label htmlFor="cur-pw">Current Password</label>
              <input id="cur-pw" className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="new-pw">New Password</label>
              <input id="new-pw" className="input" type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
              <span className="helper">Minimum 12 characters with uppercase, lowercase, and a number.</span>
            </div>
            <div className="field">
              <label htmlFor="conf-pw">Confirm New Password</label>
              <input id="conf-pw" className="input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
            </div>
            <div>
              <button className="btn btn-primary" type="submit" disabled={changingPass}>
                {changingPass ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          </form>

          <form
            className="view-grid"
            style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border-grid)' }}
            onSubmit={submitAlertChannel}
          >
            <div className="field">
              <label htmlFor="student-alert-channel">Preferred Alert Channel (only 1 at a time)</label>
              <select
                id="student-alert-channel"
                className="input"
                value={alertChannel}
                onChange={(e) => setAlertChannel(e.target.value as 'email' | 'whatsapp' | 'sms' | 'in_app')}
              >
                <option value="email">Email</option>
                <option value="whatsapp" disabled>WhatsApp (Currently unavailable)</option>
                <option value="sms" disabled>SMS (Currently unavailable)</option>
                <option value="in_app">In-App Only</option>
              </select>
            </div>
            <div>
              <button className="btn" type="submit" disabled={savingAlertChannel}>
                {savingAlertChannel ? 'Saving…' : 'Save Alert Preference'}
              </button>
            </div>
          </form>
        </section>
      </div>
      )}
    </div>
  );
}

export function AttendanceTimetableView({
  csrf,
  query,
  onAuthError,
}: {
  csrf: string;
  query: string;
  onAuthError: (err: unknown) => void;
}) {
  const [scope, setScope] = useState<'semester' | 'month' | 'year'>('semester');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [attendance, setAttendance] = useState<AttendanceResponse | null>(null);
  const [timetable, setTimetable] = useState<TimetableResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [qrOpenTick, setQrOpenTick] = useState(0);
  const [error, setError] = useState('');
  const [qrRefreshTick, setQrRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const monthParam = scope === 'month' && selectedMonth ? `&month=${encodeURIComponent(selectedMonth)}` : '';
    const semParam = scope === 'semester' && selectedSemester ? `&semester=${encodeURIComponent(selectedSemester)}` : '';
    Promise.all([
      studentRequest<AttendanceResponse>(`/student/attendance?scope=${scope}${monthParam}${semParam}`, csrf),
      studentRequest<TimetableResponse>('/student/timetable', csrf),
    ])
      .then(([attData, ttData]) => {
        if (!active) return;
        setAttendance(attData);
        if (!selectedMonth && attData.activeMonth) setSelectedMonth(attData.activeMonth);
        if (!selectedSemester && attData.semester) setSelectedSemester(String(attData.semester));
        setTimetable(ttData);
      })
      .catch((cause) => {
        if (!active) return;
        onAuthError(cause);
        setError(cause instanceof Error ? cause.message : 'Unable to load attendance and timetable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [csrf, scope, selectedMonth, selectedSemester, qrRefreshTick, onAuthError]);

  if (loading) return <div className="panel">Loading attendance, holidays, and weekly timetable…</div>;
  if (error) return <div className="notice-banner warn">{error}</div>;

  const q = query.trim().toLowerCase();
  const filteredSubjects = (attendance?.subjects ?? []).filter(
    (s) => !q || s.courseCode.toLowerCase().includes(q) || s.courseTitle.toLowerCase().includes(q),
  );

  const filteredHolidays = (attendance?.upcomingHolidays ?? []).filter(
    (h) => !q || h.title.toLowerCase().includes(q) || h.holidayType.toLowerCase().includes(q) || h.description.toLowerCase().includes(q),
  );

  const timeBands = Array.from(
    new Set((timetable?.slots ?? []).map((slot) => `${slot.startTime} - ${slot.endTime}`)),
  ).sort();

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ACADEMIC SCHEDULE</div>
          <h1 className="page-title">Attendance &amp; Class Schedule</h1>
          <p className="page-subtitle">
            {scope === 'month' ? `Month (${attendance?.activeMonth || '—'})` : scope === 'year' ? `Academic Year (${attendance?.academicYear})` : `Semester ${attendance?.semester ?? '—'}`} · Overall attendance:{' '}
            <strong>{attendance?.overallPercentage !== null && attendance?.overallPercentage !== undefined ? `${attendance.overallPercentage}%` : '—'}</strong>{' '}
            ({attendance?.attendedClasses ?? 0}/{attendance?.totalClasses ?? 0} classes)
          </p>
        </div>

        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setQrOpenTick((n) => n + 1)}>
            Scan QR / PIN
          </button>
          <label htmlFor="att-scope-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="att-scope-filter"
            className="select-input input"
            value={scope}
            onChange={(e) => setScope(e.target.value as 'semester' | 'month' | 'year')}
          >
            <option value="semester">Semester-wise</option>
            <option value="month">Month-wise</option>
            <option value="year">Year-wise</option>
          </select>
          {scope === 'semester' && (attendance?.semestersAvailable?.length ?? 0) > 0 && (
            <>
              <label htmlFor="att-sem-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>Semester:</label>
              <select
                id="att-sem-filter"
                aria-label="Select semester"
                className="select-input input"
                value={selectedSemester || String(attendance?.semester ?? '')}
                onChange={(e) => setSelectedSemester(e.target.value)}
              >
                {(attendance?.semestersAvailable ?? []).map((sem) => (
                  <option key={sem} value={String(sem)}>Semester {sem}</option>
                ))}
              </select>
            </>
          )}
          {scope === 'month' && (attendance?.availableMonths?.length ?? 0) > 0 && (
            <select
              aria-label="Select month"
              className="select-input input"
              value={selectedMonth || attendance?.activeMonth || ''}
              onChange={(e) => setSelectedMonth(e.target.value)}
            >
              {attendance?.availableMonths.map((m) => (
                <option key={m.month} value={m.month}>{m.label}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <Suspense fallback={null}>
        <StudentQrAttendanceView csrf={csrf} openRequestTick={qrOpenTick} onMarked={() => setQrRefreshTick((n) => n + 1)} />
      </Suspense>

      <div className="student-split">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Attendance Overview</div>
              <div className="panel-caption">Subject-wise percentage against the 75% minimum requirement</div>
            </div>
          </div>
          <AttendanceSubjectBarGraph
            subjects={filteredSubjects.map((s) => ({
              courseCode: s.courseCode,
              courseTitle: s.courseTitle,
              attendedClasses: s.attendedClasses,
              totalClasses: s.totalClasses,
              percentage: s.percentage ?? 0,
            }))}
          />
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Academic Holidays</div>
              <div className="panel-caption">Upcoming institutional and festival holidays</div>
            </div>
          </div>
          {filteredHolidays.length === 0 ? (
            <div className="empty-state">No upcoming holidays match your filter.</div>
          ) : (
            <div className="notifications">
              {filteredHolidays.map((h) => (
                <div key={h.id} className="notice">
                  <div className="notice-mark" aria-hidden="true"><SwissIcon name="calendar" size={13} /></div>
                  <div>
                    <div className="notice-title">{h.title}</div>
                    <div className="notice-copy">{h.description || 'Campus holiday'}</div>
                    <div className="activity-time">{formatShortDate(h.date)} · {h.holidayType.toUpperCase()}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="panel table-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Attendance Details</div>
            <div className="panel-caption">Minimum 75% attendance is required across all enrolled courses</div>
          </div>
        </div>
        {filteredSubjects.length === 0 ? (
          <div className="empty-state">No attendance records match your filter.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Attended / Total</th>
                  <th>Percentage</th>
                  <th>Status</th>
                  <th>Latest Session</th>
                </tr>
              </thead>
              <tbody>
                {filteredSubjects.map((subject) => {
                  const pct = subject.percentage ?? 0;
                  const low = subject.percentage !== null && subject.percentage < 75;
                  const latest = subject.recentLogs[0];
                  return (
                    <tr key={subject.id}>
                      <td><div className="primary-text">{subject.courseCode} — {subject.courseTitle}</div></td>
                      <td>{subject.attendedClasses} / {subject.totalClasses}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 150 }}>
                          <div className="progress-track" style={{ flex: 1 }}>
                            <div className={`progress-fill ${low ? 'orange' : ''}`} style={{ width: `${Math.min(100, pct)}%` }} />
                          </div>
                          <strong className={low ? 'attendance-warn' : ''}>{subject.percentage !== null ? `${subject.percentage}%` : '—'}</strong>
                        </div>
                      </td>
                      <td><span className={`status-pill ${low ? 'pending' : ''}`}>{low ? 'Below 75%' : 'On Track'}</span></td>
                      <td>{latest ? `${formatShortDate(latest.date)} (${latest.status})` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel table-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Weekly Timetable ({timetable?.classId})</div>
            <div className="panel-caption">Monday to Saturday class schedule · Semester {timetable?.semester}</div>
          </div>
        </div>
        {!timetable || timetable.slots.length === 0 ? (
          <div className="empty-state">No timetable slots published for your class yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="timetable-table">
              <thead>
                <tr>
                  <th>Time Slot</th>
                  {timetable.days.map((day) => (
                    <th key={day}>{day}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {timeBands.map((band) => (
                  <tr key={band}>
                    <td className="primary-text" style={{ whiteSpace: 'nowrap' }}>{band}</td>
                    {timetable.days.map((day) => {
                      const matches = timetable.slots.filter(
                        (slot) =>
                          slot.dayOfWeek === day &&
                          `${slot.startTime} - ${slot.endTime}` === band &&
                          (!q ||
                            slot.courseCode.toLowerCase().includes(q) ||
                            slot.courseTitle.toLowerCase().includes(q) ||
                            slot.room.toLowerCase().includes(q)),
                      );
                      return (
                        <td key={day}>
                          {matches.length === 0 ? (
                            <span className="secondary-text">—</span>
                          ) : (
                            <div style={{ display: 'grid', gap: 6 }}>
                              {matches.map((slot) => (
                                <div key={slot.id} className="timetable-cell-slot">
                                  <span className="slot-time">{slot.courseCode} · {slot.slotType.toUpperCase()}</span>
                                  <span className="primary-text">{slot.courseTitle}</span>
                                  <span className="secondary-text">{slot.facultyName} · {slot.room}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function CoursesAssignmentsView({
  csrf,
  query,
  onSuccess,
  onAuthError,
}: {
  csrf: string;
  query: string;
  onSuccess: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [data, setData] = useState<CoursesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeAssignment, setActiveAssignment] = useState<CoursesResponse['assignments'][number] | null>(null);
  const [submissionText, setSubmissionText] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [coursesViewMode, setCoursesViewMode] = useState<'all' | 'courses' | 'assignments'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await studentRequest<CoursesResponse>('/student/courses', csrf));
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Unable to load courses and assignments.');
    } finally {
      setLoading(false);
    }
  }, [csrf, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  function openSubmission(item: CoursesResponse['assignments'][number]) {
    setActiveAssignment(item);
    setSubmissionText(item.submission.submissionText || '');
    setAttachmentUrl(item.submission.attachmentUrl || '');
  }

  async function handleSubmitAssignment(event: FormEvent) {
    event.preventDefault();
    if (!activeAssignment) return;
    setSubmitting(true);
    setError('');
    try {
      await studentRequest(`/student/assignments/${activeAssignment.id}/submit`, csrf, {
        method: 'POST',
        body: JSON.stringify({ submissionText, attachmentUrl }),
      });
      setActiveAssignment(null);
      onSuccess(`Submission recorded for ${activeAssignment.courseCode}.`);
      await load();
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Could not submit assignment.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="panel">Loading enrolled courses and assignments…</div>;
  if (error && !data) return <div className="notice-banner warn">{error}</div>;

  const q = query.trim().toLowerCase();
  const courses = (data?.courses ?? []).filter(
    (c) => !q || c.courseCode.toLowerCase().includes(q) || c.title.toLowerCase().includes(q) || c.facultyName.toLowerCase().includes(q),
  );
  const assignments = (data?.assignments ?? []).filter(
    (a) => !q || a.courseCode.toLowerCase().includes(q) || a.title.toLowerCase().includes(q),
  );

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">LEARNING RESOURCES</div>
          <h1 className="page-title">Courses &amp; Assignments</h1>
          <p className="page-subtitle">Semester {data?.semester ?? '—'} enrolled subjects, syllabus, assignment materials, and submissions</p>
        </div>
        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="courses-view-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="courses-view-filter"
            className="select-input input"
            value={coursesViewMode}
            onChange={(e) => setCoursesViewMode(e.target.value as 'all' | 'courses' | 'assignments')}
          >
            <option value="all">All Learning Resources</option>
            <option value="courses">Enrolled Courses</option>
            <option value="assignments">Assignments</option>
          </select>
        </div>
      </div>

      {error && <div className="notice-banner warn">{error}</div>}

      {(coursesViewMode === 'all' || coursesViewMode === 'courses') && (
      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Enrolled Courses ({courses.length})</div>
            <div className="panel-caption">Course syllabus and study materials for the current term</div>
          </div>
        </div>
        {courses.length === 0 ? (
          <div className="empty-state">No enrolled courses found.</div>
        ) : (
          <div className="course-cards">
            {courses.map((course) => (
              <article key={course.id} className="course-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="course-code-badge">{course.courseCode} · {course.credits} Credits</span>
                  <span className="status-pill">{course.enrollmentStatus}</span>
                </div>
                <div>
                  <div className="panel-title">{course.title}</div>
                  <div className="panel-caption">Faculty: {course.facultyName}</div>
                </div>
                <div className="material-links">
                  {course.syllabusUrl && (
                    <a className="material-chip" href={course.syllabusUrl} target="_blank" rel="noreferrer">
                      Syllabus ↗
                    </a>
                  )}
                  {course.materials.map((mat, idx) => (
                    <a key={idx} className="material-chip" href={mat.url} target="_blank" rel="noreferrer">
                      {mat.title} ({mat.kind}) ↗
                    </a>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      )}

      {(coursesViewMode === 'all' || coursesViewMode === 'assignments') && (
      <section className="panel table-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Assignments &amp; Submissions ({assignments.length})</div>
            <div className="panel-caption">Download briefs and materials, submit work, and view grades</div>
          </div>
        </div>
        {assignments.length === 0 ? (
          <div className="empty-state">No assignments published for this semester.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Assignment &amp; Materials</th>
                  <th>Course</th>
                  <th>Due Date</th>
                  <th>Status</th>
                  <th>Marks / Feedback</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((item) => {
                  const status = item.submission.status;
                  const pillClass = status === 'pending' ? 'pending' : status === 'late' ? 'inactive' : '';
                  return (
                    <tr key={item.id}>
                      <td style={{ whiteSpace: 'normal', minWidth: 240 }}>
                        <div className="primary-text">{item.title}</div>
                        <div className="secondary-text" style={{ marginBottom: 6 }}>{item.description}</div>
                        <div className="material-links">
                          {item.resourceUrl && (
                            <a className="material-chip" href={item.resourceUrl} target="_blank" rel="noreferrer">Brief ↗</a>
                          )}
                          {(item.materials ?? []).map((mat, idx) => (
                            <a key={idx} className="material-chip" href={mat.url} target="_blank" rel="noreferrer">
                              {mat.title} ({mat.kind}) ↗
                            </a>
                          ))}
                        </div>
                      </td>
                      <td>{item.courseCode}</td>
                      <td>{formatShortDate(item.dueDate)}</td>
                      <td><span className={`status-pill ${pillClass}`}>{status}</span></td>
                      <td>
                        {item.submission.marksObtained !== null
                          ? `${item.submission.marksObtained}/${item.maxMarks}${item.submission.feedback ? ` · ${item.submission.feedback}` : ''}`
                          : `Max ${item.maxMarks}`}
                      </td>
                      <td>
                        {status === 'graded' ? (
                          <span className="secondary-text">Graded</span>
                        ) : (
                          <button className="btn btn-light" type="button" onClick={() => openSubmission(item)}>
                            {status === 'pending' ? 'Submit' : 'Update'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {activeAssignment && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="submit-modal-title">
          <div className="modal">
            <div className="modal-head">
              <div>
                <div className="modal-title" id="submit-modal-title">Submit Assignment</div>
                <div className="panel-caption">{activeAssignment.courseCode} — {activeAssignment.title}</div>
              </div>
              <button className="close-btn" type="button" aria-label="Close" onClick={() => setActiveAssignment(null)}>×</button>
            </div>
            <form className="view-grid" onSubmit={handleSubmitAssignment}>
              <div className="field">
                <label htmlFor="sub-text">Submission Summary / Notes</label>
                <textarea
                  id="sub-text"
                  className="textarea"
                  value={submissionText}
                  onChange={(e) => setSubmissionText(e.target.value)}
                  minLength={5}
                  maxLength={2000}
                  required
                  placeholder="Describe your completed work or paste summary notes…"
                />
              </div>
              <div className="field">
                <label htmlFor="sub-url">Attachment URL (optional, https://)</label>
                <input
                  id="sub-url"
                  className="input"
                  type="url"
                  value={attachmentUrl}
                  onChange={(e) => setAttachmentUrl(e.target.value)}
                  placeholder="https://example.test/my-submission"
                />
              </div>
              <div className="modal-actions">
                <button className="btn" type="button" onClick={() => setActiveAssignment(null)}>Cancel</button>
                <button className="btn btn-primary" type="submit" disabled={submitting}>
                  {submitting ? 'Submitting…' : 'Submit Work'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
