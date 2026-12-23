import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FilterToolbar,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatStrip,
  StatusBadge,
} from '../../../../shared/components/src';

type CounsellingInquiry = {
  id: string;
  referenceCode: string;
  name: string;
  phone: string;
  email: string;
  programme: string;
  fatherOrGuardianName: string;
  dateOfBirth: string;
  gender: string;
  category: string;
  lastQualification: string;
  boardOrUniversity: string;
  percentageOrCgpa: string;
  passingYear: string;
  cityState: string;
  preferredMode: string;
  applicantQuery: string;
  status: 'new' | 'contacted' | 'resolved';
  counsellorName: string;
  counsellorResponse: string;
  followUpDate: string;
  createdAt: string;
};

type CounsellingResponsePayload = {
  summary: { total: number; newCount: number; contactedCount: number; resolvedCount: number };
  items: CounsellingInquiry[];
};

/**
 * Purpose: Render the Counselling Department desk inside Faculty Portal for handling new admission applications and inquiries.
 * Inputs: Scoped api helper, counsellorDefaultName, and onToast notification callback.
 * Outputs: Swiss Academic view with summary stats, applicant table, and Details & Respond modal.
 * Side Effects: Calls GET /api/faculty/counselling/inquiries and PATCH /api/faculty/counselling/inquiries/:id.
 */
export function FacultyCounsellingDesk({
  api,
  counsellorDefaultName,
  onToast,
}: {
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  counsellorDefaultName: string;
  onToast: (message: string) => void;
}) {
  const [data, setData] = useState<CounsellingResponsePayload | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'new' | 'contacted' | 'resolved'>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<CounsellingInquiry | null>(null);
  const [replyStatus, setReplyStatus] = useState<'new' | 'contacted' | 'resolved'>('contacted');
  const [replyCounsellor, setReplyCounsellor] = useState('');
  const [replyFollowUp, setReplyFollowUp] = useState('');
  const [replyText, setReplyText] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ status: statusFilter });
      if (query.trim()) params.set('q', query.trim());
      const res = await api<CounsellingResponsePayload>(`/faculty/counselling/inquiries?${params}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Counselling inquiries.');
    } finally {
      setLoading(false);
    }
  }, [api, query, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveResponse(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      await api(`/faculty/counselling/inquiries/${selected.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: replyStatus,
          counsellorName: replyCounsellor.trim() || counsellorDefaultName,
          followUpDate: replyFollowUp,
          counsellorResponse: replyText.trim(),
        }),
      });
      setSelected(null);
      onToast(`Counselling response saved for ${selected.name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save response.');
    } finally {
      setSaving(false);
    }
  }

  const summary = data?.summary;

  return (
    <>
      <PageHeader
        eyebrow="ADMISSIONS & STUDENT GUIDANCE"
        title="Counselling Department"
        subtitle="Review direct admission applications from the college website, check applicant qualifications, and send Counselling responses."
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Total inquiries', value: summary ? summary.total : '—', note: 'All active applicants' },
          { label: 'New requests', value: summary ? summary.newCount : '—', note: 'Awaiting first response' },
          { label: 'Contacted', value: summary ? summary.contactedCount : '—', note: 'Counselling in progress' },
          { label: 'Resolved', value: summary ? summary.resolvedCount : '—', note: 'Completed / guided' },
        ]}
      />

      <FilterToolbar
        left={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(['all', 'new', 'contacted', 'resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                className={`btn ${statusFilter === st ? 'btn-primary' : ''}`}
                onClick={() => setStatusFilter(st)}
              >
                {st === 'all' ? 'All' : st.charAt(0).toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>
        }
        right={
          <input
            className="input"
            placeholder="Search name, ref ID, phone, city..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ minWidth: 220 }}
          />
        }
      />

      <SectionBlock title="Admission & counselling queue" caption="Connected live to public college website applications" flushBody>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Applicant & Ref ID</th>
                <th>Contact & Mode</th>
                <th>Programme & Qualification</th>
                <th>Status</th>
                <th>Counselling Response</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="primary-text">{item.name}</div>
                    <div className="secondary-text tabular-nums">{item.referenceCode || '—'} · {item.cityState || item.email || '—'}</div>
                  </td>
                  <td>
                    <div className="tabular-nums">{item.phone}</div>
                    <div className="secondary-text">{item.preferredMode}</div>
                  </td>
                  <td>
                    <div>{item.programme}</div>
                    {(item.lastQualification || item.percentageOrCgpa) && (
                      <div className="secondary-text">{[item.lastQualification, item.percentageOrCgpa].filter(Boolean).join(' · ')}</div>
                    )}
                  </td>
                  <td>
                    <StatusBadge
                      status={item.status}
                      tone={item.status === 'resolved' ? 'success' : item.status === 'contacted' ? 'warning' : 'neutral'}
                    />
                  </td>
                  <td>
                    <div className="secondary-text" style={{ maxWidth: 240 }}>
                      {item.counsellorResponse || 'Pending response'}
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setSelected(item);
                        setReplyStatus(item.status);
                        setReplyCounsellor(item.counsellorName || counsellorDefaultName);
                        setReplyFollowUp(item.followUpDate || '');
                        setReplyText(item.counsellorResponse || '');
                      }}
                    >
                      Details & Respond
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <EmptyState message="Loading Counselling queue…" />}
          {!loading && !(data?.items.length) && <EmptyState message="No admission inquiries match the current filter." />}
        </div>
      </SectionBlock>

      {selected && (
        <DialogModal title={`Applicant Details · ${selected.referenceCode || selected.name}`} onClose={() => setSelected(null)}>
          <div style={{ display: 'grid', gap: 10 }}>
            <div className="secondary-text">
              <strong>Applicant:</strong> {selected.name} · <strong>Phone:</strong> {selected.phone} · <strong>Email:</strong> {selected.email || '—'}
            </div>
            <div className="secondary-text">
              <strong>Guardian:</strong> {selected.fatherOrGuardianName || '—'} · <strong>DOB / Gender / Category:</strong> {[selected.dateOfBirth, selected.gender, selected.category].filter(Boolean).join(' / ') || '—'}
            </div>
            <div className="secondary-text">
              <strong>Qualification:</strong> {[selected.lastQualification, selected.boardOrUniversity, selected.percentageOrCgpa, selected.passingYear].filter(Boolean).join(' · ') || '—'}
            </div>
            <div className="secondary-text">
              <strong>City:</strong> {selected.cityState || '—'} · <strong>Programme:</strong> {selected.programme} · <strong>Mode:</strong> {selected.preferredMode}
            </div>
            {selected.applicantQuery && (
              <InlineNotice tone="info" title="Applicant Query">{selected.applicantQuery}</InlineNotice>
            )}
            <form onSubmit={saveResponse}>
              <div className="form-grid">
                <FormField label="Workflow Status">
                  <select className="input" value={replyStatus} onChange={(e) => setReplyStatus(e.target.value as 'new' | 'contacted' | 'resolved')}>
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </FormField>
                <FormField label="Counsellor Name">
                  <input className="input" value={replyCounsellor} onChange={(e) => setReplyCounsellor(e.target.value)} maxLength={120} />
                </FormField>
                <FormField label="Follow-up Date">
                  <input className="input" type="date" value={replyFollowUp} onChange={(e) => setReplyFollowUp(e.target.value)} />
                </FormField>
                <FormField label="Counselling Response" fullWidth>
                  <textarea className="input" rows={3} value={replyText} onChange={(e) => setReplyText(e.target.value)} maxLength={800} placeholder="Write guidance, eligibility confirmation, or next steps for the applicant..." />
                </FormField>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setSelected(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save Response'}</button>
              </div>
            </form>
          </div>
        </DialogModal>
      )}
    </>
  );
}
