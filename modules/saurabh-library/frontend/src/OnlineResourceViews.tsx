import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { formatShortDate, LibraryField, LibraryHeading, LibraryModal, LibraryPill } from './LibrarianDeskViews';
import {
  libraryRequest,
  type CourseMappingItem,
  type LibraryContextData,
  type OnlineResourceItem,
  type ResourceScope,
  type ResourceType,
  type StudentTargetingProfile,
} from './libraryApi';

const RESOURCE_TYPE_LABELS: Record<ResourceType, string> = {
  ebook: 'E-Book',
  pdf_notes: 'PDF Notes',
  reference_link: 'Reference Link',
  question_bank: 'Question Bank',
  lab_manual: 'Lab Manual',
};

/**
 * Purpose: Verify a URL uses http:// or https:// before rendering an external anchor link.
 * Inputs: rawUrl URL string.
 * Outputs: Safe URL string or '#'.
 * Side Effects: None.
 */
function safeExternalUrl(rawUrl: string): string {
  return /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : '#';
}

/**
 * Purpose: Parse comma-separated uppercase class or course tokens without duplicates.
 * Inputs: input comma-separated text.
 * Outputs: Deduplicated uppercase string array.
 * Side Effects: None.
 */
function parseTokenList(input: string): string[] {
  return [
    ...new Set(
      input
        .split(',')
        .map((part) => part.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
}

/**
 * Purpose: Render targeted online book and study resources for students and college members.
 * Inputs: csrf CSRF token, context LibraryContextData, query search text, refresh counter.
 * Outputs: Online resources browser JSX.
 * Side Effects: Fetches GET /library/resources and GET /library/mappings/courses.
 */
export function OnlineResourcesBrowseView({
  csrf,
  context,
  query,
  refresh,
}: {
  csrf: string;
  context: LibraryContextData;
  query: string;
  refresh: number;
}) {
  const [items, setItems] = useState<OnlineResourceItem[]>([]);
  const [profile, setProfile] = useState<StudentTargetingProfile | null>(null);
  const [mappings, setMappings] = useState<CourseMappingItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);

  const [departmentId, setDepartmentId] = useState('');
  const [classId, setClassId] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [resourceType, setResourceType] = useState('');
  const [targetedOnly, setTargetedOnly] = useState(false);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (query.trim()) params.set('q', query.trim());
      if (departmentId) params.set('departmentId', departmentId);
      if (classId) params.set('classId', classId);
      if (courseCode) params.set('courseCode', courseCode);
      if (resourceType) params.set('resourceType', resourceType);
      if (targetedOnly) params.set('targetedOnly', 'true');
      if (bookmarkedOnly) params.set('bookmarkedOnly', 'true');

      const [resResult, mapResult] = await Promise.all([
        libraryRequest<{ items: OnlineResourceItem[]; profile: StudentTargetingProfile; total: number; pages: number }>(
          `/library/resources?${params}`,
          csrf,
        ),
        libraryRequest<{ items: CourseMappingItem[] }>('/library/mappings/courses', csrf),
      ]);
      setItems(resResult.items);
      setProfile(resResult.profile);
      setTotal(resResult.total);
      setPages(resResult.pages);
      setMappings(mapResult.items);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load online resources.');
    } finally {
      setLoading(false);
    }
  }, [csrf, page, query, departmentId, classId, courseCode, resourceType, targetedOnly, bookmarkedOnly]);

  useEffect(() => {
    setPage(1);
  }, [query, departmentId, classId, courseCode, resourceType, targetedOnly, bookmarkedOnly]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Toggle bookmark state for an online resource and update the local list.
   * Inputs: item target OnlineResourceItem.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/resources/:id/bookmark.
   */
  async function toggleBookmark(item: OnlineResourceItem) {
    try {
      const result = await libraryRequest<{ bookmarked: boolean }>(`/library/resources/${item._id}/bookmark`, csrf, {
        method: 'POST',
        body: '{}',
      });
      setItems((curr) =>
        curr.map((entry) =>
          entry._id === item._id
            ? {
                ...entry,
                bookmarked: result.bookmarked,
                bookmarkCount: Math.max(0, (entry.bookmarkCount ?? 0) + (result.bookmarked ? 1 : -1)),
              }
            : entry,
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update bookmark.');
    }
  }

  /**
   * Purpose: Record a resource open event for library usage analytics.
   * Inputs: resourceId target OnlineResource ID.
   * Outputs: None.
   * Side Effects: Fires POST /library/resources/:id/open.
   */
  function recordOpen(resourceId: string) {
    void libraryRequest(`/library/resources/${resourceId}/open`, csrf, { method: 'POST', body: '{}' }).catch(() => undefined);
  }

  const classOptions = useMemo(() => [...new Set(mappings.map((item) => item.classId))].sort(), [mappings]);
  const courseOptions = useMemo(() => [...new Set(mappings.map((item) => item.courseCode))].sort(), [mappings]);

  return (
    <>
      <LibraryHeading
        eyebrow="DIGITAL LIBRARY · TARGETED MATERIAL"
        title="Online Book & Study Resources"
        subtitle="Department, class, and course-mapped e-books, notes, lab manuals, and question banks."
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {profile?.isStudentOnly && (
        <div className="notice-banner">
          <strong>Personalized Student Feed:</strong>{' '}
          {profile.classIds.length ? `Class ${profile.classIds.join(', ')}` : 'No class assigned'}
          {profile.courseCodes.length ? ` · Mapped Courses: ${profile.courseCodes.join(', ')}` : ' · No courses mapped to your class yet'}
          . Targeted material outside your department/class/courses is automatically filtered out on the server.
        </div>
      )}

      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left" style={{ flexWrap: 'wrap' }}>
            <select
              className="input select-input"
              aria-label="Filter resources by department"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">All departments</option>
              {context.departments.map((dept) => (
                <option key={dept._id} value={dept._id}>
                  {dept.name} ({dept.code})
                </option>
              ))}
            </select>
            <select className="input select-input" aria-label="Filter by class" value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">All classes</option>
              {classOptions.map((item) => (
                <option key={item} value={item}>
                  Class {item}
                </option>
              ))}
            </select>
            <select className="input select-input" aria-label="Filter by course" value={courseCode} onChange={(e) => setCourseCode(e.target.value)}>
              <option value="">All courses</option>
              {courseOptions.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
            <select
              className="input select-input"
              aria-label="Filter by resource type"
              value={resourceType}
              onChange={(e) => setResourceType(e.target.value)}
            >
              <option value="">All types</option>
              {(Object.keys(RESOURCE_TYPE_LABELS) as ResourceType[]).map((type) => (
                <option key={type} value={type}>
                  {RESOURCE_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#58677c' }}>
              <input type="checkbox" checked={targetedOnly} onChange={(e) => setTargetedOnly(e.target.checked)} />
              Targeted only
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#58677c' }}>
              <input type="checkbox" checked={bookmarkedOnly} onChange={(e) => setBookmarkedOnly(e.target.checked)} />
              Bookmarked only
            </label>
          </div>
          <div className="toolbar-right">
            <span style={{ fontSize: 10, color: '#8c98a8' }}>{total} resources</span>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Resource</th>
                <th>Type</th>
                <th>Department</th>
                <th>Target Class / Course</th>
                <th>Scope</th>
                <th>Access</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const href = safeExternalUrl(item.resourceUrl);
                return (
                  <tr key={item._id}>
                    <td>
                      <div className="primary-text">{item.title}</div>
                      <div className="secondary-text">
                        {item.resourceCode}
                        {item.authorOrPublisher ? ` · ${item.authorOrPublisher}` : ''}
                        {item.semester ? ` · ${item.semester}` : ''}
                      </div>
                      {item.description && <div className="secondary-text">{item.description}</div>}
                    </td>
                    <td>{RESOURCE_TYPE_LABELS[item.resourceType]}</td>
                    <td>{item.departmentName}</td>
                    <td>
                      <div className="primary-text">
                        {item.targetClassIds.length ? `Class: ${item.targetClassIds.join(', ')}` : 'All classes in scope'}
                      </div>
                      <div className="secondary-text">
                        {item.targetCourseCodes.length ? `Courses: ${item.targetCourseCodes.join(', ')}` : 'General'}
                      </div>
                    </td>
                    <td>
                      <LibraryPill
                        status={item.visibilityScope}
                        tone={item.visibilityScope === 'targeted' ? 'pending' : 'active'}
                      />
                    </td>
                    <td>
                      <button className="btn btn-sm" onClick={() => void toggleBookmark(item)} title="Bookmark resource">
                        {item.bookmarked ? 'Saved' : 'Save'}
                      </button>{' '}
                      {href !== '#' ? (
                        <a
                          className="btn btn-primary"
                          style={{ display: 'inline-flex', alignItems: 'center' }}
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => recordOpen(item._id)}
                        >
                          Open ↗
                        </a>
                      ) : (
                        <span className="secondary-text">Invalid URL</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {loading && <div className="empty-state">Loading online resources…</div>}
          {!loading && !items.length && <div className="empty-state">No matching online resources found for your scope.</div>}
        </div>

        <div className="table-footer">
          <span>Showing {items.length} of {total} resources</span>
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
    </>
  );
}

/**
 * Purpose: Let the department's Faculty Librarian manage Online Resources and Department/Class/Course mappings.
 * Inputs: csrf CSRF token, context LibraryContextData, departmentId scoped department, departmentName label, query search text, refresh counter, onChanged toast callback.
 * Outputs: Librarian Online Resources & Mappings management JSX.
 * Side Effects: Calls /library/manage/resources and /library/manage/mappings endpoints.
 */
export function ManageOnlineResourcesView({
  csrf,
  context,
  departmentId,
  departmentName,
  query,
  refresh,
  onChanged,
  mode = 'librarian',
}: {
  csrf: string;
  context: LibraryContextData;
  departmentId: string;
  departmentName: string;
  query: string;
  refresh: number;
  onChanged: (message: string) => void;
  mode?: 'librarian' | 'faculty';
}) {
  const [subTab, setSubTab] = useState<'resources' | 'mappings'>('resources');
  const [resources, setResources] = useState<OnlineResourceItem[]>([]);
  const [mappings, setMappings] = useState<CourseMappingItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Resource modal state
  const [resourceModal, setResourceModal] = useState(false);
  const [editingResource, setEditingResource] = useState<OnlineResourceItem | null>(null);
  const [title, setTitle] = useState('');
  const [authorOrPublisher, setAuthorOrPublisher] = useState('');
  const [resourceType, setResourceType] = useState<ResourceType>(mode === 'faculty' ? 'pdf_notes' : 'ebook');
  const [resourceUrl, setResourceUrl] = useState('');
  const [description, setDescription] = useState('');
  const [visibilityScope, setVisibilityScope] = useState<ResourceScope>('targeted');
  const [targetDepartmentIds, setTargetDepartmentIds] = useState<string[]>([departmentId]);
  const [targetClassInput, setTargetClassInput] = useState('');
  const [targetCourseInput, setTargetCourseInput] = useState('');
  const [semester, setSemester] = useState('');
  const [resourceStatus, setResourceStatus] = useState<'active' | 'archived'>('active');
  const [savingResource, setSavingResource] = useState(false);

  // Mapping modal state
  const [mappingModal, setMappingModal] = useState(false);
  const [mapClassId, setMapClassId] = useState('');
  const [mapCourseCode, setMapCourseCode] = useState('');
  const [mapCourseName, setMapCourseName] = useState('');
  const [mapSemester, setMapSemester] = useState('');
  const [savingMapping, setSavingMapping] = useState(false);

  // Bulk mapping CSV modal state
  const [bulkMappingModal, setBulkMappingModal] = useState(false);
  const [bulkMappingCsv, setBulkMappingCsv] = useState('class_id,course_code,course_name,semester\nCSE-3A,CS301,Data Structures,Sem 3');
  const [bulkImporting, setBulkImporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ departmentId, limit: '50' });
      if (query.trim()) params.set('q', query.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (typeFilter) params.set('resourceType', typeFilter);

      const [resData, mapData] = await Promise.all([
        libraryRequest<{ items: OnlineResourceItem[] }>(`/library/manage/resources?${params}`, csrf),
        libraryRequest<{ items: CourseMappingItem[] }>(`/library/manage/mappings?departmentId=${departmentId}`, csrf),
      ]);
      setResources(resData.items);
      setMappings(mapData.items);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load online resources and mappings.');
    } finally {
      setLoading(false);
    }
  }, [csrf, departmentId, query, statusFilter, typeFilter]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  const mappedClasses = useMemo(() => [...new Set(mappings.map((item) => item.classId))].sort(), [mappings]);
  const mappedCourses = useMemo(() => [...new Set(mappings.map((item) => item.courseCode))].sort(), [mappings]);

  /**
   * Purpose: Open Create/Edit Online Resource modal pre-filled with existing or default targeting.
   * Inputs: item optional OnlineResourceItem for editing.
   * Outputs: None.
   * Side Effects: Updates modal form state.
   */
  function openResourceModal(item?: OnlineResourceItem) {
    setEditingResource(item ?? null);
    setTitle(item?.title ?? '');
    setAuthorOrPublisher(item?.authorOrPublisher ?? '');
    setResourceType(item?.resourceType ?? (mode === 'faculty' ? 'pdf_notes' : 'ebook'));
    setResourceUrl(item?.resourceUrl ?? '');
    setDescription(item?.description ?? '');
    setVisibilityScope(item?.visibilityScope ?? 'targeted');
    setTargetDepartmentIds(item?.targetDepartmentIds?.length ? item.targetDepartmentIds : [departmentId]);
    setTargetClassInput(item?.targetClassIds.join(', ') ?? '');
    setTargetCourseInput(item?.targetCourseCodes.join(', ') ?? '');
    setSemester(item?.semester ?? '');
    setResourceStatus(item?.status ?? 'active');
    setResourceModal(true);
  }

  /**
   * Purpose: Append a class or course token to a comma-separated input field without duplicating it.
   * Inputs: current current input string, token token to add, setter React state setter.
   * Outputs: None.
   * Side Effects: Updates input state.
   */
  function addToken(current: string, token: string, setter: (value: string) => void) {
    const tokens = parseTokenList(current);
    if (!tokens.includes(token)) {
      setter([...tokens, token].join(', '));
    }
  }

  /**
   * Purpose: Save new or edited Online Resource with Department, Class, and Course targeting.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST or PATCH /library/manage/resources and reloads data.
   */
  async function saveResource(event: FormEvent) {
    event.preventDefault();
    setSavingResource(true);
    try {
      const targetClassIds = visibilityScope === 'targeted' ? parseTokenList(targetClassInput) : [];
      const targetCourseCodes = visibilityScope === 'targeted' ? parseTokenList(targetCourseInput) : [];
      const deptIds = visibilityScope === 'all_college' ? [] : targetDepartmentIds;

      if (editingResource) {
        await libraryRequest(`/library/manage/resources/${editingResource._id}`, csrf, {
          method: 'PATCH',
          body: JSON.stringify({
            title,
            authorOrPublisher,
            resourceType,
            resourceUrl,
            description,
            visibilityScope,
            targetDepartmentIds: deptIds,
            targetClassIds,
            targetCourseCodes,
            semester,
            status: resourceStatus,
          }),
        });
      } else {
        await libraryRequest('/library/manage/resources', csrf, {
          method: 'POST',
          body: JSON.stringify({
            departmentId,
            title,
            authorOrPublisher,
            resourceType,
            resourceUrl,
            description,
            visibilityScope,
            targetDepartmentIds: deptIds,
            targetClassIds,
            targetCourseCodes,
            semester,
          }),
        });
      }
      setResourceModal(false);
      await load();
      onChanged(editingResource ? 'Online resource updated.' : 'Online resource published.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save online resource.');
    } finally {
      setSavingResource(false);
    }
  }

  /**
   * Purpose: Soft-delete an online resource from the department library.
   * Inputs: item target OnlineResourceItem.
   * Outputs: Promise<void>.
   * Side Effects: Sends DELETE /library/manage/resources/:id and reloads data.
   */
  async function removeResource(item: OnlineResourceItem) {
    if (!window.confirm(`Remove online resource "${item.title}" (${item.resourceCode})?`)) return;
    try {
      await libraryRequest(`/library/manage/resources/${item._id}`, csrf, {
        method: 'DELETE',
        body: JSON.stringify({ reason: 'Removed by department librarian' }),
      });
      await load();
      onChanged('Online resource removed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete online resource.');
    }
  }

  /**
   * Purpose: Save a Department + Class + Course mapping record.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Sends POST /library/manage/mappings and reloads mappings.
   */
  async function saveMapping(event: FormEvent) {
    event.preventDefault();
    setSavingMapping(true);
    try {
      await libraryRequest('/library/manage/mappings', csrf, {
        method: 'POST',
        body: JSON.stringify({
          departmentId,
          classId: mapClassId,
          courseCode: mapCourseCode,
          courseName: mapCourseName,
          semester: mapSemester,
        }),
      });
      setMappingModal(false);
      setMapClassId('');
      setMapCourseCode('');
      setMapCourseName('');
      setMapSemester('');
      await load();
      onChanged('Class-course mapping added.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to add class-course mapping.');
    } finally {
      setSavingMapping(false);
    }
  }

  /**
   * Purpose: Soft-delete a Class-Course mapping from the librarian's department.
   * Inputs: mapping target CourseMappingItem.
   * Outputs: Promise<void>.
   * Side Effects: Sends DELETE /library/manage/mappings/:id and reloads data.
   */
  async function removeMapping(mapping: CourseMappingItem) {
    if (!window.confirm(`Remove mapping ${mapping.classId} → ${mapping.courseCode}?`)) return;
    try {
      await libraryRequest(`/library/manage/mappings/${mapping._id}`, csrf, { method: 'DELETE', body: '{}' });
      await load();
      onChanged('Class-course mapping removed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to remove mapping.');
    }
  }

  /**
   * Purpose: Bulk import Department Class-Course mappings from pasted CSV text.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/mappings/bulk and reloads mappings.
   */
  async function submitBulkMappings(event: FormEvent) {
    event.preventDefault();
    setBulkImporting(true);
    try {
      const result = await libraryRequest<{ createdCount: number; skippedCount: number; errors: string[] }>(
        '/library/manage/mappings/bulk',
        csrf,
        { method: 'POST', body: JSON.stringify({ departmentId, csvText: bulkMappingCsv }) },
      );
      setBulkMappingModal(false);
      await load();
      onChanged(`Imported ${result.createdCount} mappings (${result.skippedCount} skipped).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bulk mapping import failed.');
    } finally {
      setBulkImporting(false);
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow={mode === 'faculty' ? 'FACULTY SUBJECT NOTES · AUTO-SYNCED COURSES' : 'ONLINE RESOURCES & TARGET MAPPING'}
        title={mode === 'faculty' ? `Subject Notes · ${departmentName}` : `Digital Library · ${departmentName}`}
        subtitle={
          mode === 'faculty'
            ? 'Publish subject PDF notes, lab manuals, and question banks mapped to auto-synced department classes and courses.'
            : 'Courses from dev-student CourseOffering sync automatically. Publish targeted e-books, notes, and lab manuals.'
        }
        actions={
          <>
            {mode === 'librarian' && (
              <>
                <button className="btn" onClick={() => setBulkMappingModal(true)}>
                  Bulk CSV Mappings
                </button>
                <button className="btn" onClick={() => setMappingModal(true)}>
                  ＋ &nbsp;Map Class → Course
                </button>
              </>
            )}
            <button className="btn btn-primary" onClick={() => openResourceModal()}>
              ＋ &nbsp;{mode === 'faculty' ? 'Upload Subject Notes' : 'Publish Online Resource'}
            </button>
          </>
        }
      />
      {error && <div className="notice-banner warn">{error}</div>}

      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <button className={`btn ${subTab === 'resources' ? 'btn-primary' : ''}`} onClick={() => setSubTab('resources')}>
          Online Resources ({resources.length})
        </button>
        <button className={`btn ${subTab === 'mappings' ? 'btn-primary' : ''}`} onClick={() => setSubTab('mappings')}>
          Class & Course Mappings ({mappings.length})
        </button>
      </div>

      {subTab === 'resources' ? (
        <section className="panel table-panel">
          <div className="toolbar">
            <div className="toolbar-left">
              <select className="input select-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
              <select className="input select-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">All resource types</option>
                {(Object.keys(RESOURCE_TYPE_LABELS) as ResourceType[]).map((type) => (
                  <option key={type} value={type}>
                    {RESOURCE_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </div>
            <div className="toolbar-right">
              <span style={{ fontSize: 10, color: '#8c98a8' }}>{resources.length} digital resources</span>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Title & Code</th>
                  <th>Type</th>
                  <th>Target Mapping</th>
                  <th>Usage</th>
                  <th>Scope</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {resources.map((item) => (
                  <tr key={item._id}>
                    <td>
                      <div className="primary-text">{item.title}</div>
                      <div className="secondary-text">
                        {item.resourceCode}
                        {item.authorOrPublisher ? ` · ${item.authorOrPublisher}` : ''} · {formatShortDate(item.createdAt)}
                      </div>
                    </td>
                    <td>{RESOURCE_TYPE_LABELS[item.resourceType]}</td>
                    <td>
                      <div className="primary-text">
                        {item.targetDepartments.length ? item.targetDepartments.map((d) => d.code).join(', ') : 'All depts'}
                        {item.targetClassIds.length ? ` · Class ${item.targetClassIds.join(', ')}` : ''}
                      </div>
                      <div className="secondary-text">
                        {item.targetCourseCodes.length ? `Courses: ${item.targetCourseCodes.join(', ')}` : 'All courses in scope'}
                      </div>
                    </td>
                    <td>
                      <div>{item.viewCount ?? 0} opens</div>
                      <div className="secondary-text">{item.bookmarkCount ?? 0} saved</div>
                    </td>
                    <td>
                      <LibraryPill status={item.visibilityScope} tone={item.visibilityScope === 'targeted' ? 'pending' : 'active'} />
                    </td>
                    <td>
                      <LibraryPill status={item.status} />
                    </td>
                    <td>
                      {(item.canEdit ?? true) ? (
                        <>
                          <button className="btn" onClick={() => openResourceModal(item)}>
                            Edit
                          </button>{' '}
                          <button className="table-action" title="Remove resource" onClick={() => void removeResource(item)}>
                            ✕
                          </button>
                        </>
                      ) : (
                        <span className="secondary-text">Read only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loading && <div className="empty-state">Loading online resources…</div>}
            {!loading && !resources.length && <div className="empty-state">No online resources published in this department yet.</div>}
          </div>
        </section>
      ) : (
        <section className="panel table-panel">
          <div className="notice-banner">
            Courses defined in <strong>Student Portal (CourseOffering)</strong> sync automatically here. Manual mappings are optional overrides for extra library cohorts.
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Class ID</th>
                  <th>Course Code</th>
                  <th>Course Name</th>
                  <th>Semester</th>
                  <th>Source</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {mappings.map((mapping) => (
                  <tr key={mapping._id}>
                    <td className="primary-text">{mapping.classId}</td>
                    <td>{mapping.courseCode}</td>
                    <td>{mapping.courseName}</td>
                    <td>{mapping.semester || '—'}</td>
                    <td>
                      <LibraryPill
                        status={mapping.source === 'course_offering' ? 'CourseOffering' : 'Library Map'}
                        tone={mapping.source === 'course_offering' ? 'active' : 'pending'}
                      />
                    </td>
                    <td>
                      {mapping.source !== 'course_offering' && mode === 'librarian' ? (
                        <button className="table-action" title="Remove mapping" onClick={() => void removeMapping(mapping)}>
                          ✕
                        </button>
                      ) : (
                        <span className="secondary-text">Auto</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loading && <div className="empty-state">Loading class-course mappings…</div>}
            {!loading && !mappings.length && <div className="empty-state">No class-course mappings defined yet. Click "Map Class → Course" to add one.</div>}
          </div>
        </section>
      )}

      {resourceModal && (
        <LibraryModal title={editingResource ? 'Edit online resource' : 'Publish online resource'} onClose={() => setResourceModal(false)}>
          <form onSubmit={saveResource}>
            <div className="form-grid">
              <LibraryField label="Resource title" fullWidth>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={180} />
              </LibraryField>
              <LibraryField label="Resource type">
                <select className="input" value={resourceType} onChange={(e) => setResourceType(e.target.value as ResourceType)}>
                  {(Object.keys(RESOURCE_TYPE_LABELS) as ResourceType[]).map((type) => (
                    <option key={type} value={type}>
                      {RESOURCE_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </LibraryField>
              <LibraryField label="Author / Publisher">
                <input className="input" value={authorOrPublisher} onChange={(e) => setAuthorOrPublisher(e.target.value)} maxLength={140} />
              </LibraryField>
              <LibraryField label="Resource URL (https://...)" fullWidth>
                <input
                  className="input"
                  type="url"
                  value={resourceUrl}
                  onChange={(e) => setResourceUrl(e.target.value)}
                  placeholder="https://library.example.edu/resources/cs301-notes.pdf"
                  required
                  maxLength={600}
                />
              </LibraryField>
              <LibraryField label="Visibility scope">
                <select className="input" value={visibilityScope} onChange={(e) => setVisibilityScope(e.target.value as ResourceScope)}>
                  <option value="targeted">Targeted (Dept / Class / Course)</option>
                  <option value="department">Department-wide</option>
                  <option value="all_college">All College</option>
                </select>
              </LibraryField>
              <LibraryField label="Semester (optional)">
                <input className="input" value={semester} onChange={(e) => setSemester(e.target.value)} placeholder="Sem 3" maxLength={40} />
              </LibraryField>

              {visibilityScope !== 'all_college' && (
                <LibraryField label="Target departments" fullWidth>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {context.departments.map((dept) => (
                      <label key={dept._id} style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 11, color: '#4d5c70' }}>
                        <input
                          type="checkbox"
                          checked={targetDepartmentIds.includes(dept._id)}
                          onChange={(e) =>
                            setTargetDepartmentIds((curr) =>
                              e.target.checked ? [...curr, dept._id] : curr.filter((id) => id !== dept._id),
                            )
                          }
                        />
                        {dept.code}
                      </label>
                    ))}
                  </div>
                </LibraryField>
              )}

              {visibilityScope === 'targeted' && (
                <>
                  <LibraryField label="Target Class IDs (comma separated)" fullWidth>
                    <input
                      className="input"
                      value={targetClassInput}
                      onChange={(e) => setTargetClassInput(e.target.value.toUpperCase())}
                      placeholder="CSE-3A, CSE-3B (leave blank for all classes)"
                    />
                    {mappedClasses.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                        {mappedClasses.map((cls) => (
                          <button type="button" key={cls} className="page-btn" style={{ width: 'auto', padding: '0 8px' }} onClick={() => addToken(targetClassInput, cls, setTargetClassInput)}>
                            + {cls}
                          </button>
                        ))}
                      </div>
                    )}
                  </LibraryField>
                  <LibraryField label="Target Course Codes (comma separated)" fullWidth>
                    <input
                      className="input"
                      value={targetCourseInput}
                      onChange={(e) => setTargetCourseInput(e.target.value.toUpperCase())}
                      placeholder="CS301, CS302 (leave blank for all courses)"
                    />
                    {mappedCourses.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                        {mappedCourses.map((code) => (
                          <button type="button" key={code} className="page-btn" style={{ width: 'auto', padding: '0 8px' }} onClick={() => addToken(targetCourseInput, code, setTargetCourseInput)}>
                            + {code}
                          </button>
                        ))}
                      </div>
                    )}
                  </LibraryField>
                </>
              )}

              <LibraryField label="Description (optional)" fullWidth>
                <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
              </LibraryField>
              {editingResource && (
                <LibraryField label="Status">
                  <select className="input" value={resourceStatus} onChange={(e) => setResourceStatus(e.target.value as 'active' | 'archived')}>
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </LibraryField>
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setResourceModal(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={savingResource}>
                {savingResource ? 'Saving…' : 'Save resource'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}

      {mappingModal && (
        <LibraryModal title={`Map Class → Course (${departmentName})`} onClose={() => setMappingModal(false)}>
          <form onSubmit={saveMapping}>
            <div className="form-grid">
              <LibraryField label="Class ID">
                <input
                  className="input"
                  value={mapClassId}
                  onChange={(e) => setMapClassId(e.target.value.toUpperCase())}
                  placeholder="CSE-3A"
                  required
                  maxLength={80}
                />
              </LibraryField>
              <LibraryField label="Course Code">
                <input
                  className="input"
                  value={mapCourseCode}
                  onChange={(e) => setMapCourseCode(e.target.value.toUpperCase())}
                  placeholder="CS301"
                  required
                  maxLength={40}
                />
              </LibraryField>
              <LibraryField label="Course Name" fullWidth>
                <input
                  className="input"
                  value={mapCourseName}
                  onChange={(e) => setMapCourseName(e.target.value)}
                  placeholder="Data Structures & Algorithms"
                  required
                  maxLength={140}
                />
              </LibraryField>
              <LibraryField label="Semester (optional)">
                <input className="input" value={mapSemester} onChange={(e) => setMapSemester(e.target.value)} placeholder="Sem 3" maxLength={40} />
              </LibraryField>
            </div>
            <div className="helper">
              Students assigned to this Class ID will automatically match resources targeted to this Course Code.
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setMappingModal(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={savingMapping}>
                {savingMapping ? 'Saving…' : 'Save mapping'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}

      {bulkMappingModal && (
        <LibraryModal title={`Bulk Import Class → Course Mappings (${departmentName})`} onClose={() => setBulkMappingModal(false)}>
          <form onSubmit={submitBulkMappings}>
            <LibraryField label="CSV text (class_id,course_code,course_name,semester)" fullWidth>
              <textarea
                className="input"
                style={{ height: 150, padding: 10, fontFamily: 'monospace' }}
                value={bulkMappingCsv}
                onChange={(e) => setBulkMappingCsv(e.target.value)}
                required
              />
            </LibraryField>
            <div className="helper">Up to 200 rows per import. Duplicate class-course pairs are skipped automatically.</div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setBulkMappingModal(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={bulkImporting}>
                {bulkImporting ? 'Importing…' : 'Import CSV'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}
    </>
  );
}
