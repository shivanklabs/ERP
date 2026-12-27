import { useCallback, useEffect, useState } from 'react';
import {
  EmptyState,
  FilterToolbar,
  InlineNotice,
  PageHeader,
  PaginationBar,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import { defaultWebsiteContent, type WebsiteSectionKey } from '../../shared/websiteContent';

const sections = Object.keys(defaultWebsiteContent) as WebsiteSectionKey[];

type InquiryStatus = 'new' | 'contacted' | 'resolved';

type InquiryItem = {
  id: string;
  name: string;
  phone: string;
  programme: string;
  status: InquiryStatus;
  createdAt: string;
};

type MediaItem = {
  id: string;
  url: string;
  mimeType: string;
  size: number;
  originalName: string;
  uploadedAt: string;
};

/**
 * Purpose: Execute an authenticated JSON request against Admin API endpoints with CSRF header on mutations.
 * Inputs: Endpoint path relative to /api, CSRF token, and optional Fetch RequestInit.
 * Outputs: Unwrapped JSON data payload typed as T.
 * Side Effects: Performs HTTP I/O with credentials included.
 */
async function websiteApi<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) {
    headers.set('X-CSRF-Token', csrf);
  }
  const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body.data as T;
}

/**
 * Purpose: Render the IT Cell public website CMS editor for section JSON publishing, GridFS media management, and admission inquiry triage.
 * Inputs: Active CSRF token string and refresh callback from AdminPortal.
 * Outputs: Swiss Academic Design System workspace view.
 * Side Effects: Fetches and mutates /api/admin/website/content, /media, and /inquiries endpoints.
 */
export default function WebsiteContentEditor({ csrf, refresh }: { csrf: string; refresh: () => void }) {
  const [section, setSection] = useState<WebsiteSectionKey>('identity');
  const [contentMap, setContentMap] = useState<Record<string, unknown> | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [value, setValue] = useState('');
  const [inquiries, setInquiries] = useState<InquiryItem[]>([]);
  const [inquiryFilter, setInquiryFilter] = useState<'all' | InquiryStatus>('all');
  const [inquiryPage, setInquiryPage] = useState(1);
  const [inquiryPages, setInquiryPages] = useState(1);
  const [inquiryTotal, setInquiryTotal] = useState(0);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * Purpose: Load published website content JSON and revision number from the Admin CMS API.
   * Inputs: None (reads active section and csrf).
   * Outputs: Updates contentMap, revision, and editor JSON text.
   * Side Effects: Fetches GET /api/admin/website/content.
   */
  const loadContent = useCallback(async () => {
    setBusy(true);
    try {
      const data = await websiteApi<{ content: Record<string, unknown>; revision: number }>('/admin/website/content', csrf);
      setContentMap(data.content);
      setRevision(data.revision);
      setValue(JSON.stringify(data.content[section] ?? {}, null, 2));
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load website content.' });
    } finally {
      setBusy(false);
    }
  }, [csrf, section]);

  /**
   * Purpose: Load paginated admission inquiries filtered by status from the Admin CMS API.
   * Inputs: Target status filter and page number.
   * Outputs: Updates inquiries list and pagination state.
   * Side Effects: Fetches GET /api/admin/website/inquiries.
   */
  const loadInquiries = useCallback(
    async (statusFilter: 'all' | InquiryStatus = inquiryFilter, pageNum = inquiryPage) => {
      try {
        const params = new URLSearchParams({ status: statusFilter, page: String(pageNum), limit: '25' });
        const data = await websiteApi<{ items: InquiryItem[]; total: number; page: number; pages: number }>(
          `/admin/website/inquiries?${params.toString()}`,
          csrf,
        );
        setInquiries(data.items);
        setInquiryTotal(data.total);
        setInquiryPage(data.page);
        setInquiryPages(data.pages);
      } catch (error) {
        setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load admission inquiries.' });
      }
    },
    [csrf, inquiryFilter, inquiryPage],
  );

  /**
   * Purpose: Load active uploaded GridFS website images for reuse or archiving.
   * Inputs: None.
   * Outputs: Updates media array.
   * Side Effects: Fetches GET /api/admin/website/media.
   */
  const loadMedia = useCallback(async () => {
    try {
      const data = await websiteApi<{ items: MediaItem[] }>('/admin/website/media', csrf);
      setMedia(data.items);
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load website media.' });
    }
  }, [csrf]);

  useEffect(() => {
    void loadContent();
    void loadMedia();
  }, [loadContent, loadMedia]);

  useEffect(() => {
    void loadInquiries(inquiryFilter, inquiryPage);
  }, [loadInquiries, inquiryFilter, inquiryPage]);

  useEffect(() => {
    if (contentMap && section in contentMap) {
      setValue(JSON.stringify(contentMap[section], null, 2));
    }
  }, [section, contentMap]);

  /**
   * Purpose: Parse and publish the active section JSON to MongoDB via PUT /api/admin/website/content/:section.
   * Inputs: None.
   * Outputs: Updates revision and displays confirmation or validation error.
   * Side Effects: Mutates WebsiteContent in MongoDB and triggers parent refresh callback.
   */
  async function saveSection() {
    setBusy(true);
    setNotice(null);
    try {
      const parsed: unknown = JSON.parse(value);
      const data = await websiteApi<{ revision: number }>(`/admin/website/content/${section}`, csrf, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: parsed }),
      });
      setRevision(data.revision);
      setContentMap((prev) => (prev ? { ...prev, [section]: parsed } : prev));
      setNotice({ tone: 'info', text: `Saved and published "${section}" (revision ${data.revision}).` });
      refresh();
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Invalid JSON or section content.' });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Purpose: Upload a new JPEG, PNG, or WebP image (up to 5 MB) to GridFS and refresh the media list.
   * Inputs: Selected File from file input.
   * Outputs: Shows uploaded URL in inline notice on success.
   * Side Effects: Posts raw binary image to /api/admin/website/media and refreshes media gallery.
   */
  async function handleUpload(file?: File) {
    if (!file) return;
    setBusy(true);
    setNotice(null);
    try {
      const data = await websiteApi<{ url: string }>('/admin/website/media', csrf, {
        method: 'POST',
        headers: { 'Content-Type': file.type, 'X-File-Name': file.name },
        body: file,
      });
      await loadMedia();
      setNotice({ tone: 'info', text: `Image uploaded. Reference URL: ${data.url}` });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Image upload failed.' });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Purpose: Archive an unused GridFS image by ID.
   * Inputs: Media file ObjectId string.
   * Outputs: Refreshes media gallery or shows conflict error if image is still referenced.
   * Side Effects: Sends DELETE /api/admin/website/media/:id.
   */
  async function handleArchiveMedia(id: string) {
    setNotice(null);
    try {
      await websiteApi(`/admin/website/media/${id}`, csrf, { method: 'DELETE' });
      await loadMedia();
      setNotice({ tone: 'info', text: 'Archived unused website image.' });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not archive image.' });
    }
  }

  /**
   * Purpose: Update the workflow status of an admission inquiry.
   * Inputs: Inquiry ID and new status ('new' | 'contacted' | 'resolved').
   * Outputs: Reloads inquiry table on success.
   * Side Effects: Sends PATCH /api/admin/website/inquiries/:id/status.
   */
  async function handleUpdateInquiry(id: string, status: InquiryStatus) {
    setNotice(null);
    try {
      await websiteApi(`/admin/website/inquiries/${id}/status`, csrf, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      await loadInquiries(inquiryFilter, inquiryPage);
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not update inquiry status.' });
    }
  }

  /**
   * Purpose: Soft-delete (archive) a handled admission inquiry.
   * Inputs: Inquiry ID string.
   * Outputs: Reloads inquiry table on success.
   * Side Effects: Sends DELETE /api/admin/website/inquiries/:id.
   */
  async function handleArchiveInquiry(id: string) {
    setNotice(null);
    try {
      await websiteApi(`/admin/website/inquiries/${id}`, csrf, { method: 'DELETE' });
      await loadInquiries(inquiryFilter, inquiryPage);
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not archive inquiry.' });
    }
  }

  /**
   * Purpose: Copy an uploaded media URL to the clipboard for pasting into section JSON.
   * Inputs: Media relative URL string.
   * Outputs: Displays inline notice confirming copy.
   * Side Effects: Calls navigator.clipboard.writeText when available.
   */
  async function copyMediaUrl(url: string) {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
      }
      setNotice({ tone: 'info', text: `Copied image URL: ${url}` });
    } catch {
      setNotice({ tone: 'info', text: `Image URL: ${url}` });
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="IT CELL • PUBLIC WEBSITE CMS"
        title="Website content"
        subtitle={
          revision !== null
            ? `Edit website sections, upload images, and triage admission inquiries · Live revision #${revision}`
            : 'Edit website sections, upload images, and triage admission inquiries.'
        }
      />

      {notice && <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice>}

      <SectionBlock
        title="Section content editor"
        caption="Every website section is Zod-validated before publishing to the live DPG Degree College site."
        action={
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void loadContent()}>
            Reload from DB
          </button>
        }
      >
        <div className="toolbar" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end', marginBottom: 12 }}>
          <label className="field" style={{ minWidth: 220 }}>
            <span>Section</span>
            <select
              className="input"
              value={section}
              onChange={(e) => setSection(e.target.value as WebsiteSectionKey)}
            >
              {sections.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveSection()}>
            {busy ? 'Publishing…' : 'Save & publish section'}
          </button>
        </div>

        <textarea
          className="input"
          aria-label="Website content JSON"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          style={{ width: '100%', minHeight: 420, fontFamily: 'monospace', fontSize: 12.5 }}
        />
      </SectionBlock>

      <SectionBlock
        title="Website media library"
        caption="JPEG, PNG, or WebP up to 5 MB stored in GridFS. Unused images can be archived."
        action={
          <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
            <span>Upload image</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        }
        flushBody={media.length > 0}
      >
        {media.length === 0 ? (
          <EmptyState
            message="No uploaded CMS images yet"
            detail="Existing campus images under /images/campus/* remain available, or upload a new image above."
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Preview</th>
                  <th>Filename</th>
                  <th>URL</th>
                  <th>Size</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {media.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <img
                        src={item.url}
                        alt={item.originalName || 'Uploaded website media'}
                        style={{ width: 56, height: 38, objectFit: 'cover', border: '1px solid var(--border-grid)' }}
                      />
                    </td>
                    <td className="primary-text">{item.originalName || item.id}</td>
                    <td>
                      <code>{item.url}</code>
                    </td>
                    <td className="tabular-nums">{Math.max(1, Math.round(item.size / 1024))} KB</td>
                    <td>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button" className="btn btn-sm" onClick={() => void copyMediaUrl(item.url)}>
                          Copy URL
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => void handleArchiveMedia(item.id)}>
                          Archive
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>

      <SectionBlock
        title="Admission inquiries"
        caption="Submitted from the public college website. Visible to IT Cell administrators only."
        action={
          <button type="button" className="btn btn-sm" onClick={() => void loadInquiries(inquiryFilter, inquiryPage)}>
            Refresh
          </button>
        }
        flushBody={inquiries.length > 0}
      >
        <div style={{ padding: inquiries.length > 0 ? '12px 16px 0' : '0 0 12px' }}>
          <FilterToolbar
            left={
              <label className="field" style={{ minWidth: 180 }}>
                <span>Status filter</span>
                <select
                  className="input"
                  value={inquiryFilter}
                  onChange={(e) => {
                    setInquiryPage(1);
                    setInquiryFilter(e.target.value as 'all' | InquiryStatus);
                  }}
                >
                  <option value="all">All inquiries</option>
                  <option value="new">New</option>
                  <option value="contacted">Contacted</option>
                  <option value="resolved">Resolved</option>
                </select>
              </label>
            }
          />
        </div>

        {inquiries.length === 0 ? (
          <EmptyState
            message="No admission inquiries"
            detail="Public inquiries submitted through the college website modal appear here for follow-up."
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Applicant</th>
                    <th>Phone</th>
                    <th>Programme</th>
                    <th>Received</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {inquiries.map((item) => (
                    <tr key={item.id}>
                      <td className="primary-text">{item.name}</td>
                      <td className="tabular-nums">{item.phone}</td>
                      <td>{item.programme}</td>
                      <td className="tabular-nums">{new Date(item.createdAt).toLocaleDateString()}</td>
                      <td>
                        <StatusBadge
                          status={item.status}
                          tone={item.status === 'resolved' ? 'success' : item.status === 'contacted' ? 'warning' : 'neutral'}
                        />
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <select
                            className="input"
                            aria-label={`Update status for ${item.name}`}
                            value={item.status}
                            onChange={(e) => void handleUpdateInquiry(item.id, e.target.value as InquiryStatus)}
                          >
                            <option value="new">New</option>
                            <option value="contacted">Contacted</option>
                            <option value="resolved">Resolved</option>
                          </select>
                          <button type="button" className="btn btn-sm" onClick={() => void handleArchiveInquiry(item.id)}>
                            Archive
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '12px 16px' }}>
              <PaginationBar
                summary={`${inquiryTotal} total inquiries`}
                page={inquiryPage}
                pages={inquiryPages}
                loading={busy}
                onPageChange={(nextPage) => setInquiryPage(nextPage)}
              />
            </div>
          </>
        )}
      </SectionBlock>
    </div>
  );
}
