import { useState } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import { api, money } from './api';

type FilterMode = 'OVERDUE' | 'DUE_WITHIN_DAYS' | 'ALL_PENDING';

type PreviewItem = {
  invoiceNo: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  classId: string;
  semester: number;
  dueDate: string;
  pendingRupees: number;
  verifiedParentsCount: number;
};

type PreviewResult = {
  items: PreviewItem[];
  totalPendingRupees: number;
  studentsCount: number;
  parentsCount: number;
};

/**
 * Purpose: Compact Swiss Academic Fee Notice Studio panel inside FinancePortal.
 * Allows filtering pending/overdue invoices, previewing matched students & verified parents,
 * customizing the formal reminder message, and dispatching live notices via NotificationOutbox.
 * Inputs: None (uses authenticated Finance API helper with automatic CSRF token).
 * Outputs: Rendered React section element.
 * Side Effects: Calls POST /api/finance/notices/preview and POST /api/finance/notices/send.
 */
export function FeeNoticeStudio() {
  const [filterMode, setFilterMode] = useState<FilterMode>('OVERDUE');
  const [dueWithinDays, setDueWithinDays] = useState('7');
  const [semester, setSemester] = useState('');
  const [title, setTitle] = useState('Fee Payment Reminder');
  const [messageTemplate, setMessageTemplate] = useState(
    'Our records show a pending tuition/fee balance on your student account. Please clear the dues at the earliest to avoid late penalties.',
  );
  const [includeParents, setIncludeParents] = useState(true);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [busyPreview, setBusyPreview] = useState(false);
  const [busySend, setBusySend] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handlePreview() {
    setBusyPreview(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, unknown> = { filterMode };
      if (filterMode === 'DUE_WITHIN_DAYS') payload.dueWithinDays = Number(dueWithinDays) || 7;
      if (semester.trim()) payload.semester = Number(semester);
      const data = await api<PreviewResult>('finance/notices/preview', payload);
      setPreview(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyPreview(false);
    }
  }

  async function handleSend() {
    if (!title.trim() || !messageTemplate.trim()) {
      setError('Provide both a notice title and message template.');
      return;
    }
    setBusySend(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, unknown> = {
        filterMode,
        title: title.trim(),
        messageTemplate: messageTemplate.trim(),
        includeParents,
      };
      if (filterMode === 'DUE_WITHIN_DAYS') payload.dueWithinDays = Number(dueWithinDays) || 7;
      if (semester.trim()) payload.semester = Number(semester);

      const res = await api<{
        refNumber: string;
        studentsNotified: number;
        parentsNotified: number;
        totalPendingRupees: number;
      }>('finance/notices/send', payload);

      setNotice(
        `Dispatched ${res.refNumber} to ${res.studentsNotified} student(s)${includeParents ? ` and ${res.parentsNotified} guardian(s)` : ''} (${money(res.totalPendingRupees)} pending). External alerts are queued for delivery.`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusySend(false);
    }
  }

  return (
    <SectionBlock
      title="Fee Notice Studio"
      caption="Filter overdue or upcoming pending invoices, review matched students & verified guardians, and send formal reminders directly."
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {error && <InlineNotice tone="error">{error}</InlineNotice>}
        {notice && <InlineNotice>{notice}</InlineNotice>}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <FormField label="Invoice Filter">
            <select
              className="input"
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as FilterMode)}
            >
              <option value="OVERDUE">Overdue only</option>
              <option value="DUE_WITHIN_DAYS">Due within days</option>
              <option value="ALL_PENDING">All pending balances</option>
            </select>
          </FormField>
          {filterMode === 'DUE_WITHIN_DAYS' && (
            <FormField label="Within Days">
              <input
                className="input"
                type="number"
                min={1}
                max={90}
                value={dueWithinDays}
                onChange={(e) => setDueWithinDays(e.target.value)}
              />
            </FormField>
          )}
          <FormField label="Semester (optional)">
            <input
              className="input"
              type="number"
              min={1}
              max={12}
              placeholder="All"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
            />
          </FormField>
          <div>
            <button type="button" className="btn" disabled={busyPreview} onClick={() => void handlePreview()}>
              {busyPreview ? 'Checking…' : 'Preview Recipients'}
            </button>
          </div>
        </div>

        <FormField label="Notice Title">
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={160}
          />
        </FormField>

        <FormField label="Formal Message Template">
          <textarea
            className="input"
            rows={3}
            value={messageTemplate}
            onChange={(e) => setMessageTemplate(e.target.value)}
            maxLength={2000}
          />
        </FormField>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px' }}>
            <input
              type="checkbox"
              checked={includeParents}
              onChange={(e) => setIncludeParents(e.target.checked)}
            />
            Send to Students + Verified Parents
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busySend || !preview || preview.items.length === 0}
            onClick={() => void handleSend()}
          >
            {busySend ? 'Dispatching…' : 'Send Fee Notice'}
          </button>
        </div>

        {preview && (
          <div style={{ border: '1px solid var(--border-grid)', background: 'var(--bg-paper)', padding: '10px 12px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginBottom: '10px' }}>
              <StatusBadge status={`${preview.studentsCount} Students`} tone={preview.studentsCount > 0 ? 'warning' : 'neutral'} />
              <StatusBadge status={`${preview.parentsCount} Guardians`} tone="neutral" />
              <span style={{ fontSize: '13px', fontWeight: 600 }}>
                Total Pending: {money(preview.totalPendingRupees)}
              </span>
            </div>
            {preview.items.length === 0 ? (
              <EmptyState message="No pending invoices match this filter" />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Roll No</th>
                      <th>Student</th>
                      <th>Invoice</th>
                      <th>Due Date</th>
                      <th className="amount">Pending INR</th>
                      <th>Parents</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.items.slice(0, 50).map((item) => (
                      <tr key={item.invoiceNo}>
                        <td className="tabular-nums">{item.rollNumber}</td>
                        <td>{item.studentName}</td>
                        <td>{item.invoiceNo}</td>
                        <td>{item.dueDate}</td>
                        <td className="amount">{money(item.pendingRupees)}</td>
                        <td>{item.verifiedParentsCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.items.length > 50 && (
              <div className="helper" style={{ marginTop: '6px' }}>
                Showing first 50 of {preview.items.length} matching invoice(s).
              </div>
            )}
          </div>
        )}
      </div>
    </SectionBlock>
  );
}
