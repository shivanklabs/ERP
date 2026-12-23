export const FACULTY_PORTAL_ROLES = [
  'IT_CELL_ADMIN',
  'PRINCIPAL',
  'DEAN',
  'HOD',
  'CLASS_MENTOR',
  'FACULTY',
  'STAFF',
] as const;

export type FacultyPortalRole = (typeof FACULTY_PORTAL_ROLES)[number];

export const CONFIGURABLE_FACULTY_ROLES = [
  'PRINCIPAL',
  'DEAN',
  'HOD',
  'CLASS_MENTOR',
  'FACULTY',
  'STAFF',
] as const;

export type ConfigurableFacultyRole = (typeof CONFIGURABLE_FACULTY_ROLES)[number];

export const FACULTY_RESOURCES = [
  'dashboard',
  'tasks',
  'directory',
  'courses',
  'timetable',
  'students',
  'attendance',
  'assignments',
  'marks',
  'announcements',
  'gatepasses',
  'counselling',
  'reports',
] as const;

export type FacultyResource = (typeof FACULTY_RESOURCES)[number];

export const FACULTY_PERSONAS = [
  'ADMIN_INSPECT',
  'EXEC_LEADERSHIP',
  'HOD',
  'CLASS_MENTOR',
  'FACULTY_MEMBER',
  'SUPPORT_STAFF',
] as const;

export type FacultyPersona = (typeof FACULTY_PERSONAS)[number];

export type ResourceCapability = {
  read: boolean;
  write: boolean;
  assign?: boolean;
  approve?: boolean;
  export?: boolean;
};

export type RoleCapabilityMap = Record<FacultyResource, ResourceCapability>;

export type FacultyAccessPolicy = {
  roles: Record<ConfigurableFacultyRole, RoleCapabilityMap>;
  userOverrides?: Record<string, Partial<Record<FacultyResource, Partial<ResourceCapability>>>>;
};

export type NavItemManifest = {
  id: FacultyResource;
  label: string;
  group: 'overview' | 'work' | 'academics' | 'operations';
};

export type WorkspaceManifest = {
  persona: FacultyPersona;
  personaLabel: string;
  highestRole: FacultyPortalRole;
  hierarchyRank: number;
  departmentIds: string[];
  classIds: string[];
  navigation: NavItemManifest[];
  capabilities: RoleCapabilityMap;
  scopeSummary: string;
  isAdminInspection: boolean;
};

export const FACULTY_TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type FacultyTaskPriority = (typeof FACULTY_TASK_PRIORITIES)[number];

export const FACULTY_TASK_CATEGORIES = [
  'academic',
  'attendance',
  'exam',
  'department',
  'admin',
  'general',
] as const;
export type FacultyTaskCategory = (typeof FACULTY_TASK_CATEGORIES)[number];

export const FACULTY_TASK_STATUSES = [
  'pending',
  'in_progress',
  'submitted',
  'completed',
  'revision_requested',
  'cancelled',
] as const;
export type FacultyTaskStatus = (typeof FACULTY_TASK_STATUSES)[number];

export const ROLE_HIERARCHY_RANK: Record<FacultyPortalRole, number> = {
  IT_CELL_ADMIN: 100,
  PRINCIPAL: 90,
  DEAN: 70,
  HOD: 50,
  CLASS_MENTOR: 35,
  FACULTY: 20,
  STAFF: 10,
};

export const FACULTY_RESOURCE_LABELS: Record<
  FacultyResource,
  { label: string; group: 'overview' | 'work' | 'academics' | 'operations'; supportsAssign?: boolean; supportsApprove?: boolean; supportsExport?: boolean }
> = {
  dashboard: { label: 'Overview', group: 'overview' },
  tasks: { label: 'Work Tasks', group: 'work', supportsAssign: true, supportsApprove: true },
  directory: { label: 'Faculty Directory', group: 'work' },
  courses: { label: 'Courses', group: 'academics' },
  timetable: { label: 'Timetable', group: 'academics' },
  students: { label: 'Students', group: 'academics' },
  attendance: { label: 'Attendance', group: 'operations' },
  assignments: { label: 'Assignments', group: 'operations' },
  marks: { label: 'Marks & Assessment', group: 'operations' },
  announcements: { label: 'Announcements', group: 'operations' },
  gatepasses: { label: 'Gate Passes', group: 'operations', supportsApprove: true },
  counselling: { label: 'Counselling Dept', group: 'operations' },
  reports: { label: 'Reports', group: 'operations', supportsExport: true },
};
