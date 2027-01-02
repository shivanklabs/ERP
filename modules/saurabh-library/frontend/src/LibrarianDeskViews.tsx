import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { StatStrip, SwissIcon } from '../../../../shared/components/src';
import { downloadCsvFile } from './LibraryExtrasViews';
import {
  libraryRequest,
  type AlertChannel,
  type BorrowerCandidate,
  type DepartmentOverviewData,
  type DepartmentRequestRecord,
  type FacultyCandidate,
  type IssueRecord,
  type LibrarianAssignment,
  type LibraryContextData,
  type ManagedBook,
} from './libraryApi';

/**
 * Purpose: Format an ISO date string into a concise readable date label.
 * Inputs: value ISO date string or null.
 * Outputs: Formatted date string or dash.
 * Side Effects: None.
 */
export function formatShortDate(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Purpose: Render a standardized library page header with optional action buttons.
 * Inputs: eyebrow section label, title heading, subtitle description, actions optional ReactNode.
 * Outputs: Header JSX element.
 * Side Effects: None.
 */
export function LibraryHeading({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  );
}

/**
 * Purpose: Render a centered accessible modal dialog.
 * Inputs: title modal heading, children dialog body, onClose close handler.
 * Outputs: Modal JSX element.
 * Side Effects: Calls onClose on backdrop click or close button click.
 */
export function LibraryModal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div className="modal-title">{title}</div>
          <button className="close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

/**
 * Purpose: Render a labeled form field container.
 * Inputs: label field label, children input element, fullWidth optional span.
 * Outputs: Field JSX element.
 * Side Effects: None.
 */
export function LibraryField({ label, children, fullWidth }: { label: string; children: ReactNode; fullWidth?: boolean }) {
  return (
    <div className="field" style={fullWidth ? { gridColumn: '1 / -1' } : undefined}>
      <label>{label}</label>
      {children}
    </div>
  );
}

/**
 * Purpose: Render status badges consistently for books, issues, requests, and fines.
 * Inputs: status status string, tone optional override tone.
 * Outputs: Styled status pill JSX.
 * Side Effects: None.
 */
export function LibraryPill({ status, tone }: { status: string; tone?: 'active' | 'pending' | 'inactive' }) {
  const resolved = tone ?? (['pending', 'lost'].includes(status) ? 'pending' : ['archived', 'rejected', 'cancelled', 'inactive'].includes(status) ? 'inactive' : 'active');
  return <span className={`status-pill ${resolved === 'active' ? '' : resolved}`}>{status.replaceAll('_', ' ')}</span>;
}

/**
 * Purpose: Render Department Librarian overview metrics and recent circulation activity.
 * Inputs: csrf CSRF token, departmentId scoped department, departmentName label, refresh counter, onNavigate view switcher.
 * Outputs: Librarian overview JSX.
 * Side Effects: Fetches /library/manage/overview on mount and refresh.
 */
export function LibrarianOverviewView({
  csrf,
  departmentId,
  departmentName,
  refresh,
  onNavigate,
}: {
  csrf: string;
  departmentId: string;
  departmentName: string;
  refresh: number;
  onNavigate: (tab: 'Manage Books' | 'Circulation & Fines' | 'Department Requests') => void;
}) {
  const [data, setData] = useState<DepartmentOverviewData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    libraryRequest<DepartmentOverviewData>(`/library/manage/overview?departmentId=${departmentId}`, csrf)
      .then((result) => {
        setData(result);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load department overview.'));
  }, [csrf, departmentId, refresh]);

  return (
    <>
      <LibraryHeading
        eyebrow="FACULTY LIBRARIAN CONSOLE"
        title={`${departmentName} Library`}
        subtitle="Manage books, cross-department issues, returns, and ₹5/day overdue fines for your department."
        actions={
          <>
            <button className="btn" onClick={() => onNavigate('Manage Books')}>
              Catalog Books
            </button>
            <button className="btn btn-primary" onClick={() => onNavigate('Circulation & Fines')}>
              Issue / Return Desk
            </button>
          </>
        }
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {!data ? (
        <div className="panel empty-state">Loading department library overview…</div>
      ) : (
        <>
          <StatStrip
            items={[
              {
                label: 'Book titles',
                value: data.metrics.titles,
                note: `${data.metrics.availableCopies} of ${data.metrics.totalCopies} copies available`,
              },
              {
                label: 'Active issues',
                value: data.metrics.activeIssues,
                note: 'Includes cross-department borrowers',
              },
              {
                label: 'Overdue books',
                value: data.metrics.overdueIssues,
                note: 'Fine rate: ₹5 / day past due date',
              },
              {
                label: 'Pending fines & requests',
                value: `₹${data.metrics.accruedPendingFines}`,
                note: `${data.metrics.pendingRequests} pending borrow requests`,
              },
            ]}
          />

          <section className="panel table-panel" style={{ marginTop: 16 }}>
            <div className="panel-heading">
              <div>
                <div className="panel-title">Recent circulation</div>
                <div className="panel-caption">Latest issues and returns in {departmentName}</div>
              </div>
              <button className="btn" onClick={() => onNavigate('Circulation & Fines')}>
                View all →
              </button>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Issue Code</th>
                    <th>Book</th>
                    <th>Borrower</th>
                    <th>Due Date</th>
                    <th>Fine</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentIssues.map((issue) => (
                    <tr key={issue._id}>
                      <td>{issue.issueCode}</td>
                      <td>
                        <div className="primary-text">{issue.bookTitle}</div>
                        <div className="secondary-text">{issue.accessionCode}</div>
                      </td>
                      <td>
                        <div className="primary-text">{issue.borrowerName}</div>
                        <div className="secondary-text">
                          {issue.borrowerLoginId}
                          {issue.isCrossDepartment && issue.borrowerDepartmentName ? ` · ${issue.borrowerDepartmentName}` : ''}
                        </div>
                      </td>
                      <td>{formatShortDate(issue.dueAt)}</td>
                      <td>{issue.fineAmount > 0 ? `₹${issue.fineAmount} (${issue.overdueDays}d)` : '₹0'}</td>
                      <td>
                        <LibraryPill
                          status={issue.isOverdue && issue.status === 'issued' ? 'overdue' : issue.status}
                          tone={issue.isOverdue && issue.status === 'issued' ? 'pending' : undefined}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.recentIssues.length && <div className="empty-state">No books have been issued from this department yet.</div>}
            </div>
          </section>
        </>
      )}
    </>
  );
}

/**
 * Purpose: Manage books (create, edit, archive, soft-delete) within the Faculty Librarian's department.
 * Inputs: csrf CSRF token, departmentId scoped department, departmentName label, query search text, refresh counter, onChanged toast callback.
 * Outputs: Department books management JSX.
 * Side Effects: Calls /library/manage/books endpoints.
 */
export function ManageBooksView({
  csrf,
  departmentId,
  departmentName,
  query,
  refresh,
  onChanged,
}: {
  csrf: string;
  departmentId: string;
  departmentName: string;
  query: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<ManagedBook[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ManagedBook | null>(null);
  const [saving, setSaving] = useState(false);

  const [accessionCode, setAccessionCode] = useState('');
  const [isbn, setIsbn] = useState('');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [category, setCategory] = useState('');
  const [publisher, setPublisher] = useState('');
  const [edition, setEdition] = useState('');
  const [shelfCode, setShelfCode] = useState('');
  const [totalCopies, setTotalCopies] = useState('1');
  const [bookStatus, setBookStatus] = useState<'active' | 'archived'>('active');
  const [bulkModal, setBulkModal] = useState(false);
  const [bulkCsv, setBulkCsv] = useState(
    'accession_code,isbn,title,author,category,publisher,edition,shelf_code,total_copies\nCS-201,9780131103627,The C Programming Language,Kernighan & Ritchie,Programming,Prentice Hall,2nd,RACK-B1,4',
  );
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ departmentId, page: String(page), limit: '20' });
      if (query.trim()) params.set('q', query.trim());
      if (statusFilter) params.set('status', statusFilter);
      const result = await libraryRequest<{ items: ManagedBook[]; total: number; pages: number }>(`/library/manage/books?${params}`, csrf);
      setItems(result.items);
      setTotal(result.total);
      setPages(result.pages);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load department books.');
    } finally {
      setLoading(false);
    }
  }, [csrf, departmentId, page, query, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [departmentId, query, statusFilter]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Open the Add or Edit Book modal populated with existing or blank values.
   * Inputs: book optional ManagedBook for editing.
   * Outputs: None.
   * Side Effects: Updates modal form states.
   */
  function openModal(book?: ManagedBook) {
    setEditing(book ?? null);
    setAccessionCode(book?.accessionCode ?? '');
    setIsbn(book?.isbn ?? '');
    setTitle(book?.title ?? '');
    setAuthor(book?.author ?? '');
    setCategory(book?.category ?? '');
    setPublisher(book?.publisher ?? '');
    setEdition(book?.edition ?? '');
    setShelfCode(book?.shelfCode ?? '');
    setTotalCopies(String(book?.totalCopies ?? 1));
    setBookStatus(book?.status ?? 'active');
    setModalOpen(true);
  }

  /**
   * Purpose: Submit create or update book request to backend API.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST or PATCH /library/manage/books and reloads table.
   */
  async function saveBook(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const copies = Number(totalCopies);
      if (editing) {
        await libraryRequest(`/library/manage/books/${editing._id}`, csrf, {
          method: 'PATCH',
          body: JSON.stringify({
            accessionCode,
            isbn,
            title,
            author,
            category,
            publisher,
            edition,
            shelfCode,
            totalCopies: copies,
            status: bookStatus,
          }),
        });
      } else {
        await libraryRequest('/library/manage/books', csrf, {
          method: 'POST',
          body: JSON.stringify({
            departmentId,
            accessionCode,
            isbn,
            title,
            author,
            category,
            publisher,
            edition,
            shelfCode,
            totalCopies: copies,
          }),
        });
      }
      setModalOpen(false);
      await load();
      onChanged(editing ? 'Book updated.' : 'Book added to department library.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save book.');
    } finally {
      setSaving(false);
    }
  }

  /**
   * Purpose: Soft-delete a book with confirmation and reason.
   * Inputs: book target ManagedBook.
   * Outputs: Promise<void>.
   * Side Effects: Sends DELETE /library/manage/books/:id and reloads table.
   */
  async function removeBook(book: ManagedBook) {
    const reason = window.prompt(`Remove "${book.title}" (${book.accessionCode})? Enter deletion reason:`, 'Removed from department collection');
    if (!reason?.trim()) return;
    try {
      await libraryRequest(`/library/manage/books/${book._id}`, csrf, {
        method: 'DELETE',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      await load();
      onChanged('Book soft-deleted.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete book.');
    }
  }

  /**
   * Purpose: Bulk import books from pasted CSV text into the librarian's department.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/books/bulk and reloads books list.
   */
  async function submitBulkBooks(event: FormEvent) {
    event.preventDefault();
    setBulkBusy(true);
    try {
      const result = await libraryRequest<{ createdCount: number; skippedCount: number; errors: string[] }>(
        '/library/manage/books/bulk',
        csrf,
        { method: 'POST', body: JSON.stringify({ departmentId, csvText: bulkCsv }) },
      );
      setBulkModal(false);
      await load();
      onChanged(`Imported ${result.createdCount} books (${result.skippedCount} skipped).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bulk book import failed.');
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="DEPARTMENT CATALOG CONTROL"
        title={`Books · ${departmentName}`}
        subtitle="Add, update, archive, and manage copy counts for your department library."
        actions={
          <>
            <button className="btn" onClick={() => setBulkModal(true)}>
              Bulk CSV Import
            </button>
            <button className="btn btn-primary" onClick={() => openModal()}>
              ＋ &nbsp;Add book
            </button>
          </>
        }
      />
      {error && <div className="notice-banner warn">{error}</div>}
      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select
              className="input select-input"
              aria-label="Filter books by status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </select>
          </div>
          <div className="toolbar-right">
            <span style={{ fontSize: 10, color: '#8c98a8' }}>{total} titles</span>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Accession / Shelf</th>
                <th>Title & Author</th>
                <th>Category</th>
                <th>Copies (Avail / Total)</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((book) => (
                <tr key={book._id}>
                  <td>
                    <div className="primary-text">{book.accessionCode}</div>
                    <div className="secondary-text">{book.shelfCode ? `Shelf ${book.shelfCode}` : book.isbn || '—'}</div>
                  </td>
                  <td>
                    <div className="primary-text">{book.title}</div>
                    <div className="secondary-text">{book.author}{book.edition ? ` · ${book.edition}` : ''}</div>
                  </td>
                  <td>{book.category}</td>
                  <td>
                    <span className="primary-text">{book.availableCopies}</span> / {book.totalCopies}
                    {book.issuedCopies > 0 && <div className="secondary-text">{book.issuedCopies} issued</div>}
                  </td>
                  <td>
                    <LibraryPill status={book.status} />
                  </td>
                  <td>
                    <button className="btn" onClick={() => openModal(book)}>
                      Edit
                    </button>{' '}
                    <button className="table-action" title="Soft delete book" onClick={() => void removeBook(book)}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <div className="empty-state">Loading department books…</div>}
          {!loading && !items.length && <div className="empty-state">No books found in this department yet.</div>}
        </div>

        <div className="table-footer">
          <span>Showing {items.length} of {total} books</span>
          <div className="pagination">
            <button className="page-btn" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              ‹
            </button>
            <span className="page-btn current">{page}/{pages}</span>
            <button className="page-btn" disabled={page >= pages || loading} onClick={() => setPage((p) => Math.min(pages, p + 1))}>
              ›
            </button>
          </div>
        </div>
      </section>

      {modalOpen && (
        <LibraryModal title={editing ? 'Edit book' : 'Add book'} onClose={() => setModalOpen(false)}>
          <form onSubmit={saveBook}>
            <div className="form-grid">
              <LibraryField label="Accession code">
                <input
                  className="input"
                  value={accessionCode}
                  onChange={(e) => setAccessionCode(e.target.value.toUpperCase())}
                  placeholder="CS-101"
                  required
                  maxLength={40}
                />
              </LibraryField>
              <LibraryField label="ISBN (optional)">
                <input className="input" value={isbn} onChange={(e) => setIsbn(e.target.value)} maxLength={32} />
              </LibraryField>
              <LibraryField label="Book title" fullWidth>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={180} />
              </LibraryField>
              <LibraryField label="Author">
                <input className="input" value={author} onChange={(e) => setAuthor(e.target.value)} required maxLength={140} />
              </LibraryField>
              <LibraryField label="Category">
                <input
                  className="input"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Algorithms / Electronics"
                  required
                  maxLength={80}
                />
              </LibraryField>
              <LibraryField label="Publisher (optional)">
                <input className="input" value={publisher} onChange={(e) => setPublisher(e.target.value)} maxLength={120} />
              </LibraryField>
              <LibraryField label="Edition (optional)">
                <input className="input" value={edition} onChange={(e) => setEdition(e.target.value)} maxLength={40} />
              </LibraryField>
              <LibraryField label="Shelf code (optional)">
                <input className="input" value={shelfCode} onChange={(e) => setShelfCode(e.target.value.toUpperCase())} placeholder="RACK-A2" maxLength={40} />
              </LibraryField>
              <LibraryField label="Total copies">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={5000}
                  value={totalCopies}
                  onChange={(e) => setTotalCopies(e.target.value)}
                  required
                />
              </LibraryField>
              {editing && (
                <LibraryField label="Status">
                  <select className="input" value={bookStatus} onChange={(e) => setBookStatus(e.target.value as 'active' | 'archived')}>
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </LibraryField>
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save book'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}

      {bulkModal && (
        <LibraryModal title={`Bulk CSV Import (${departmentName})`} onClose={() => setBulkModal(false)}>
          <form onSubmit={submitBulkBooks}>
            <LibraryField label="CSV text (accession_code,isbn,title,author,category,publisher,edition,shelf_code,total_copies)" fullWidth>
              <textarea
                className="input"
                style={{ height: 160, padding: 10, fontFamily: 'monospace' }}
                value={bulkCsv}
                onChange={(e) => setBulkCsv(e.target.value)}
                required
              />
            </LibraryField>
            <div className="helper">Up to 200 rows per batch. Existing accession codes in this department are skipped safely.</div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setBulkModal(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={bulkBusy}>
                {bulkBusy ? 'Importing…' : 'Import books'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}
    </>
  );
}

/**
 * Purpose: Manage book issues, returns, renewals, lost marking, and ₹5/day fine settlements for a department.
 * Inputs: csrf CSRF token, departmentId scoped department, departmentName label, query search string, refresh counter, onChanged callback.
 * Outputs: Circulation & Fines management JSX.
 * Side Effects: Calls /library/manage/issues, /library/manage/books, and /library/manage/borrowers/lookup.
 */
export function CirculationDeskView({
  csrf,
  departmentId,
  departmentName,
  query,
  refresh,
  onChanged,
}: {
  csrf: string;
  departmentId: string;
  departmentName: string;
  query: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<IssueRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState('issued');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [fineFilter, setFineFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [availableBooks, setAvailableBooks] = useState<ManagedBook[]>([]);
  const [selectedBookId, setSelectedBookId] = useState('');
  const [borrowerSearch, setBorrowerSearch] = useState('');
  const [borrowerMatches, setBorrowerMatches] = useState<BorrowerCandidate[]>([]);
  const [borrowerIdentifier, setBorrowerIdentifier] = useState('');
  const [loanDays, setLoanDays] = useState('14');
  const [issueNotes, setIssueNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [remindIssue, setRemindIssue] = useState<IssueRecord | null>(null);
  const [remindChannel, setRemindChannel] = useState<AlertChannel>('in_app');
  const [remindMessage, setRemindMessage] = useState('');
  const [sendingReminder, setSendingReminder] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ departmentId, page: String(page), limit: '20' });
      if (query.trim()) params.set('q', query.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (overdueOnly) params.set('overdueOnly', 'true');
      if (fineFilter) params.set('fineStatus', fineFilter);
      const result = await libraryRequest<{ items: IssueRecord[]; total: number; pages: number }>(`/library/manage/issues?${params}`, csrf);
      setItems(result.items);
      setTotal(result.total);
      setPages(result.pages);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load circulation records.');
    } finally {
      setLoading(false);
    }
  }, [csrf, departmentId, page, query, statusFilter, overdueOnly, fineFilter]);

  useEffect(() => {
    setPage(1);
  }, [departmentId, query, statusFilter, overdueOnly, fineFilter]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Open the Direct Issue modal and load available books from the librarian's department.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Fetches active books and opens issue modal.
   */
  async function openIssueModal() {
    setIssueModalOpen(true);
    setBorrowerSearch('');
    setBorrowerMatches([]);
    setBorrowerIdentifier('');
    setLoanDays('14');
    setIssueNotes('');
    try {
      const result = await libraryRequest<{ items: ManagedBook[] }>(
        `/library/manage/books?departmentId=${departmentId}&status=active&limit=100`,
        csrf,
      );
      const available = result.items.filter((book) => book.availableCopies > 0);
      setAvailableBooks(available);
      setSelectedBookId(available[0]?._id ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load available books.');
    }
  }

  /**
   * Purpose: Search active college borrowers across departments for cross-department issuing.
   * Inputs: term query string.
   * Outputs: Promise<void>.
   * Side Effects: Calls /library/manage/borrowers/lookup.
   */
  async function searchBorrowers(term: string) {
    setBorrowerSearch(term);
    if (term.trim().length < 2) {
      setBorrowerMatches([]);
      return;
    }
    try {
      const result = await libraryRequest<{ items: BorrowerCandidate[] }>(
        `/library/manage/borrowers/lookup?q=${encodeURIComponent(term.trim())}`,
        csrf,
      );
      setBorrowerMatches(result.items);
    } catch {
      setBorrowerMatches([]);
    }
  }

  /**
   * Purpose: Submit a direct book issue to backend API.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/issues and reloads table.
   */
  async function submitDirectIssue(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    try {
      const created = await libraryRequest<{ issueCode: string; dueAt: string }>('/library/manage/issues', csrf, {
        method: 'POST',
        body: JSON.stringify({
          departmentId,
          bookId: selectedBookId,
          borrowerIdentifier,
          loanDays: Number(loanDays),
          notes: issueNotes,
        }),
      });
      setIssueModalOpen(false);
      await load();
      onChanged(`Issued ${created.issueCode} (due ${formatShortDate(created.dueAt)}).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to issue book.');
    } finally {
      setSubmitting(false);
    }
  }

  /**
   * Purpose: Return an active issued book and show finalized overdue fine if any.
   * Inputs: issue target IssueRecord.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/issues/:id/return and reloads list.
   */
  async function handleReturn(issue: IssueRecord) {
    const finePreview = issue.fineAmount > 0 ? ` Overdue fine: ₹${issue.fineAmount} (${issue.overdueDays} days @ ₹5/day).` : '';
    if (!window.confirm(`Confirm return of "${issue.bookTitle}" from ${issue.borrowerName}?${finePreview}`)) return;
    try {
      const result = await libraryRequest<{ fineAmount: number; overdueDays: number }>(
        `/library/manage/issues/${issue._id}/return`,
        csrf,
        { method: 'POST', body: '{}' },
      );
      await load();
      onChanged(
        result.fineAmount > 0
          ? `Book returned. Recorded ₹${result.fineAmount} overdue fine (${result.overdueDays} days).`
          : 'Book returned on time (₹0 fine).',
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to return book.');
    }
  }

  /**
   * Purpose: Renew an active non-overdue issue by 7 days.
   * Inputs: issue target IssueRecord.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/issues/:id/renew and reloads list.
   */
  async function handleRenew(issue: IssueRecord) {
    const daysInput = window.prompt('Extend due date by how many days (1-14)?', '7');
    if (daysInput === null) return;
    const extraDays = Number(daysInput.trim());
    if (!Number.isInteger(extraDays) || extraDays < 1 || extraDays > 14) {
      setError('Enter a whole number of days between 1 and 14.');
      return;
    }
    try {
      const result = await libraryRequest<{ dueAt: string }>(
        `/library/manage/issues/${issue._id}/renew`,
        csrf,
        { method: 'POST', body: JSON.stringify({ extraDays }) },
      );
      await load();
      onChanged(`Renewed until ${formatShortDate(result.dueAt)}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to renew book.');
    }
  }

  /**
   * Purpose: Record offline settlement or waiver for a pending overdue fine.
   * Inputs: issue target IssueRecord, fineStatus 'paid_offline' | 'waived'.
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /library/manage/issues/:id/fine and reloads list.
   */
  async function handleFineAction(issue: IssueRecord, fineStatus: 'paid_offline' | 'waived') {
    const note = window.prompt(
      fineStatus === 'paid_offline'
        ? `Record ₹${issue.fineAmount} offline fine receipt number/note:`
        : `Reason for waiving ₹${issue.fineAmount} fine:`,
      fineStatus === 'paid_offline' ? 'Paid at department library desk' : 'Waived by department librarian',
    );
    if (note === null) return;
    try {
      await libraryRequest(`/library/manage/issues/${issue._id}/fine`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ fineStatus, fineNote: note }),
      });
      await load();
      onChanged(fineStatus === 'paid_offline' ? 'Offline fine payment recorded.' : 'Fine waived.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update fine status.');
    }
  }

  /**
   * Purpose: Mark an active issued book as lost.
   * Inputs: issue target IssueRecord.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/issues/:id/lost and reloads list.
   */
  async function handleMarkLost(issue: IssueRecord) {
    if (!window.confirm(`Mark "${issue.bookTitle}" (${issue.issueCode}) as LOST? Total copy count will decrease.`)) return;
    try {
      await libraryRequest(`/library/manage/issues/${issue._id}/lost`, csrf, {
        method: 'POST',
        body: JSON.stringify({ notes: 'Marked lost by department librarian' }),
      });
      await load();
      onChanged('Issue marked as lost.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to mark book lost.');
    }
  }

  /**
   * Purpose: Export overdue issues and pending fines as a downloadable CSV report.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Fetches GET /library/manage/defaulters/export and triggers file download.
   */
  async function exportDefaulters() {
    try {
      const result = await libraryRequest<{ filename: string; csv: string }>(
        `/library/manage/defaulters/export?departmentId=${departmentId}`,
        csrf,
      );
      downloadCsvFile(result.filename, result.csv);
      onChanged('Exported overdue defaulters CSV.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to export defaulters CSV.');
    }
  }

  /**
   * Purpose: Send a borrower reminder alert (In-App live; SMS/WhatsApp logged honestly as provider_not_configured).
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/issues/:id/remind.
   */
  async function submitReminder(event: FormEvent) {
    event.preventDefault();
    if (!remindIssue) return;
    setSendingReminder(true);
    try {
      const result = await libraryRequest<{ note: string }>(`/library/manage/issues/${remindIssue._id}/remind`, csrf, {
        method: 'POST',
        body: JSON.stringify({ channel: remindChannel, message: remindMessage || undefined }),
      });
      setRemindIssue(null);
      setRemindMessage('');
      onChanged(result.note);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send reminder.');
    } finally {
      setSendingReminder(false);
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="ISSUE · RETURN · OVERDUE FINES"
        title={`Circulation · ${departmentName}`}
        subtitle="Issue books across departments, process returns, renew due dates, and track ₹5/day overdue fines."
        actions={
          <>
            <button className="btn" onClick={() => void exportDefaulters()}>
              <SwissIcon name="download" size={14} />
              Defaulters CSV
            </button>
            <button className="btn btn-primary" onClick={() => void openIssueModal()}>
              <SwissIcon name="plus" size={14} />
              Issue book
            </button>
          </>
        }
      />
      {error && <div className="notice-banner warn">{error}</div>}
      <div className="notice-banner">
        Cross-department borrowing is enabled: any active student, faculty, or staff member may borrow books from this department. Overdue fine is <strong>₹5 per day</strong> after due date.
      </div>
      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select className="input select-input" aria-label="Filter by issue status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="issued">Issued</option>
              <option value="returned">Returned</option>
              <option value="lost">Lost</option>
            </select>
            <select className="input select-input" aria-label="Filter by fine status" value={fineFilter} onChange={(e) => setFineFilter(e.target.value)}>
              <option value="">All fines</option>
              <option value="pending">Pending fine</option>
              <option value="paid_offline">Paid offline</option>
              <option value="waived">Waived</option>
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#58677c' }}>
              <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
              Overdue only
            </label>
          </div>
          <div className="toolbar-right">
            <span style={{ fontSize: 10, color: '#8c98a8' }}>{total} records</span>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Code & Book</th>
                <th>Borrower</th>
                <th>Issued / Due</th>
                <th>Fine (₹5/day)</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((issue) => (
                <tr key={issue._id}>
                  <td>
                    <div className="primary-text">{issue.bookTitle}</div>
                    <div className="secondary-text">{issue.issueCode} · {issue.accessionCode}</div>
                  </td>
                  <td>
                    <div className="primary-text">{issue.borrowerName}</div>
                    <div className="secondary-text">
                      {issue.borrowerLoginId}
                      {issue.borrowerStudentId ? ` · ${issue.borrowerStudentId}` : ''}
                      {issue.isCrossDepartment && issue.borrowerDepartmentName ? ` · ${issue.borrowerDepartmentName}` : ''}
                    </div>
                  </td>
                  <td>
                    <div>{formatShortDate(issue.issuedAt)} → <strong>{formatShortDate(issue.dueAt)}</strong></div>
                    <div className="secondary-text">
                      {issue.returnedAt ? `Returned ${formatShortDate(issue.returnedAt)}` : `Renewals: ${issue.renewCount}/3`}
                    </div>
                  </td>
                  <td>
                    <div className="primary-text">₹{issue.fineAmount}</div>
                    <div className="secondary-text">
                      {issue.overdueDays > 0 ? `${issue.overdueDays}d overdue · ${issue.fineStatus.replaceAll('_', ' ')}` : 'On schedule'}
                    </div>
                  </td>
                  <td>
                    <LibraryPill
                      status={issue.isOverdue && issue.status === 'issued' ? 'overdue' : issue.status}
                      tone={issue.isOverdue && issue.status === 'issued' ? 'pending' : undefined}
                    />
                  </td>
                  <td>
                    {issue.status === 'issued' && (
                      <>
                        <button className="btn btn-primary" onClick={() => void handleReturn(issue)}>
                          Return
                        </button>{' '}
                        {!issue.isOverdue && issue.renewCount < 3 && (
                          <button className="btn" onClick={() => void handleRenew(issue)}>
                            Renew
                          </button>
                        )}{' '}
                        <button
                          className="btn"
                          onClick={() => {
                            setRemindIssue(issue);
                            setRemindChannel('in_app');
                            setRemindMessage('');
                          }}
                        >
                          Remind
                        </button>{' '}
                        <button className="table-action" title="Mark lost" onClick={() => void handleMarkLost(issue)}>
                          Lost
                        </button>
                      </>
                    )}
                    {issue.status !== 'issued' && issue.fineStatus === 'pending' && issue.fineAmount > 0 && (
                      <>
                        <button className="btn btn-light" onClick={() => void handleFineAction(issue, 'paid_offline')}>
                          Paid offline
                        </button>{' '}
                        <button className="btn" onClick={() => void handleFineAction(issue, 'waived')}>
                          Waive
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <div className="empty-state">Loading circulation records…</div>}
          {!loading && !items.length && <div className="empty-state">No issue records match these filters.</div>}
        </div>

        <div className="table-footer">
          <span>Showing {items.length} of {total} records</span>
          <div className="pagination">
            <button className="page-btn" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              ‹
            </button>
            <span className="page-btn current">{page}/{pages}</span>
            <button className="page-btn" disabled={page >= pages || loading} onClick={() => setPage((p) => Math.min(pages, p + 1))}>
              ›
            </button>
          </div>
        </div>
      </section>

      {issueModalOpen && (
        <LibraryModal title="Issue book to borrower" onClose={() => setIssueModalOpen(false)}>
          <form onSubmit={submitDirectIssue}>
            <div className="form-grid">
              <LibraryField label="Available book" fullWidth>
                <select className="input" value={selectedBookId} onChange={(e) => setSelectedBookId(e.target.value)} required>
                  {availableBooks.map((book) => (
                    <option key={book._id} value={book._id}>
                      {book.accessionCode} — {book.title} ({book.availableCopies} avail)
                    </option>
                  ))}
                </select>
              </LibraryField>
              <LibraryField label="Find borrower (Login ID, Student ID, or Name)" fullWidth>
                <input
                  className="input"
                  value={borrowerSearch}
                  onChange={(e) => void searchBorrowers(e.target.value)}
                  placeholder="Type STU- / FAC- / name…"
                />
                {borrowerMatches.length > 0 && (
                  <div style={{ border: '1px solid #e5eaf0', borderRadius: 8, marginTop: 6, maxHeight: 140, overflow: 'auto' }}>
                    {borrowerMatches.map((candidate) => (
                      <button
                        type="button"
                        key={candidate._id}
                        className="nav-item"
                        style={{ width: '100%', color: '#263750', padding: '7px 10px', fontSize: 11 }}
                        onClick={() => {
                          setBorrowerIdentifier(candidate.loginId);
                          setBorrowerSearch(`${candidate.displayName} (${candidate.loginId})`);
                          setBorrowerMatches([]);
                        }}
                      >
                        {candidate.displayName} · {candidate.loginId}
                        {candidate.studentId ? ` · ${candidate.studentId}` : ''}
                        {candidate.departmentName ? ` · ${candidate.departmentName}` : ''}
                      </button>
                    ))}
                  </div>
                )}
              </LibraryField>
              <LibraryField label="Borrower Login ID / Student ID">
                <input
                  className="input"
                  value={borrowerIdentifier}
                  onChange={(e) => setBorrowerIdentifier(e.target.value)}
                  placeholder="STU-XXXXXXXX"
                  required
                />
              </LibraryField>
              <LibraryField label="Loan duration (days)">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={30}
                  value={loanDays}
                  onChange={(e) => setLoanDays(e.target.value)}
                  required
                />
              </LibraryField>
              <LibraryField label="Remarks (optional)" fullWidth>
                <input className="input" value={issueNotes} onChange={(e) => setIssueNotes(e.target.value)} maxLength={300} />
              </LibraryField>
            </div>
            <div className="helper">
              Due date will be set {loanDays || '14'} days from today. Overdue fine applies automatically at ₹5 per day after the due date.
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setIssueModalOpen(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={submitting || !availableBooks.length}>
                {submitting ? 'Issuing…' : 'Issue book'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}

      {remindIssue && (
        <LibraryModal title={`Send Reminder · ${remindIssue.issueCode}`} onClose={() => setRemindIssue(null)}>
          <form onSubmit={submitReminder}>
            <div className="notice-banner warn">
              Per project rules, external <strong>SMS & WhatsApp</strong> providers are not configured yet. Selecting SMS/WhatsApp logs a provider-pending record and delivers an In-App alert instead.
            </div>
            <div className="form-grid">
              <LibraryField label="Alert channel" fullWidth>
                <select className="input" value={remindChannel} onChange={(e) => setRemindChannel(e.target.value as AlertChannel)}>
                  <option value="in_app">In-App Alert (Active)</option>
                  <option value="whatsapp">WhatsApp (Provider not configured)</option>
                  <option value="sms">SMS (Provider not configured)</option>
                </select>
              </LibraryField>
              <LibraryField label="Custom message (optional)" fullWidth>
                <input
                  className="input"
                  value={remindMessage}
                  onChange={(e) => setRemindMessage(e.target.value)}
                  placeholder="Leave blank for automatic due-date / ₹5/day fine message"
                  maxLength={400}
                />
              </LibraryField>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setRemindIssue(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={sendingReminder}>
                {sendingReminder ? 'Sending…' : 'Send reminder'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}
    </>
  );
}

/**
 * Purpose: Manage incoming cross-department borrow requests for the Faculty Librarian's department.
 * Inputs: csrf CSRF token, departmentId scoped department, departmentName label, refresh counter, onChanged callback.
 * Outputs: Borrow requests queue JSX.
 * Side Effects: Calls /library/manage/requests endpoints.
 */
export function DepartmentRequestsView({
  csrf,
  departmentId,
  departmentName,
  refresh,
  onChanged,
}: {
  csrf: string;
  departmentId: string;
  departmentName: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<DepartmentRequestRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ departmentId, limit: '50' });
      if (statusFilter) params.set('status', statusFilter);
      const result = await libraryRequest<{ items: DepartmentRequestRecord[] }>(`/library/manage/requests?${params}`, csrf);
      setItems(result.items);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load borrow requests.');
    } finally {
      setLoading(false);
    }
  }, [csrf, departmentId, statusFilter]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Fulfill a pending borrow request by atomically issuing the book.
   * Inputs: reqRecord target DepartmentRequestRecord.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/requests/:id/fulfill and reloads list.
   */
  async function fulfill(reqRecord: DepartmentRequestRecord) {
    const days = window.prompt(
      `Approve & issue "${reqRecord.bookTitle}" to ${reqRecord.borrowerName}? Loan days (1-30):`,
      String(reqRecord.requestedDays),
    );
    if (days === null) return;
    const loanDays = Number(days.trim());
    if (!Number.isInteger(loanDays) || loanDays < 1 || loanDays > 30) {
      setError('Enter a whole number of loan days between 1 and 30.');
      return;
    }
    try {
      await libraryRequest(`/library/manage/requests/${reqRecord._id}/fulfill`, csrf, {
        method: 'POST',
        body: JSON.stringify({ loanDays }),
      });
      await load();
      onChanged('Borrow request approved and book issued.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to fulfill request.');
    }
  }

  /**
   * Purpose: Reject a pending borrow request with remarks.
   * Inputs: reqRecord target DepartmentRequestRecord.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/requests/:id/reject and reloads list.
   */
  async function reject(reqRecord: DepartmentRequestRecord) {
    const remarks = window.prompt(`Reason for rejecting ${reqRecord.requestCode}:`, 'Copy reserved for department practicals');
    if (!remarks?.trim()) return;
    try {
      await libraryRequest(`/library/manage/requests/${reqRecord._id}/reject`, csrf, {
        method: 'POST',
        body: JSON.stringify({ remarks: remarks.trim() }),
      });
      await load();
      onChanged('Borrow request rejected.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reject request.');
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="BORROW QUEUE"
        title={`Requests · ${departmentName}`}
        subtitle="Approve and issue cross-department borrow requests from students, faculty, and staff."
      />
      {error && <div className="notice-banner warn">{error}</div>}
      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select className="input select-input" aria-label="Filter requests by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="fulfilled">Fulfilled</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div className="toolbar-right">
            <span style={{ fontSize: 10, color: '#8c98a8' }}>{items.length} requests</span>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Request</th>
                <th>Book</th>
                <th>Borrower</th>
                <th>Requested Days</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item._id}>
                  <td>
                    <div className="primary-text">{item.requestCode}</div>
                    <div className="secondary-text">
                      {item.requestType === 'waitlist' ? 'WAITLIST' : 'BORROW'} · {formatShortDate(item.createdAt)}
                    </div>
                  </td>
                  <td>
                    <div className="primary-text">{item.bookTitle}</div>
                    <div className="secondary-text">{item.accessionCode} · {item.availableCopies} avail</div>
                  </td>
                  <td>
                    <div className="primary-text">{item.borrowerName}</div>
                    <div className="secondary-text">
                      {item.borrowerLoginId}
                      {item.borrowerStudentId ? ` · ${item.borrowerStudentId}` : ''}
                    </div>
                  </td>
                  <td>{item.requestedDays} days</td>
                  <td>
                    <LibraryPill status={item.status} />
                  </td>
                  <td>
                    {item.status === 'pending' ? (
                      <>
                        <button className="btn btn-primary" disabled={item.availableCopies < 1} onClick={() => void fulfill(item)}>
                          Approve & Issue
                        </button>{' '}
                        <button className="btn" onClick={() => void reject(item)}>
                          Reject
                        </button>
                      </>
                    ) : (
                      <span className="secondary-text">{item.remarks || formatShortDate(item.handledAt)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <div className="empty-state">Loading requests…</div>}
          {!loading && !items.length && <div className="empty-state">No borrow requests found.</div>}
        </div>
      </section>
    </>
  );
}

/**
 * Purpose: Display all department librarians and let Dean (own department) or Admin/Principal appoint or remove them.
 * Inputs: csrf CSRF token, context LibraryContextData, onReloadContext callback to refresh context, onChanged toast callback.
 * Outputs: Department Librarians directory and appointment JSX.
 * Side Effects: Calls GET /library/departments/:id/faculty and PUT/DELETE /library/departments/:id/librarian.
 */
export function DepartmentLibrariansView({
  csrf,
  context,
  onReloadContext,
  onChanged,
}: {
  csrf: string;
  context: LibraryContextData;
  onReloadContext: () => Promise<void>;
  onChanged: (message: string) => void;
}) {
  const [selectedDept, setSelectedDept] = useState<LibrarianAssignment | null>(null);
  const [candidates, setCandidates] = useState<FacultyCandidate[]>([]);
  const [chosenLoginId, setChosenLoginId] = useState('');
  const [loadingFaculty, setLoadingFaculty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  /**
   * Purpose: Open appointment modal and fetch active FACULTY members for the chosen department.
   * Inputs: entry target LibrarianAssignment.
   * Outputs: Promise<void>.
   * Side Effects: Fetches department faculty list.
   */
  async function openAssignModal(entry: LibrarianAssignment) {
    setSelectedDept(entry);
    setLoadingFaculty(true);
    setError('');
    try {
      const result = await libraryRequest<{ items: FacultyCandidate[] }>(
        `/library/departments/${entry.departmentId}/faculty`,
        csrf,
      );
      setCandidates(result.items);
      setChosenLoginId(entry.librarian?.loginId ?? result.items[0]?.loginId ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load department faculty.');
      setCandidates([]);
    } finally {
      setLoadingFaculty(false);
    }
  }

  /**
   * Purpose: Save the selected Faculty member as the department's Librarian.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls PUT /library/departments/:id/librarian and reloads context.
   */
  async function saveAssignment(event: FormEvent) {
    event.preventDefault();
    if (!selectedDept || !chosenLoginId) return;
    setSaving(true);
    try {
      await libraryRequest(`/library/departments/${selectedDept.departmentId}/librarian`, csrf, {
        method: 'PUT',
        body: JSON.stringify({ loginId: chosenLoginId }),
      });
      setSelectedDept(null);
      await onReloadContext();
      onChanged(`Appointed ${chosenLoginId} as ${selectedDept.departmentName} librarian.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to appoint librarian.');
    } finally {
      setSaving(false);
    }
  }

  /**
   * Purpose: Remove the current Librarian assignment for a department.
   * Inputs: entry target LibrarianAssignment.
   * Outputs: Promise<void>.
   * Side Effects: Calls DELETE /library/departments/:id/librarian and reloads context.
   */
  async function removeAssignment(entry: LibrarianAssignment) {
    if (!window.confirm(`Remove ${entry.librarian?.displayName} as ${entry.departmentName} Librarian?`)) return;
    try {
      await libraryRequest(`/library/departments/${entry.departmentId}/librarian`, csrf, {
        method: 'DELETE',
        body: JSON.stringify({ reason: 'Removed via Department Librarians panel' }),
      });
      await onReloadContext();
      onChanged(`Removed librarian assignment for ${entry.departmentName}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to remove librarian.');
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="DEPARTMENT LIBRARIANS"
        title="Department Librarian Directory"
        subtitle="Each department has its own Faculty Librarian appointed by the Dean, Principal, or IT Cell Admin."
      />
      {error && <div className="notice-banner warn">{error}</div>}
      <section className="panel table-panel">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Department</th>
                <th>Code</th>
                <th>Appointed Faculty Librarian</th>
                <th>Login ID</th>
                <th>Assigned On</th>
                {context.capabilities.canAppointLibrarian && <th>Access Control</th>}
              </tr>
            </thead>
            <tbody>
              {context.librarians.map((entry) => {
                const canAppoint = context.capabilities.appointableDepartmentIds.includes(entry.departmentId);
                return (
                  <tr key={entry.departmentId}>
                    <td className="primary-text">{entry.departmentName}</td>
                    <td>{entry.departmentCode}</td>
                    <td>{entry.librarian ? entry.librarian.displayName : 'Not appointed'}</td>
                    <td>{entry.librarian ? entry.librarian.loginId : '—'}</td>
                    <td>{formatShortDate(entry.librarian?.assignedAt ?? null)}</td>
                    {context.capabilities.canAppointLibrarian && (
                      <td>
                        {canAppoint ? (
                          <>
                            <button className="btn" onClick={() => void openAssignModal(entry)}>
                              {entry.librarian ? 'Change' : 'Appoint'}
                            </button>{' '}
                            {entry.librarian && (
                              <button className="table-action" title="Remove assignment" onClick={() => void removeAssignment(entry)}>
                                ✕
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="secondary-text">Outside Dean scope</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!context.librarians.length && <div className="empty-state">No active departments found.</div>}
        </div>
      </section>

      {selectedDept && (
        <LibraryModal title={`Appoint Librarian · ${selectedDept.departmentName}`} onClose={() => setSelectedDept(null)}>
          <form onSubmit={saveAssignment}>
            {loadingFaculty ? (
              <div className="empty-state">Loading active faculty in {selectedDept.departmentName}…</div>
            ) : !candidates.length ? (
              <div className="notice-banner warn">
                No active FACULTY accounts are assigned to {selectedDept.departmentName}. Create or assign a FACULTY account in the Admin Portal first.
              </div>
            ) : (
              <LibraryField label="Select department faculty member" fullWidth>
                <select className="input" value={chosenLoginId} onChange={(e) => setChosenLoginId(e.target.value)} required>
                  {candidates.map((member) => (
                    <option key={member._id} value={member.loginId}>
                      {member.displayName} ({member.loginId})
                    </option>
                  ))}
                </select>
              </LibraryField>
            )}
            <div className="helper">
              Only the appointed Faculty Librarian can add books, issue copies, accept returns, and manage ₹5/day overdue fines for {selectedDept.departmentName}.
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setSelectedDept(null)}>
                Cancel
              </button>
              {candidates.length > 0 && (
                <button className="btn btn-primary" disabled={saving || !chosenLoginId}>
                  {saving ? 'Appointing…' : 'Confirm appointment'}
                </button>
              )}
            </div>
          </form>
        </LibraryModal>
      )}
    </>
  );
}
