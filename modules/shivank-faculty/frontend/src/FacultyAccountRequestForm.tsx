import { useEffect, useState, type FormEvent } from 'react';
import { SwissAuthCard } from '../../../../shared/components/src';

type DeptOption = { id: string; code: string; name: string };

/**
 * Purpose: Render the public Faculty Create Account request form allowing teachers and staff to submit complete profile details for Admin/Dean/HOD approval.
 * Inputs: onBack callback to return to the Faculty Portal sign-in screen.
 * Outputs: SwissAuthCard form or submission confirmation card with reference ID.
 * Side Effects: Fetches GET /api/public/departments and posts validated payload to POST /api/public/faculty-account-requests.
 */
export default function FacultyAccountRequestForm({ onBack }: { onBack: () => void }) {
  const [departments, setDepartments] = useState<DeptOption[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [alternateEmail, setAlternateEmail] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [requestedRole, setRequestedRole] = useState<'FACULTY' | 'CLASS_MENTOR' | 'STAFF'>('FACULTY');
  const [isSubjectTeacher, setIsSubjectTeacher] = useState(false);
  const [subjectsTaught, setSubjectsTaught] = useState('');
  const [designation, setDesignation] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [qualification, setQualification] = useState('');
  const [specialization, setSpecialization] = useState('');
  const [experienceYears, setExperienceYears] = useState('0');
  const [joiningDate, setJoiningDate] = useState('');
  const [assignedClassSection, setAssignedClassSection] = useState('');
  const [employmentType, setEmploymentType] = useState('');
  const [gender, setGender] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [cabinRoom, setCabinRoom] = useState('');
  const [highestDegreeUniversity, setHighestDegreeUniversity] = useState('');
  const [passingYear, setPassingYear] = useState('');
  const [currentAddress, setCurrentAddress] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedRef, setSubmittedRef] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/public/departments')
      .then((res) => res.json())
      .then((body: { data?: { items?: DeptOption[] } }) => {
        if (!active) return;
        const items = body.data?.items ?? [];
        setDepartments(items);
        if (items.length > 0) setDepartmentId(items[0].id);
      })
      .catch(() => {
        if (active) setError('Unable to load departments right now. Please refresh and try again.');
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/public/faculty-account-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName,
          email,
          phone,
          alternateEmail: alternateEmail.trim(),
          departmentId,
          requestedRole,
          isSubjectTeacher,
          subjectsTaught,
          designation,
          employeeCode,
          qualification,
          specialization,
          experienceYears: Number(experienceYears || 0),
          joiningDate,
          assignedClassSection,
          employmentType,
          gender,
          dateOfBirth,
          emergencyContact,
          cabinRoom,
          highestDegreeUniversity,
          passingYear,
          currentAddress,
          remarks,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { requestId?: string };
        error?: string;
        requestId?: string;
      };
      if (!res.ok) {
        const msg = body.error || `Submission failed (HTTP ${res.status}).`;
        throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
      }
      setSubmittedRef(body.data?.requestId ?? 'SUBMITTED');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit account request.');
    } finally {
      setSubmitting(false);
    }
  }

  if (submittedRef) {
    return (
      <SwissAuthCard portalLabel="Faculty Portal">
        <h1>Request submitted</h1>
        <p>
          Your faculty account request has been sent to your <strong>HOD</strong>, <strong>Dean</strong>, and{' '}
          <strong>IT Cell Admin</strong> for review.
        </p>
        <div className="notice-banner" style={{ marginTop: 12 }}>
          Reference ID: <code className="tabular-nums">{submittedRef}</code>
        </div>
        <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
          Once approved, you will receive a name-based Login ID (e.g. <code>FAC-YOUR-NAME</code>) and a temporary password.
        </p>
        <button type="button" className="btn btn-primary" style={{ width: '100%', marginTop: 12 }} onClick={onBack}>
          Back to Sign In
        </button>
      </SwissAuthCard>
    );
  }

  return (
    <SwissAuthCard portalLabel="Faculty Portal">
      <h1>Create Faculty Account</h1>
      <p>Submit your complete academic details for Admin, Dean, or HOD approval.</p>
      <form className="login-form" onSubmit={(e) => { void handleSubmit(e); }} style={{ maxHeight: '62vh', overflowY: 'auto', paddingRight: 4 }}>
        <div className="field">
          <label htmlFor="req-name">Full Name *</label>
          <input id="req-name" className="input" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Dr. Rajesh Kumar" />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-email">Official Email *</label>
            <input id="req-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@college.edu" />
          </div>
          <div className="field">
            <label htmlFor="req-phone">Mobile Number *</label>
            <input id="req-phone" className="input" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98XXXXXXXX" />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-dept">Department *</label>
            <select id="req-dept" className="input" required value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="req-role">Role Requested *</label>
            <select id="req-role" className="input" value={requestedRole} onChange={(e) => setRequestedRole(e.target.value as 'FACULTY' | 'CLASS_MENTOR' | 'STAFF')}>
              <option value="FACULTY">Faculty</option>
              <option value="CLASS_MENTOR">Class Mentor</option>
              <option value="STAFF">Academic Staff</option>
            </select>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={isSubjectTeacher}
            onChange={(e) => setIsSubjectTeacher(e.target.checked)}
          />
          <span>Also a <strong>Subject Teacher</strong> (optional, can be changed anytime)</span>
        </label>
        {isSubjectTeacher && (
          <div className="field">
            <label htmlFor="req-subjects">Subjects Taught (comma-separated)</label>
            <input
              id="req-subjects"
              className="input"
              value={subjectsTaught}
              onChange={(e) => setSubjectsTaught(e.target.value)}
              placeholder="e.g. DBMS, Data Structures, OS"
            />
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-desig">Designation *</label>
            <input id="req-desig" className="input" required value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Assistant Professor" />
          </div>
          <div className="field">
            <label htmlFor="req-emp">Employee Code</label>
            <input id="req-emp" className="input" value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} placeholder="EMP-1042" />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-qual">Qualification *</label>
            <input id="req-qual" className="input" required value={qualification} onChange={(e) => setQualification(e.target.value)} placeholder="Ph.D. / M.Tech / MCA" />
          </div>
          <div className="field">
            <label htmlFor="req-spec">Specialization</label>
            <input id="req-spec" className="input" value={specialization} onChange={(e) => setSpecialization(e.target.value)} placeholder="AI / DBMS / Networks" />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-exp">Experience (Years)</label>
            <input id="req-exp" className="input" type="number" min={0} max={60} value={experienceYears} onChange={(e) => setExperienceYears(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="req-join">Joining Date</label>
            <input id="req-join" className="input" type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-class">Assigned Class / Section</label>
            <input id="req-class" className="input" value={assignedClassSection} onChange={(e) => setAssignedClassSection(e.target.value)} placeholder="e.g. BCA 4th Sem - A" />
          </div>
          <div className="field">
            <label htmlFor="req-emp-type">Employment Type</label>
            <select id="req-emp-type" className="input" value={employmentType} onChange={(e) => setEmploymentType(e.target.value)}>
              <option value="">Select (optional)</option>
              <option value="permanent">Permanent</option>
              <option value="contractual">Contractual</option>
              <option value="visiting">Visiting</option>
              <option value="guest">Guest Faculty</option>
            </select>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-gender">Gender</label>
            <select id="req-gender" className="input" value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">Select (optional)</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="req-dob">Date of Birth</label>
            <input id="req-dob" className="input" type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-emergency">Emergency Contact</label>
            <input id="req-emergency" className="input" value={emergencyContact} onChange={(e) => setEmergencyContact(e.target.value)} placeholder="+91 98XXXXXXXX" />
          </div>
          <div className="field">
            <label htmlFor="req-cabin">Cabin / Staff Room</label>
            <input id="req-cabin" className="input" value={cabinRoom} onChange={(e) => setCabinRoom(e.target.value)} placeholder="e.g. Block B, Room 204" />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
          <div className="field">
            <label htmlFor="req-univ">Degree University</label>
            <input id="req-univ" className="input" value={highestDegreeUniversity} onChange={(e) => setHighestDegreeUniversity(e.target.value)} placeholder="e.g. MDU Rohtak" />
          </div>
          <div className="field">
            <label htmlFor="req-year">Passing Year</label>
            <input id="req-year" className="input" value={passingYear} onChange={(e) => setPassingYear(e.target.value)} placeholder="2018" maxLength={10} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="req-alt-email">Alternate Email</label>
          <input id="req-alt-email" className="input" type="email" value={alternateEmail} onChange={(e) => setAlternateEmail(e.target.value)} placeholder="optional@gmail.com" />
        </div>
        <div className="field">
          <label htmlFor="req-address">Current Address</label>
          <input id="req-address" className="input" value={currentAddress} onChange={(e) => setCurrentAddress(e.target.value)} placeholder="City, Sector / Area" />
        </div>
        <div className="field">
          <label htmlFor="req-remarks">Note for HOD / Dean / Admin</label>
          <input id="req-remarks" className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Subjects taught, class assigned, etc." />
        </div>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button type="submit" className="btn btn-primary" disabled={submitting || !departmentId} style={{ width: '100%' }}>
          {submitting ? 'Submitting request…' : 'Submit Account Request'}
        </button>
        <button type="button" className="btn btn-sm" onClick={onBack}>
          Back to Sign In
        </button>
      </form>
    </SwissAuthCard>
  );
}
