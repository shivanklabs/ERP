import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatShortDate, studentRequest, type ComplaintItem, type GatepassItem } from '../api';

export function ServicesView({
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
  const [gatepasses, setGatepasses] = useState<GatepassItem[]>([]);
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [passType, setPassType] = useState<'day_out' | 'weekend' | 'medical' | 'home'>('day_out');
  const [destination, setDestination] = useState('');
  const [outDate, setOutDate] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [passReason, setPassReason] = useState('');
  const [savingPass, setSavingPass] = useState(false);

  const [category, setCategory] = useState<'academic' | 'hostel' | 'facility' | 'transport' | 'other'>('facility');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [savingComplaint, setSavingComplaint] = useState(false);
  const [serviceViewMode, setServiceViewMode] = useState<'all' | 'gatepass' | 'complaints'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [gp, cmp] = await Promise.all([
        studentRequest<GatepassItem[]>('/student/gatepasses', csrf),
        studentRequest<ComplaintItem[]>('/student/complaints', csrf),
      ]);
      setGatepasses(gp);
      setComplaints(cmp);
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Unable to load gatepasses and complaints.');
    } finally {
      setLoading(false);
    }
  }, [csrf, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitGatepass(event: FormEvent) {
    event.preventDefault();
    setSavingPass(true);
    setError('');
    try {
      await studentRequest('/student/gatepasses', csrf, {
        method: 'POST',
        body: JSON.stringify({ passType, destination, outDate, returnDate, reason: passReason }),
      });
      setDestination('');
      setOutDate('');
      setReturnDate('');
      setPassReason('');
      onSuccess('Gatepass request submitted.');
      await load();
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Could not submit gatepass request.');
    } finally {
      setSavingPass(false);
    }
  }

  async function submitComplaint(event: FormEvent) {
    event.preventDefault();
    setSavingComplaint(true);
    setError('');
    try {
      await studentRequest('/student/complaints', csrf, {
        method: 'POST',
        body: JSON.stringify({ category, priority, subject, description }),
      });
      setSubject('');
      setDescription('');
      onSuccess('Student complaint logged.');
      await load();
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Could not submit complaint.');
    } finally {
      setSavingComplaint(false);
    }
  }

  if (loading) return <div className="panel">Loading gatepass requests and student complaints…</div>;

  const q = query.trim().toLowerCase();
  const filteredGatepasses = gatepasses.filter(
    (g) => !q || g.destination.toLowerCase().includes(q) || g.reason.toLowerCase().includes(q) || g.status.toLowerCase().includes(q),
  );
  const filteredComplaints = complaints.filter(
    (c) => !q || c.subject.toLowerCase().includes(q) || c.category.toLowerCase().includes(q) || c.status.toLowerCase().includes(q),
  );

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CAMPUS SERVICES</div>
          <h1 className="page-title">Gatepass &amp; Complaints</h1>
          <p className="page-subtitle">Apply for hostel/campus gatepasses and track grievance or facility complaints.</p>
        </div>
        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="services-view-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="services-view-filter"
            className="select-input input"
            value={serviceViewMode}
            onChange={(e) => setServiceViewMode(e.target.value as 'all' | 'gatepass' | 'complaints')}
          >
            <option value="all">All Services</option>
            <option value="gatepass">Gatepass</option>
            <option value="complaints">Complaints</option>
          </select>
        </div>
      </div>

      {error && <div className="notice-banner warn">{error}</div>}

      <div className={serviceViewMode === 'all' ? 'student-two-col' : 'view-grid'}>
        {(serviceViewMode === 'all' || serviceViewMode === 'gatepass') && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">New Gatepass Request</div>
              <div className="panel-caption">Day-out, weekend, medical, or home leave request</div>
            </div>
          </div>
          <form className="view-grid" onSubmit={submitGatepass}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="gp-type">Pass Type</label>
                <select id="gp-type" className="input" value={passType} onChange={(e) => setPassType(e.target.value as typeof passType)}>
                  <option value="day_out">Day Out</option>
                  <option value="weekend">Weekend</option>
                  <option value="medical">Medical</option>
                  <option value="home">Home Visit</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="gp-dest">Destination</label>
                <input id="gp-dest" className="input" value={destination} onChange={(e) => setDestination(e.target.value)} required placeholder="City / Home" />
              </div>
              <div className="field">
                <label htmlFor="gp-out">Out Date</label>
                <input id="gp-out" className="input" type="date" value={outDate} onChange={(e) => setOutDate(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="gp-ret">Return Date</label>
                <input id="gp-ret" className="input" type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} required />
              </div>
            </div>
            <div className="field">
              <label htmlFor="gp-reason">Reason</label>
              <textarea id="gp-reason" className="textarea" value={passReason} onChange={(e) => setPassReason(e.target.value)} required minLength={5} />
            </div>
            <div>
              <button className="btn btn-primary" type="submit" disabled={savingPass}>
                {savingPass ? 'Submitting…' : 'Submit Gatepass Request'}
              </button>
            </div>
          </form>

          <div style={{ marginTop: 18 }}>
            <div className="panel-title" style={{ marginBottom: 8 }}>Gatepass History</div>
            {filteredGatepasses.length === 0 ? (
              <div className="empty-state">No gatepasses match your filter.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Destination</th>
                      <th>Dates</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredGatepasses.map((gp) => (
                      <tr key={gp.id}>
                        <td>
                          <div className="primary-text">{gp.destination} ({gp.passType.replace('_', ' ')})</div>
                          <div className="secondary-text">{gp.remarks || gp.reason}</div>
                        </td>
                        <td>{formatShortDate(gp.outDate)} → {formatShortDate(gp.returnDate)}</td>
                        <td><span className={`status-pill ${gp.status === 'pending' ? 'pending' : gp.status === 'rejected' ? 'inactive' : ''}`}>{gp.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
        )}

        {(serviceViewMode === 'all' || serviceViewMode === 'complaints') && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">New Complaint</div>
              <div className="panel-caption">Report academic, hostel, facility, or transport issues</div>
            </div>
          </div>
          <form className="view-grid" onSubmit={submitComplaint}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="cm-cat">Category</label>
                <select id="cm-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
                  <option value="academic">Academic</option>
                  <option value="hostel">Hostel</option>
                  <option value="facility">Facility / IT</option>
                  <option value="transport">Transport</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="cm-prio">Priority</label>
                <select id="cm-prio" className="input" value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="cm-subj">Subject</label>
              <input id="cm-subj" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} required minLength={4} placeholder="Short summary of the issue" />
            </div>
            <div className="field">
              <label htmlFor="cm-desc">Description</label>
              <textarea id="cm-desc" className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} required minLength={10} placeholder="Provide location, details, and impact…" />
            </div>
            <div>
              <button className="btn btn-primary" type="submit" disabled={savingComplaint}>
                {savingComplaint ? 'Submitting…' : 'Submit Complaint'}
              </button>
            </div>
          </form>

          <div style={{ marginTop: 18 }}>
            <div className="panel-title" style={{ marginBottom: 8 }}>Complaint History</div>
            {filteredComplaints.length === 0 ? (
              <div className="empty-state">No complaints match your filter.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Subject</th>
                      <th>Category</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredComplaints.map((cmp) => (
                      <tr key={cmp.id}>
                        <td>
                          <div className="primary-text">{cmp.subject}</div>
                          <div className="secondary-text">{cmp.resolutionNote || cmp.description}</div>
                        </td>
                        <td>{cmp.category} · {cmp.priority}</td>
                        <td><span className={`status-pill ${cmp.status !== 'resolved' ? 'pending' : ''}`}>{cmp.status.replace('_', ' ')}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
        )}
      </div>
    </div>
  );
}
