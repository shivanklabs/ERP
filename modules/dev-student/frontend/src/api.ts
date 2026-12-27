export type StudentAssignmentItem = {
  role: string;
  departmentId?: string;
  classId?: string;
};

export type CurrentActor = {
  id: string;
  loginId: string;
  displayName: string;
  studentId?: string;
  assignments: StudentAssignmentItem[];
  mustChangePassword: boolean;
};

export type ProfileChangeRequestItem = {
  id: string;
  requestedPhone: string;
  requestedAlternateEmail: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote: string;
  createdAt: string;
};

export type StudentProfileData = {
  _id: string;
  studentId: string;
  loginId?: string;
  rollNumber: string;
  fullName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  classId: string;
  semester: number;
  academicYear: string;
  admissionBatch: string;
  program: string;
  avatarUrl: string;
  mentorName: string;
  collegeEmail: string;
  phone: string;
  alternateEmail: string;
  guardianContactName: string;
  guardianPhone: string;
  currentAddress: string;
  status: 'active' | 'inactive' | 'graduated';
  courses?: Array<{
    courseCode: string;
    title: string;
    credits: number;
    facultyName: string;
  }>;
  changeRequests?: ProfileChangeRequestItem[];
};

export type TimetableSlotItem = {
  id: string;
  dayOfWeek: 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT';
  startTime: string;
  endTime: string;
  courseCode: string;
  courseTitle: string;
  facultyName: string;
  room: string;
  slotType: 'lecture' | 'lab' | 'tutorial';
};

export type SubjectAttendancePoint = {
  courseCode: string;
  courseTitle: string;
  attendedClasses: number;
  totalClasses: number;
  percentage: number;
};

export type DashboardResponse = {
  profile: {
    studentId: string;
    rollNumber: string;
    fullName: string;
    program: string;
    avatarUrl: string;
    departmentCode: string;
    departmentName: string;
    classId: string;
    semester: number;
    academicYear: string;
    mentorName: string;
  };
  metrics: {
    enrolledCourses: number;
    overallAttendancePercent: number | null;
    attendedClasses: number;
    totalClasses: number;
    pendingAssignments: number;
    gatepassesCount: number;
    complaintsCount: number;
  };
  subjectAttendance: SubjectAttendancePoint[];
  feeSummary: {
    available: boolean;
    totalBilled: number;
    totalPaid: number;
    totalDue: number;
  };
  activeDay: string;
  todaySchedule: TimetableSlotItem[];
  upcomingAssignments: Array<{ id: string; courseCode: string; title: string; dueDate: string }>;
  announcements: Array<{
    id: string;
    title: string;
    message: string;
    category: 'academic' | 'exam' | 'campus' | 'general';
    tone: 'info' | 'warning';
    publishedAt: string;
  }>;
};

export type AttendanceResponse = {
  scope: 'semester' | 'month' | 'year';
  activeMonth: string;
  availableMonths: Array<{ month: string; label: string }>;
  semester: number;
  semestersAvailable?: number[];
  academicYear: string;
  overallPercentage: number | null;
  totalClasses: number;
  attendedClasses: number;
  subjects: Array<{
    id: string;
    semester: number;
    courseCode: string;
    courseTitle: string;
    totalClasses: number;
    attendedClasses: number;
    percentage: number | null;
    recentLogs: Array<{ date: string; status: 'present' | 'absent' | 'late'; topic: string }>;
  }>;
  upcomingHolidays: Array<{
    id: string;
    title: string;
    date: string;
    holidayType: string;
    description: string;
  }>;
};

export type TimetableResponse = {
  classId: string;
  semester: number;
  days: Array<'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT'>;
  slots: TimetableSlotItem[];
};

export type CoursesResponse = {
  semester: number;
  courses: Array<{
    id: string;
    courseCode: string;
    title: string;
    credits: number;
    facultyName: string;
    syllabusUrl: string;
    materials: Array<{ title: string; url: string; kind: 'notes' | 'slides' | 'lab' | 'reference' }>;
    enrollmentStatus: string;
  }>;
  assignments: Array<{
    id: string;
    courseCode: string;
    courseTitle: string;
    title: string;
    description: string;
    dueDate: string;
    maxMarks: number;
    resourceUrl: string;
    materials: Array<{ title: string; url: string; kind: 'template' | 'dataset' | 'rubric' | 'reference' }>;
    submission: {
      status: 'pending' | 'submitted' | 'graded' | 'late';
      submittedAt: string | null;
      submissionText: string;
      attachmentUrl: string;
      marksObtained: number | null;
      feedback: string;
    };
  }>;
};

export type ExamRequestItem = {
  id: string;
  requestType: 'revaluation' | 'rechecking' | 'exam_form';
  semester: number;
  courseCode: string;
  subjects: string[];
  reason: string;
  status: 'submitted' | 'under_review' | 'completed';
  createdAt: string;
};

export type ResultsResponse = {
  available: boolean;
  source: string;
  note: string;
  collegeLabel: string;
  studentMeta: {
    studentId: string;
    loginId?: string;
    rollNumber: string;
    fullName: string;
    program: string;
    departmentName: string;
    currentSemester: number;
  };
  semestersAvailable: number[];
  resultSemesters?: number[];
  internalSemesters?: number[];
  selectedSemester: string;
  upcomingExams: Array<{
    examCode: string;
    courseCode: string;
    courseTitle: string;
    examType: string;
    examDate: string;
    timeSlot: string;
    venue: string;
  }>;
  internalMarks: Array<{
    semester: number;
    courseCode: string;
    courseTitle: string;
    test1Marks: number;
    test2Marks: number;
    assignmentMarks: number;
    attendanceMarks: number;
    totalInternal: number;
    maxInternal: number;
  }>;
  publishedResults: Array<{
    semester: number;
    academicYear: string;
    publishedAt: string;
    sgpa: number;
    cgpa: number;
    resultStatus: string;
    subjects: Array<{
      courseCode: string;
      courseTitle: string;
      credits: number;
      internalMarks: number;
      externalMarks: number;
      totalMarks: number;
      maxMarks: number;
      grade: string;
      gradePoints: number;
      status: string;
    }>;
  }>;
  examRequests: ExamRequestItem[];
};

export type FeesResponse = {
  available: boolean;
  source: string;
  note: string;
  readOnlyOnlyNotice: string;
  currency: string;
  totalBilled: number;
  totalPaid: number;
  totalDue: number;
  invoices: Array<{
    invoiceNo: string;
    semester: number;
    title: string;
    dueDate: string;
    amount: number;
    paidAmount: number;
    balanceAmount: number;
    status: 'PAID' | 'PARTIAL' | 'DUE';
  }>;
  receipts: Array<{
    receiptNo: string;
    invoiceNo: string;
    issuedAt: string;
    amount: number;
    mode: string;
    remarks: string;
  }>;
};

export type LibraryBookItem = {
  issueId: string;
  isbn: string;
  bookTitle: string;
  author: string;
  issuedAt: string;
  dueDate: string;
  reissueCount: number;
  maxReissues: number;
  overdueDays: number;
  fineAmount: number;
  status: 'ISSUED' | 'OVERDUE' | 'RETURNED';
  canReissueOnline: boolean;
};

export type LibraryResponse = {
  available: boolean;
  source: string;
  note: string;
  finePerDayInr: number;
  totalFineInr: number;
  books: LibraryBookItem[];
};

export type PlacementDriveItem = {
  id: string;
  companyName: string;
  role: string;
  ctc: string;
  location: string;
  driveDate: string;
  deadline: string;
  minCgpa: number;
  eligibleBranches: string[];
  applyLink: string;
  description: string;
  application: {
    id: string;
    status: 'applied' | 'shortlisted' | 'selected' | 'rejected';
    resumeUrl: string;
    skills: string;
    coverNote: string;
    appliedAt: string;
  } | null;
};

export type PlacementResponse = {
  drives: PlacementDriveItem[];
};

export type GatepassItem = {
  id: string;
  passType: 'day_out' | 'weekend' | 'medical' | 'home';
  destination: string;
  reason: string;
  outDate: string;
  returnDate: string;
  status: 'pending' | 'approved' | 'rejected';
  remarks: string;
  createdAt: string;
};

export type ComplaintItem = {
  id: string;
  category: 'academic' | 'hostel' | 'facility' | 'transport' | 'other';
  subject: string;
  description: string;
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'in_review' | 'resolved';
  resolutionNote: string;
  createdAt: string;
};

export type InspectStudentSummary = {
  studentId: string;
  rollNumber: string;
  fullName: string;
  departmentCode: string;
  classId: string;
  program: string;
  semester: number;
};

let activeInspectStudentId = '';

/**
 * Purpose: Store the currently inspected studentId for IT_CELL_ADMIN Student Portal read requests.
 * Inputs: studentId string or empty string to clear.
 * Outputs: None.
 * Side Effects: Updates module-level activeInspectStudentId appended to Student GET requests.
 */
export function setStudentInspectId(studentId: string): void {
  activeInspectStudentId = studentId.trim().toUpperCase();
}

export class ApiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function studentRequest<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);

  let resolvedPath = path;
  if (
    activeInspectStudentId &&
    method === 'GET' &&
    path.startsWith('/student/') &&
    !path.startsWith('/student/admin/') &&
    !/([?&])studentId=/.test(path)
  ) {
    const separator = path.includes('?') ? '&' : '?';
    resolvedPath = `${path}${separator}studentId=${encodeURIComponent(activeInspectStudentId)}`;
  }

  const response = await fetch(`/api${resolvedPath}`, { ...init, method, headers, credentials: 'include' });
  const body = (await response.json().catch(() => ({}))) as { data?: T; error?: string; message?: string };
  if (!response.ok) {
    throw new ApiHttpError(response.status, body.error || body.message || `Request failed (${response.status})`);
  }
  return body.data as T;
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCurrencyInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}
