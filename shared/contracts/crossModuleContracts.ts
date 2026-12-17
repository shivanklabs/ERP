import mongoose from 'mongoose';

export type UpcomingExamItem = {
  examCode: string;
  courseCode: string;
  courseTitle: string;
  examType: string;
  examDate: string;
  timeSlot: string;
  venue: string;
};

export type ExamSubjectGrade = {
  courseCode: string;
  courseTitle: string;
  credits: number;
  internalMarks: number;
  externalMarks: number;
  totalMarks: number;
  maxMarks: number;
  grade: string;
  gradePoints: number;
  status: 'PASS' | 'FAIL' | 'ABSENT';
};

export type InternalMarkDetail = {
  semester: number;
  courseCode: string;
  courseTitle: string;
  test1Marks: number;
  test2Marks: number;
  assignmentMarks: number;
  attendanceMarks: number;
  totalInternal: number;
  maxInternal: number;
};

export type SemesterResultItem = {
  semester: number;
  academicYear: string;
  publishedAt: string;
  sgpa: number;
  cgpa: number;
  resultStatus: 'PASS' | 'WITHHELD' | 'SUPPLEMENTARY';
  subjects: ExamSubjectGrade[];
};

export type StudentExamContractPayload = {
  available: boolean;
  source: 'nishta-exam-live' | 'nishta-exam-contract-snapshot' | 'unavailable';
  note: string;
  collegeLabel: string;
  upcomingExams: UpcomingExamItem[];
  publishedResults: SemesterResultItem[];
  internalMarks: InternalMarkDetail[];
};

export type FeeLineItem = {
  invoiceNo: string;
  semester: number;
  title: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  balanceAmount: number;
  status: 'PAID' | 'PARTIAL' | 'DUE';
};

export type FeeReceiptItem = {
  receiptNo: string;
  invoiceNo: string;
  issuedAt: string;
  amount: number;
  mode: string;
  remarks: string;
};

export type StudentFeeContractPayload = {
  available: boolean;
  source: 'yash-finance-live' | 'yash-finance-contract-snapshot' | 'unavailable';
  note: string;
  readOnlyOnlyNotice: string;
  currency: 'INR';
  totalBilled: number;
  totalPaid: number;
  totalDue: number;
  invoices: FeeLineItem[];
  receipts: FeeReceiptItem[];
};

export type LibraryBookIssue = {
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

export type StudentLibraryContractPayload = {
  available: boolean;
  source: 'saurabh-library-live' | 'saurabh-library-contract-snapshot' | 'unavailable';
  note: string;
  finePerDayInr: number;
  totalFineInr: number;
  books: LibraryBookIssue[];
};

export interface ExamContractProvider {
  getStudentExamSummary(studentId: string): Promise<StudentExamContractPayload>;
}

export interface FinanceContractProvider {
  getStudentFeeSummary(studentId: string): Promise<StudentFeeContractPayload>;
}

export interface LibraryContractProvider {
  getStudentLibrarySummary(studentId: string): Promise<StudentLibraryContractPayload>;
  reissueBook(studentId: string, issueId: string): Promise<LibraryBookIssue>;
}

let liveExamProvider: ExamContractProvider | null = null;
let liveFinanceProvider: FinanceContractProvider | null = null;
let liveLibraryProvider: LibraryContractProvider | null = null;

export function registerExamContractProvider(provider: ExamContractProvider) {
  liveExamProvider = provider;
}

export function registerFinanceContractProvider(provider: FinanceContractProvider) {
  liveFinanceProvider = provider;
}

export function registerLibraryContractProvider(provider: LibraryContractProvider) {
  liveLibraryProvider = provider;
}

export async function fetchStudentExamContract(studentId: string): Promise<StudentExamContractPayload> {
  if (liveExamProvider) return liveExamProvider.getStudentExamSummary(studentId);

  const db = mongoose.connection.db;
  if (db) {
    const snapshot = await db
      .collection<{
        studentId: string;
        upcomingExams?: UpcomingExamItem[];
        publishedResults?: SemesterResultItem[];
        internalMarks?: InternalMarkDetail[];
      }>('student_exam_contract_snapshots')
      .findOne({ studentId: studentId.toUpperCase() });

    if (snapshot) {
      return {
        available: true,
        source: 'nishta-exam-contract-snapshot',
        note: 'Read-only examination schedule and published results loaded via the nishta-exam data contract.',
        collegeLabel: 'CampusOS Institute of Technology — Office of the Controller of Examinations',
        upcomingExams: snapshot.upcomingExams ?? [],
        publishedResults: snapshot.publishedResults ?? [],
        internalMarks: snapshot.internalMarks ?? [],
      };
    }
  }

  return {
    available: false,
    source: 'unavailable',
    note: 'Examination Portal (nishta-exam) has not published records for this student yet.',
    collegeLabel: 'CampusOS Institute of Technology — Office of the Controller of Examinations',
    upcomingExams: [],
    publishedResults: [],
    internalMarks: [],
  };
}

export async function fetchStudentFeeContract(studentId: string): Promise<StudentFeeContractPayload> {
  if (liveFinanceProvider) return liveFinanceProvider.getStudentFeeSummary(studentId);

  const db = mongoose.connection.db;
  if (db) {
    const snapshot = await db
      .collection<{
        studentId: string;
        totalBilled?: number;
        totalPaid?: number;
        totalDue?: number;
        invoices?: FeeLineItem[];
        receipts?: FeeReceiptItem[];
      }>('student_finance_contract_snapshots')
      .findOne({ studentId: studentId.toUpperCase() });

    if (snapshot) {
      return {
        available: true,
        source: 'yash-finance-contract-snapshot',
        note: 'Read-only fee ledger and receipts loaded via the yash-finance data contract.',
        readOnlyOnlyNotice: 'Online fee payments are disabled (Finance gateway integration is pending approval). Contact the Accounts Office for payments.',
        currency: 'INR',
        totalBilled: snapshot.totalBilled ?? 0,
        totalPaid: snapshot.totalPaid ?? 0,
        totalDue: snapshot.totalDue ?? 0,
        invoices: snapshot.invoices ?? [],
        receipts: snapshot.receipts ?? [],
      };
    }
  }

  return {
    available: false,
    source: 'unavailable',
    note: 'Finance Portal (yash-finance) has not published a fee ledger for this student yet.',
    readOnlyOnlyNotice: 'Online fee payments are disabled (Finance gateway integration is pending approval). Contact the Accounts Office for payments.',
    currency: 'INR',
    totalBilled: 0,
    totalPaid: 0,
    totalDue: 0,
    invoices: [],
    receipts: [],
  };
}

const FINE_PER_DAY_INR = 10;

function hydrateLibraryBook(raw: {
  issueId: string;
  isbn: string;
  bookTitle: string;
  author: string;
  issuedAt: string;
  dueDate: string;
  reissueCount: number;
  maxReissues: number;
  status?: 'ISSUED' | 'OVERDUE' | 'RETURNED';
}): LibraryBookIssue {
  const nowMs = Date.now();
  const dueMs = new Date(raw.dueDate).getTime();
  const isReturned = raw.status === 'RETURNED';
  const overdueDays = !isReturned && nowMs > dueMs ? Math.ceil((nowMs - dueMs) / (24 * 60 * 60 * 1000)) : 0;
  const fineAmount = overdueDays * FINE_PER_DAY_INR;
  const status: LibraryBookIssue['status'] = isReturned ? 'RETURNED' : overdueDays > 0 ? 'OVERDUE' : 'ISSUED';
  const canReissueOnline = status === 'ISSUED' && raw.reissueCount < raw.maxReissues;

  return {
    issueId: raw.issueId,
    isbn: raw.isbn,
    bookTitle: raw.bookTitle,
    author: raw.author,
    issuedAt: raw.issuedAt,
    dueDate: raw.dueDate,
    reissueCount: raw.reissueCount,
    maxReissues: raw.maxReissues,
    overdueDays,
    fineAmount,
    status,
    canReissueOnline,
  };
}

export async function fetchStudentLibraryContract(studentId: string): Promise<StudentLibraryContractPayload> {
  if (liveLibraryProvider) return liveLibraryProvider.getStudentLibrarySummary(studentId);

  const db = mongoose.connection.db;
  if (db) {
    const snapshot = await db
      .collection<{
        studentId: string;
        books?: Array<{
          issueId: string;
          isbn: string;
          bookTitle: string;
          author: string;
          issuedAt: string;
          dueDate: string;
          reissueCount: number;
          maxReissues: number;
          status?: 'ISSUED' | 'OVERDUE' | 'RETURNED';
        }>;
      }>('student_library_contract_snapshots')
      .findOne({ studentId: studentId.toUpperCase() });

    if (snapshot) {
      const books = (snapshot.books ?? []).map(hydrateLibraryBook);
      return {
        available: true,
        source: 'saurabh-library-contract-snapshot',
        note: 'Book circulation, reissue dates, and overdue fines synced via the saurabh-library data contract.',
        finePerDayInr: FINE_PER_DAY_INR,
        totalFineInr: books.reduce((sum, b) => sum + b.fineAmount, 0),
        books,
      };
    }
  }

  return {
    available: false,
    source: 'unavailable',
    note: 'Library Portal (saurabh-library) has not recorded any issued books for this student.',
    finePerDayInr: FINE_PER_DAY_INR,
    totalFineInr: 0,
    books: [],
  };
}

export async function requestStudentBookReissue(
  studentId: string,
  issueId: string,
): Promise<{ ok: true; book: LibraryBookIssue } | { ok: false; status: number; error: string }> {
  if (liveLibraryProvider) {
    const book = await liveLibraryProvider.reissueBook(studentId, issueId);
    return { ok: true, book };
  }

  const db = mongoose.connection.db;
  if (!db) return { ok: false, status: 503, error: 'Database unavailable.' };

  const collection = db.collection<{
    studentId: string;
    books: Array<{
      issueId: string;
      isbn: string;
      bookTitle: string;
      author: string;
      issuedAt: string;
      dueDate: string;
      reissueCount: number;
      maxReissues: number;
      status?: 'ISSUED' | 'OVERDUE' | 'RETURNED';
    }>;
  }>('student_library_contract_snapshots');

  const snapshot = await collection.findOne({ studentId: studentId.toUpperCase() });
  const target = snapshot?.books.find((item) => item.issueId === issueId);
  if (!target) return { ok: false, status: 404, error: 'Issued book record not found.' };

  const hydrated = hydrateLibraryBook(target);
  if (hydrated.status === 'RETURNED') return { ok: false, status: 409, error: 'Returned books cannot be reissued.' };
  if (hydrated.overdueDays > 0) {
    return {
      ok: false,
      status: 409,
      error: `Book is overdue by ${hydrated.overdueDays} day(s) with ₹${hydrated.fineAmount} fine. Return or clear fine at the Library Desk.`,
    };
  }
  if (hydrated.reissueCount >= hydrated.maxReissues) {
    return { ok: false, status: 409, error: `Maximum online reissue limit (${hydrated.maxReissues}) reached for this book.` };
  }

  const nextDue = new Date(new Date(target.dueDate).getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const nextReissueCount = target.reissueCount + 1;

  await collection.updateOne(
    { studentId: studentId.toUpperCase(), 'books.issueId': issueId },
    {
      $set: {
        'books.$.dueDate': nextDue,
        'books.$.reissueCount': nextReissueCount,
      },
    },
  );

  return {
    ok: true,
    book: hydrateLibraryBook({
      ...target,
      dueDate: nextDue,
      reissueCount: nextReissueCount,
    }),
  };
}
