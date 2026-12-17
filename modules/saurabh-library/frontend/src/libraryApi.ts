export type Assignment = { role: string; departmentId?: string; classId?: string };
export type CurrentUser = {
  id: string;
  displayName: string;
  loginId: string;
  assignments: Assignment[];
  mustChangePassword: boolean;
};

export type DepartmentRef = { _id: string; code: string; name: string };
export type LibrarianAssignment = {
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  librarian: { userId: string; loginId: string; displayName: string; assignedAt: string | null } | null;
};

export type LibraryContextData = {
  policy: { fineRatePerDay: number; defaultLoanDays: number; maxActiveIssues: number; maxRenewCount: number };
  capabilities: {
    canBorrow: boolean;
    isLibrarian: boolean;
    managedDepartmentIds: string[];
    isFacultyPublisher?: boolean;
    facultyDepartmentIds?: string[];
    canAppointLibrarian: boolean;
    appointableDepartmentIds: string[];
  };
  departments: DepartmentRef[];
  librarians: LibrarianAssignment[];
};

export type CatalogBook = {
  _id: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  accessionCode: string;
  isbn: string;
  title: string;
  author: string;
  category: string;
  publisher: string;
  edition: string;
  shelfCode: string;
  totalCopies: number;
  availableCopies: number;
  status: 'active' | 'archived';
};

export type ManagedBook = {
  _id: string;
  departmentId: string;
  accessionCode: string;
  isbn: string;
  title: string;
  author: string;
  category: string;
  publisher: string;
  edition: string;
  shelfCode: string;
  totalCopies: number;
  availableCopies: number;
  issuedCopies: number;
  status: 'active' | 'archived';
  createdAt: string;
};

export type IssueRecord = {
  _id: string;
  issueCode: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  bookId: string;
  accessionCode: string;
  bookTitle: string;
  bookAuthor: string;
  shelfCode: string;
  borrowerUserId: string;
  borrowerLoginId: string;
  borrowerName: string;
  borrowerStudentId: string | null;
  borrowerDepartmentName: string | null;
  isCrossDepartment: boolean;
  issuedAt: string;
  dueAt: string;
  returnedAt: string | null;
  renewCount: number;
  status: 'issued' | 'returned' | 'lost';
  fineRatePerDay: number;
  overdueDays: number;
  fineAmount: number;
  isOverdue: boolean;
  fineStatus: 'none' | 'pending' | 'paid_offline' | 'waived';
  fineNote: string;
  notes: string;
};

export type MyIssuesData = {
  summary: { activeCount: number; overdueCount: number; pendingFineTotal: number; maxActiveIssues: number };
  items: IssueRecord[];
};

export type MyRequestRecord = {
  _id: string;
  requestCode: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  bookId: string;
  accessionCode: string;
  bookTitle: string;
  bookAuthor: string;
  availableCopies: number;
  requestType?: 'borrow' | 'waitlist';
  requestedDays: number;
  status: 'pending' | 'fulfilled' | 'rejected' | 'cancelled';
  remarks: string;
  createdAt: string;
  handledAt: string | null;
  notifiedAt?: string | null;
};

export type DepartmentRequestRecord = {
  _id: string;
  requestCode: string;
  bookId: string;
  accessionCode: string;
  bookTitle: string;
  availableCopies: number;
  borrowerLoginId: string;
  borrowerName: string;
  borrowerStudentId: string | null;
  requestType?: 'borrow' | 'waitlist';
  requestedDays: number;
  status: 'pending' | 'fulfilled' | 'rejected' | 'cancelled';
  remarks: string;
  createdAt: string;
  handledAt: string | null;
  notifiedAt?: string | null;
};

export type DepartmentOverviewData = {
  metrics: {
    titles: number;
    totalCopies: number;
    availableCopies: number;
    activeIssues: number;
    overdueIssues: number;
    pendingRequests: number;
    accruedPendingFines: number;
  };
  recentIssues: IssueRecord[];
};

export type FacultyCandidate = { _id: string; loginId: string; displayName: string; email?: string };
export type BorrowerCandidate = {
  _id: string;
  loginId: string;
  displayName: string;
  studentId: string | null;
  primaryRole: string;
  departmentName: string | null;
};

export type ResourceType = 'ebook' | 'pdf_notes' | 'reference_link' | 'question_bank' | 'lab_manual';
export type ResourceScope = 'targeted' | 'department' | 'all_college';

export type CourseMappingItem = {
  _id: string;
  departmentId: string;
  departmentCode?: string;
  departmentName?: string;
  classId: string;
  courseCode: string;
  courseName: string;
  semester: string;
  status?: string;
  source?: 'course_offering' | 'library_mapping';
};

export type OnlineResourceItem = {
  _id: string;
  resourceCode: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  title: string;
  authorOrPublisher: string;
  resourceType: ResourceType;
  resourceUrl: string;
  description: string;
  visibilityScope: ResourceScope;
  targetDepartmentIds: string[];
  targetDepartments: DepartmentRef[];
  targetClassIds: string[];
  targetCourseCodes: string[];
  semester: string;
  viewCount?: number;
  bookmarkCount?: number;
  bookmarked?: boolean;
  canEdit?: boolean;
  status: 'active' | 'archived';
  createdAt: string;
};

export type StudentTargetingProfile = {
  isStudentOnly: boolean;
  departmentIds: string[];
  classIds: string[];
  courseCodes: string[];
};

export type ClearanceBlockingItem = {
  issueCode: string;
  departmentName: string;
  bookTitle: string;
  accessionCode: string;
  status: string;
  dueAt: string;
  fineAmount: number;
  fineStatus: string;
};

export type ClearanceReport = {
  checkedAt: string;
  scope: 'department' | 'college_wide';
  borrower: { userId: string; loginId: string; displayName: string; studentId: string | null; status: string };
  cleared: boolean;
  activeIssuesCount: number;
  pendingFinesTotal: number;
  blockingItems: ClearanceBlockingItem[];
};

export type LibraryPolicyData = {
  departmentId: string;
  studentMaxIssues: number;
  facultyMaxIssues: number;
  staffMaxIssues: number;
  defaultLoanDays: number;
  fineRatePerDay: number;
  graceDays: number;
  holidayDates: string[];
};

export type AlertChannel = 'in_app' | 'sms' | 'whatsapp';

export type LibraryAlertItem = {
  _id: string;
  departmentName: string;
  alertType: 'due_soon' | 'overdue' | 'waitlist_available' | 'manual_reminder';
  channel: AlertChannel;
  deliveryStatus: 'delivered' | 'provider_not_configured' | 'failed';
  providerMessageId?: string | null;
  errorDetail?: string | null;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
};

export type DepartmentAlertLogItem = {
  _id: string;
  recipientLoginId: string;
  recipientName: string;
  alertType: string;
  channel: 'in_app' | 'sms' | 'whatsapp';
  deliveryStatus: 'delivered' | 'provider_not_configured' | 'failed';
  providerMessageId?: string | null;
  errorDetail?: string | null;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
};

type ApiEnvelope<T> = { data: T; error?: string; message?: string };

/**
 * Purpose: Execute an authenticated JSON API call against /api with session cookies and CSRF header.
 * Inputs: path API relative path, csrf CSRF token, init optional Fetch RequestInit.
 * Outputs: Parsed data field from ApiEnvelope<T>.
 * Side Effects: Performs network request to backend API.
 */
export async function libraryRequest<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) {
    headers.set('X-CSRF-Token', csrf);
  }
  const response = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<T>;
  if (!response.ok) {
    throw new Error(body.error || body.message || `Request failed (${response.status})`);
  }
  return body.data;
}
