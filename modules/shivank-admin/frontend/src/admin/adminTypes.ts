export type Assignment = { role: string; departmentId?: string; classId?: string };
export type CurrentUser = {
  id: string;
  displayName: string;
  loginId: string;
  assignments: Assignment[];
  mustChangePassword: boolean;
  allowTestHardDelete?: boolean;
};
export type Metric = { value: number | null; note: string; trend?: string; percent?: number | null };
export type Notice = { title: string; message: string; tone: 'info' | 'warning' };
export type AuditEntry = {
  _id: string;
  action: string;
  actorLabel: string;
  targetLabel?: string;
  createdAt: string;
  summary: string;
  metadata?: {
    loginAt?: string | null;
    logoutAt?: string | null;
    durationMinutes?: number | null;
  };
};
export type DashboardData = {
  students: Metric;
  faculty: Metric;
  departments: Metric;
  courses: Metric;
  feeCollection: Metric;
  pendingFees: Metric;
  attendance: Metric;
  examinations: Metric;
  recentActivity: AuditEntry[];
  notifications: Notice[];
};
export type Department = {
  _id: string;
  code: string;
  name: string;
  description?: string;
  status: 'active' | 'inactive';
  facultyCount?: number;
  programCount?: number;
  courseCount?: number;
  classCount?: number;
  studentCount?: number;
  hodName?: string;
  deanNames?: string[];
};
export type UserRecord = {
  _id: string;
  loginId: string;
  displayName: string;
  email?: string;
  avatarUrl?: string;
  studentId?: string;
  isOnline?: boolean;
  assignments: Assignment[];
  status: 'active' | 'inactive';
  createdAt: string;
};
export type Section =
  | 'Dashboard'
  | 'Users & Roles'
  | 'Students'
  | 'Faculty'
  | 'Faculty requests'
  | 'Departments'
  | 'Finance overview'
  | 'Academics'
  | 'Timetable'
  | 'Attendance'
  | 'Examinations'
  | 'Gate passes'
  | 'Notifications'
  | 'Communication'
  | 'Reports'
  | 'System health'
  | 'Active sessions'
  | 'Error logs'
  | 'Escalations'
  | 'Recovery vault'
  | 'Website content'
  | 'Data Control'
  | 'System settings'
  | 'Audit logs';
export type ApiEnvelope<T> = { data: T; error?: string; message?: string };

/**
 * Purpose: Execute an authenticated JSON request against the shared API with CSRF headers on mutations.
 * Inputs: path relative to /api, csrf token string, and optional RequestInit.
 * Outputs: Resolved response payload typed as T.
 * Side Effects: Performs network request with session cookies.
 */
export async function request<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const response = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<T> & { requestId?: string };
  if (!response.ok) {
    const baseMsg = body.error || body.message || `Request failed (HTTP ${response.status}).`;
    throw new Error(body.requestId ? `${baseMsg} [Ref: ${body.requestId}]` : baseMsg);
  }
  return body.data;
}

/**
 * Purpose: Extract 1-2 uppercase initials from a user display name.
 * Inputs: User display name string.
 * Outputs: Initials string.
 * Side Effects: None.
 */
export function initials(name: string): string {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
}

/**
 * Purpose: Format an ISO timestamp into a short institutional date string.
 * Inputs: ISO timestamp string.
 * Outputs: Formatted date string.
 * Side Effects: None.
 */
export function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Purpose: Format an ISO timestamp into a readable date and time string for login/logout audit inspection.
 * Inputs: ISO timestamp string.
 * Outputs: Localized date-time string including hours, minutes, and seconds.
 * Side Effects: None.
 */
export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
