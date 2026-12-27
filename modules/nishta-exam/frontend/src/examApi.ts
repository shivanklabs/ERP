export type ExamRoleAssignment = {
  role: string;
  departmentId?: string;
  classId?: string;
};

export type CurrentActor = {
  id: string;
  loginId: string;
  displayName: string;
  studentId?: string;
  assignments: ExamRoleAssignment[];
  mustChangePassword: boolean;
};

export type ExamContextData = {
  actor: {
    id: string;
    loginId: string;
    displayName: string;
    studentId: string | null;
    roles: string[];
  };
  capabilities: {
    isExamAdmin: boolean;
    isHod: boolean;
    isFaculty: boolean;
    isStudent: boolean;
    hodDepartmentIds: string[];
  };
  departments: Array<{ _id: string; code: string; name: string }>;
  semesters: Array<{
    _id: string;
    code: string;
    title: string;
    semesterNumber: number;
    academicYear: string;
    status: string;
  }>;
  studentProfile: {
    studentId: string;
    rollNumber: string;
    fullName: string;
    departmentId: string;
    departmentCode: string;
    departmentName: string;
    classId: string;
    semester: number;
    academicYear: string;
  } | null;
};

export type ExamDashboardData = {
  stats: {
    totalRegisteredStudents: number;
    upcomingExaminations: number;
    completedExaminations: number;
    pendingMarksSubmissions: number;
    resultsPublished: number;
    revaluationRequests: number;
  };
  upcomingTimetables: Array<{
    _id: string;
    examinationId: string;
    subjectCode: string;
    subjectTitle: string;
    semester: number;
    examDate: string;
    startTime: string;
    endTime: string;
    roomNumber: string;
    isPublished: boolean;
  }>;
  recentNotifications: Array<{
    _id: string;
    title: string;
    message: string;
    category: string;
    isPinned: boolean;
    createdByName: string;
    createdAt: string;
  }>;
  recentActivity: Array<{
    _id: string;
    action: string;
    actorLabel: string;
    targetLabel: string;
    summary: string;
    createdAt: string;
  }>;
};

export type ExamSubjectItem = {
  _id: string;
  subjectCode: string;
  title: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  semester: number;
  credits: number;
  maxInternalMarks: number;
  maxExternalMarks: number;
  maxPracticalMarks: number;
  passingPercentage: number;
  hasPractical: boolean;
};

export type FacultyDirectoryItem = {
  _id: string;
  loginId: string;
  displayName: string;
  assignments: Array<{ role: string; departmentId?: string }>;
};

export type FacultyAssignmentItem = {
  _id: string;
  facultyUserId: string;
  facultyLoginId: string;
  facultyName: string;
  departmentId: string;
  departmentCode: string;
  subjectId: string;
  subjectCode: string;
  subjectTitle: string;
  academicYear: string;
  semester: number;
  roleType: 'EXAMINER' | 'INVIGILATOR';
};

export type ExaminationItem = {
  _id: string;
  examCode: string;
  title: string;
  academicYear: string;
  semester: number;
  departmentId: string | null;
  departmentCode: string;
  departmentName: string;
  examType: 'INTERNAL' | 'EXTERNAL' | 'PRACTICAL' | 'MID_TERM' | 'END_TERM';
  subjects: Array<{
    _id: string;
    subjectCode: string;
    title: string;
    semester: number;
    credits: number;
    maxInternalMarks: number;
    maxExternalMarks: number;
    maxPracticalMarks: number;
  }>;
  startDate: string;
  endDate: string;
  durationMinutes: number;
  instructions: string;
  status: 'DRAFT' | 'SCHEDULED' | 'ONGOING' | 'COMPLETED' | 'CANCELLED';
  cancelReason: string;
};

export type CandidateStudentItem = {
  studentId: string;
  rollNumber: string;
  fullName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  classId: string;
  semester: number;
  academicYear: string;
};

export type ExamRegistrationItem = {
  _id: string;
  examinationId: string;
  examCode: string;
  examTitle: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  departmentId: string;
  departmentCode: string;
  classId: string;
  semester: number;
  subjects: Array<{ _id: string; subjectCode: string; title: string }>;
  eligibilityStatus: 'ELIGIBLE' | 'DETAINED' | 'PENDING';
  eligibilityRemarks: string;
  registrationStatus: 'REGISTERED' | 'CANCELLED';
};

export type TimetableItem = {
  _id: string;
  examinationId: string;
  examCode: string;
  examTitle: string;
  examType: string;
  academicYear: string;
  subjectId: string;
  subjectCode: string;
  subjectTitle: string;
  departmentId: string;
  departmentCode: string;
  semester: number;
  examDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  roomNumber: string;
  seatCapacity: number;
  invigilatorName: string;
  isPublished: boolean;
};

export type AdmitCardItem = {
  _id: string;
  admitCardNumber: string;
  examinationId: string;
  examCode: string;
  examTitle: string;
  examType: string;
  academicYear: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  photoUrl: string;
  departmentName: string;
  classId: string;
  semester: number;
  examCenter: string;
  entries: Array<{
    subjectCode: string;
    subjectTitle: string;
    examDate: string;
    startTime: string;
    endTime: string;
    roomNumber: string;
  }>;
  status: 'ISSUED' | 'REVOKED';
  revokeReason: string;
  issuedAt: string;
};

export type ExamMarkItem = {
  _id: string;
  examinationId: string;
  examCode: string;
  examTitle: string;
  subjectId: string;
  subjectCode: string;
  subjectTitle: string;
  maxInternalMarks: number;
  maxExternalMarks: number;
  maxPracticalMarks: number;
  departmentId: string;
  departmentCode: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  semester: number;
  internalMarks: number;
  externalMarks: number;
  practicalMarks: number;
  totalMarks: number;
  maxTotalMarks: number;
  percentage: number;
  grade: string;
  gradePoints: number;
  passed: boolean;
  isAbsent: boolean;
  marksheetFileName: string;
  marksheetNote: string;
  approvalStatus: 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'HOD_APPROVED' | 'PUBLISHED';
  hodRemarks: string;
  submittedAt: string | null;
  approvedAt: string | null;
};

export type ExamResultItem = {
  _id: string;
  examinationId: string;
  examCode: string;
  examTitle: string;
  examType: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  classId: string;
  semester: number;
  academicYear: string;
  subjectResults: Array<{
    subjectId: string;
    subjectCode: string;
    subjectTitle: string;
    credits: number;
    internalMarks: number;
    externalMarks: number;
    practicalMarks: number;
    totalMarks: number;
    maxMarks: number;
    percentage: number;
    grade: string;
    gradePoints: number;
    status: 'PASS' | 'FAIL' | 'ABSENT';
  }>;
  totalObtained: number;
  totalMax: number;
  percentage: number;
  sgpa: number;
  cgpa: number;
  resultStatus: 'PASS' | 'FAIL' | 'SUPPLEMENTARY' | 'WITHHELD';
  isPublished: boolean;
  publishedAt: string | null;
};

export type RevaluationItem = {
  _id: string;
  requestNumber: string;
  resultId: string;
  markId: string;
  examinationId: string;
  examCode: string;
  examTitle: string;
  subjectId: string;
  subjectCode: string;
  subjectTitle: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  requestType: 'RECHECKING' | 'REVALUATION';
  reason: string;
  originalInternalMarks: number;
  originalExternalMarks: number;
  originalPracticalMarks: number;
  originalTotalMarks: number;
  revisedInternalMarks: number | null;
  revisedExternalMarks: number | null;
  revisedPracticalMarks: number | null;
  revisedTotalMarks: number | null;
  status: 'SUBMITTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
  adminRemarks: string;
  createdAt: string;
  reviewedAt: string | null;
};

export type ExamNotificationItem = {
  _id: string;
  title: string;
  message: string;
  category: 'UPCOMING_EXAM' | 'TIMETABLE' | 'ADMIT_CARD' | 'RESULT' | 'NOTICE';
  examinationId: string | null;
  targetRoles: string[];
  departmentCode: string;
  semester: number | null;
  isPinned: boolean;
  createdByName: string;
  createdAt: string;
};

export type ExamAnalyticsData = {
  summary: {
    totalStudentsEvaluated: number;
    passedStudents: number;
    overallPassRate: number;
    averagePercentage: number;
    averageSgpa: number;
  };
  departmentPerformance: Array<{
    departmentCode: string;
    departmentName: string;
    totalStudents: number;
    passedStudents: number;
    passPercentage: number;
    averagePercentage: number;
  }>;
  semesterPerformance: Array<{
    semester: number;
    totalStudents: number;
    passedStudents: number;
    passPercentage: number;
    averageSgpa: number;
  }>;
  subjectPerformance: Array<{
    subjectCode: string;
    subjectTitle: string;
    appeared: number;
    passed: number;
    passPercentage: number;
    averagePercentage: number;
  }>;
  studentResults: Array<{
    rollNumber: string;
    studentName: string;
    departmentCode: string;
    semester: number;
    academicYear: string;
    totalObtained: number;
    totalMax: number;
    percentage: number;
    sgpa: number;
    cgpa: number;
    resultStatus: string;
    isPublished: boolean;
  }>;
};

type ApiEnvelope<T> = { data: T; error?: string; message?: string };

export class ExamApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function examRequest<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);

  const response = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<T>;
  if (!response.ok) {
    throw new ExamApiError(response.status, body.error || body.message || `Request failed (${response.status})`);
  }
  return body.data;
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function escapeHtml(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function openPrintablePdfSheet(title: string, bodyHtml: string) {
  const win = window.open('', '_blank', 'width=960,height=720');
  if (!win) {
    window.print();
    return;
  }
  win.document.open();
  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #16263d; margin: 28px; font-size: 13px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #10233f; padding-bottom: 12px; margin-bottom: 18px; }
    .college { font-size: 18px; font-weight: 800; color: #10233f; }
    .sub { font-size: 11px; color: #5b6d85; margin-top: 3px; }
    .badge { padding: 4px 10px; border: 1px solid #178f73; border-radius: 6px; color: #178f73; font-weight: 700; font-size: 11px; }
    .meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; background: #f6f8fb; padding: 12px; border-radius: 8px; margin-bottom: 16px; }
    .meta-label { font-size: 10px; text-transform: uppercase; color: #6f8096; font-weight: 600; }
    .meta-value { font-size: 13px; font-weight: 700; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { border: 1px solid #dce3ec; padding: 8px 10px; text-align: left; font-size: 12px; }
    th { background: #10233f; color: #ffffff; font-size: 11px; text-transform: uppercase; }
    .footer { margin-top: 26px; display: flex; justify-content: space-between; font-size: 11px; color: #5b6d85; }
    .photo-box { width: 88px; height: 98px; border: 1px dashed #8da0b8; display: grid; place-items: center; font-size: 10px; color: #64748b; text-align: center; }
    @media print { body { margin: 12px; } }
  </style>
</head>
<body>
  ${bodyHtml}
  <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };</script>
</body>
</html>`);
  win.document.close();
}
