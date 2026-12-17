import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { User, type UserRole } from '../../database/models/User.js';
import { AttendanceRecord } from '../../../dev-student/database/models/AttendanceRecord.js';
import { CourseOffering } from '../../../dev-student/database/models/CourseOffering.js';
import { GatepassRequest } from '../../../dev-student/database/models/GatepassRequest.js';
import { StudentAssignment } from '../../../dev-student/database/models/StudentAssignment.js';
import { StudentEnrollment } from '../../../dev-student/database/models/StudentEnrollment.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import { TimetableSlot } from '../../../dev-student/database/models/TimetableSlot.js';
import { BookIssue } from '../../../saurabh-library/database/models/BookIssue.js';
import { DepartmentLibrarian } from '../../../saurabh-library/database/models/DepartmentLibrarian.js';
import { LibraryBook } from '../../../saurabh-library/database/models/LibraryBook.js';
import { LibraryPolicy } from '../../../saurabh-library/database/models/LibraryPolicy.js';
import { AcademicSemester } from '../../../nishta-exam/database/models/AcademicSemester.js';
import { AdmitCard } from '../../../nishta-exam/database/models/AdmitCard.js';
import { ExamFacultyAssignment } from '../../../nishta-exam/database/models/ExamFacultyAssignment.js';
import { Examination } from '../../../nishta-exam/database/models/Examination.js';
import { ExamMark } from '../../../nishta-exam/database/models/ExamMark.js';
import { ExamRegistration } from '../../../nishta-exam/database/models/ExamRegistration.js';
import { ExamResult } from '../../../nishta-exam/database/models/ExamResult.js';
import { ExamSubject } from '../../../nishta-exam/database/models/ExamSubject.js';
import { ExamTimetable } from '../../../nishta-exam/database/models/ExamTimetable.js';
import { computeMarkMetrics, computeSgpa, roundTwo } from '../../../nishta-exam/backend/src/examHelpers.js';
import { Invoice, Structure } from '../../../yash-finance/database/models.js';

type DeptConfig = {
  code: 'CSE' | 'BCA' | 'BBA';
  name: string;
  description: string;
  program: string;
  semester: number;
  admissionBatch: string;
  tuitionCode: string;
  classes: Array<{ classId: string; count: number; mentorName: string }>;
  courses: Array<{ code: string; title: string; facultyName: string; credits: number; hasPractical: boolean }>;
  books: Array<{ code: string; title: string; author: string; category: string; shelfCode: string }>;
};

const FIRST_NAMES = [
  'Aarav', 'Diya', 'Kabir', 'Ananya', 'Vihaan', 'Ishita', 'Rohan', 'Meera', 'Aditya', 'Sanya',
  'Arjun', 'Kavya', 'Dev', 'Nisha', 'Riya', 'Pranav', 'Sneha', 'Karan', 'Pooja', 'Siddharth',
  'Tanvi', 'Harsh', 'Nikita', 'Yash', 'Aditi',
];
const LAST_NAMES = [
  'Sharma', 'Verma', 'Nair', 'Gupta', 'Mehta', 'Iyer', 'Yadav', 'Kulkarni', 'Malhotra', 'Rao',
  'Chauhan', 'Bansal', 'Joshi', 'Patel', 'Saxena', 'Mishra', 'Kapoor', 'Tiwari', 'Reddy', 'Singh',
];
const GUARDIAN_PREFIXES = ['Rajesh', 'Sunita', 'Mukesh', 'Rekha', 'Suresh', 'Anita', 'Mahesh', 'Kavita', 'Dinesh', 'Vandana'];

const DEPARTMENT_CONFIGS: DeptConfig[] = [
  {
    code: 'CSE',
    name: 'Computer Science & Engineering',
    description: 'Undergraduate engineering department covering core computing and software systems.',
    program: 'B.Tech CSE',
    semester: 5,
    admissionBatch: '2024-2028',
    tuitionCode: 'DEMO50-TUITION-S5',
    classes: [
      { classId: 'CSE-5A', count: 10, mentorName: 'Prof. Ananya Verma' },
      { classId: 'CSE-5B', count: 10, mentorName: 'Dr. Rohit Kulkarni' },
    ],
    courses: [
      { code: 'CSE501', title: 'Database Systems', facultyName: 'Dr. Kavita Rao', credits: 4, hasPractical: true },
      { code: 'CSE502', title: 'Operating Systems', facultyName: 'Prof. Vikram Menon', credits: 4, hasPractical: false },
      { code: 'CSE503', title: 'Computer Networks', facultyName: 'Dr. Rohit Kulkarni', credits: 3, hasPractical: false },
    ],
    books: [
      { code: 'CSE-BK-001', title: 'Database System Concepts', author: 'Silberschatz, Korth', category: 'Databases', shelfCode: 'A-101' },
      { code: 'CSE-BK-002', title: 'Operating System Concepts', author: 'Abraham Silberschatz', category: 'Systems', shelfCode: 'A-102' },
      { code: 'CSE-BK-003', title: 'Computer Networking: A Top-Down Approach', author: 'Kurose & Ross', category: 'Networks', shelfCode: 'A-103' },
      { code: 'CSE-BK-004', title: 'Designing Data-Intensive Applications', author: 'Martin Kleppmann', category: 'Architecture', shelfCode: 'A-104' },
    ],
  },
  {
    code: 'BCA',
    name: 'Bachelor of Computer Applications',
    description: 'Applied computing program focusing on full-stack development and enterprise software.',
    program: 'BCA',
    semester: 3,
    admissionBatch: '2025-2028',
    tuitionCode: 'DEMO50-TUITION-S3',
    classes: [
      { classId: 'BCA-3A', count: 10, mentorName: 'Prof. Neha Kapoor' },
      { classId: 'BCA-3B', count: 5, mentorName: 'Prof. Aman Khanna' },
    ],
    courses: [
      { code: 'BCA301', title: 'Object-Oriented Java', facultyName: 'Prof. Neha Kapoor', credits: 4, hasPractical: true },
      { code: 'BCA302', title: 'Web Application Design', facultyName: 'Prof. Aman Khanna', credits: 4, hasPractical: true },
      { code: 'BCA303', title: 'Data Structures & Algorithms', facultyName: 'Dr. Rajeev Bansal', credits: 4, hasPractical: false },
    ],
    books: [
      { code: 'BCA-BK-001', title: 'Effective Java', author: 'Joshua Bloch', category: 'Programming', shelfCode: 'B-201' },
      { code: 'BCA-BK-002', title: 'Eloquent JavaScript', author: 'Marijn Haverbeke', category: 'Web', shelfCode: 'B-202' },
      { code: 'BCA-BK-003', title: 'Introduction to Algorithms', author: 'Cormen et al.', category: 'Algorithms', shelfCode: 'B-203' },
      { code: 'BCA-BK-004', title: 'Clean Code', author: 'Robert C. Martin', category: 'Software Craft', shelfCode: 'B-204' },
    ],
  },
  {
    code: 'BBA',
    name: 'Business Administration',
    description: 'Management studies program covering corporate finance, analytics, and organizational strategy.',
    program: 'BBA',
    semester: 3,
    admissionBatch: '2025-2028',
    tuitionCode: 'DEMO50-TUITION-S3',
    classes: [
      { classId: 'BBA-3A', count: 10, mentorName: 'Dr. Shalini Joshi' },
      { classId: 'BBA-3B', count: 5, mentorName: 'Prof. Deepak Malhotra' },
    ],
    courses: [
      { code: 'BBA301', title: 'Corporate Finance', facultyName: 'Dr. Shalini Joshi', credits: 4, hasPractical: false },
      { code: 'BBA302', title: 'Marketing Analytics', facultyName: 'Prof. Deepak Malhotra', credits: 3, hasPractical: false },
      { code: 'BBA303', title: 'Operations & Supply Chain', facultyName: 'Prof. Ritu Chauhan', credits: 4, hasPractical: false },
    ],
    books: [
      { code: 'BBA-BK-001', title: 'Principles of Corporate Finance', author: 'Brealey & Myers', category: 'Finance', shelfCode: 'C-301' },
      { code: 'BBA-BK-002', title: 'Marketing Management', author: 'Philip Kotler', category: 'Marketing', shelfCode: 'C-302' },
      { code: 'BBA-BK-003', title: 'Operations Management', author: 'Jay Heizer', category: 'Operations', shelfCode: 'C-303' },
      { code: 'BBA-BK-004', title: 'Zero to One', author: 'Peter Thiel', category: 'Strategy', shelfCode: 'C-304' },
    ],
  },
];

/**
 * Purpose: Populate process.env from local .env or apps/api/.env when running the seed script directly.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Mutates process.env for missing keys read from disk.
 */
function loadLocalEnvIfNeeded(): void {
  if (process.env.MONGODB_URI) return;
  for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), 'apps/api/.env'), resolve(process.cwd(), '../../.env')]) {
    if (!existsSync(candidate)) continue;
    for (const rawLine of readFileSync(candidate, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!(key in process.env)) process.env[key] = value;
    }
    break;
  }
}

/**
 * Purpose: Resolve a temporary non-hardcoded password for synthetic demo accounts.
 * Inputs: Optional SEED_DEMO_PASSWORD environment variable.
 * Outputs: Object containing password string and generated flag.
 * Side Effects: None.
 */
function resolveDemoPassword(): { password: string; generated: boolean } {
  const configured = process.env.SEED_DEMO_PASSWORD?.trim();
  if (configured) {
    if (configured.length < 12) throw new Error('SEED_DEMO_PASSWORD must be at least 12 characters.');
    return { password: configured, generated: false };
  }
  return { password: `${randomBytes(9).toString('base64url')}Aa1!`, generated: true };
}

/**
 * Purpose: Look up an active user by loginId or create them cleanly without altering pre-existing passwords.
 * Inputs: loginId, displayName, email, role assignments, password hash, and optional studentId.
 * Outputs: Mongoose User document.
 * Side Effects: Creates User in MongoDB if absent.
 */
async function ensureStaffUser(
  loginId: string,
  displayName: string,
  email: string,
  assignments: Array<{ role: UserRole; departmentId?: mongoose.Types.ObjectId; classId?: string }>,
  passwordHash: string,
) {
  const existing = await User.findOne({ loginId, deletedAt: null });
  if (existing) return existing;
  return User.create({
    loginId,
    displayName,
    email,
    passwordHash,
    status: 'active',
    mustChangePassword: false,
    assignments: assignments.map((entry) => ({ ...entry, permissions: [] })),
  });
}

/**
 * Purpose: Idempotently provision 50 synthetic students across Admin, Student, Library, Exam, and Finance portals.
 * Inputs: MONGODB_URI from environment or .env.
 * Outputs: Writes summary counts and login instructions to stdout.
 * Side Effects: Populates MongoDB collections across all 5 operational portals and writes an Admin AuditLog entry.
 */
async function runSeed(): Promise<void> {
  loadLocalEnvIfNeeded();
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Synthetic 50-student demo seed cannot run when NODE_ENV=production.');
  }

  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('MONGODB_URI is required to run seed:50-students.');
  }

  const demoPassword = resolveDemoPassword();
  const passwordHash = await bcrypt.hash(demoPassword.password, 12);

  await mongoose.connect(mongoUri);
  try {
    const existingAdmin = await User.findOne({ 'assignments.role': 'IT_CELL_ADMIN', deletedAt: null });
    const actorUser = existingAdmin ?? await ensureStaffUser(
      'DEMO-ADMIN-01',
      'Demo IT Cell Admin',
      'demo.admin@campus.local',
      [{ role: 'IT_CELL_ADMIN' }],
      passwordHash,
    );
    const examAdmin = await ensureStaffUser(
      'EXA-DEMO-01',
      'Dr. Meera Kulkarni (Exam Controller)',
      'exa.demo@campus.local',
      [{ role: 'EXAM_ADMIN' }],
      passwordHash,
    );

    const academicYear = '2026-27';
    const dayMs = 24 * 60 * 60 * 1000;
    const nowMs = Date.now();

    const feeStructures = [
      { code: 'DEMO50-TUITION-S5', title: 'B.Tech Sem V Tuition Fee', semester: 5, grossPaise: 4800000, dueDate: '2027-01-20' },
      { code: 'DEMO50-TUITION-S3', title: 'UG Sem III Tuition Fee', semester: 3, grossPaise: 3200000, dueDate: '2027-01-20' },
      { code: 'DEMO50-EXAM-2026', title: 'End-Term Examination Fee', semester: 5, grossPaise: 250000, dueDate: '2027-01-10' },
      { code: 'DEMO50-LAB-2026', title: 'Computing & Library Resource Fee', semester: 3, grossPaise: 180000, dueDate: '2027-01-15' },
    ];
    for (const s of feeStructures) {
      await Structure.updateOne(
        { code: s.code },
        { $setOnInsert: { ...s, createdBy: actorUser.loginId } },
        { upsert: true },
      );
    }

    let globalStudentSeq = 0;

    for (const deptCfg of DEPARTMENT_CONFIGS) {
      const dept = await Department.findOneAndUpdate(
        { code: deptCfg.code, deletedAt: null },
        {
          $setOnInsert: {
            code: deptCfg.code,
            name: deptCfg.name,
            description: deptCfg.description,
            status: 'active',
          },
        },
        { upsert: true, new: true },
      );

      const facultyUser = await ensureStaffUser(
        `FAC-${deptCfg.code}-DEMO`,
        `${deptCfg.courses[0].facultyName}`,
        `fac.${deptCfg.code.toLowerCase()}.demo@campus.local`,
        [{ role: 'FACULTY', departmentId: dept._id }],
        passwordHash,
      );

      const existingLibrarian = await DepartmentLibrarian.findOne({ departmentId: dept._id, status: 'active', deletedAt: null });
      if (!existingLibrarian) {
        await DepartmentLibrarian.create({
          departmentId: dept._id,
          userId: facultyUser._id,
          assignedBy: actorUser._id,
          status: 'active',
        });
      }

      await LibraryPolicy.updateOne(
        { departmentId: dept._id },
        {
          $setOnInsert: {
            departmentId: dept._id,
            studentMaxIssues: 5,
            facultyMaxIssues: 8,
            staffMaxIssues: 5,
            defaultLoanDays: 14,
            fineRatePerDay: 5,
            graceDays: 1,
            updatedBy: actorUser._id,
          },
        },
        { upsert: true },
      );

      const bookDocs = [];
      for (const b of deptCfg.books) {
        const bookDoc = await LibraryBook.findOneAndUpdate(
          { departmentId: dept._id, accessionCode: b.code, deletedAt: null },
          {
            $setOnInsert: {
              departmentId: dept._id,
              accessionCode: b.code,
              isbn: `978-93-${b.code}`,
              title: b.title,
              author: b.author,
              category: b.category,
              publisher: 'Campus Academic Press',
              edition: '2026 Ed.',
              shelfCode: b.shelfCode,
              totalCopies: 30,
              availableCopies: 30,
              status: 'active',
              createdBy: actorUser._id,
              updatedBy: actorUser._id,
            },
          },
          { upsert: true, new: true },
        );
        bookDocs.push(bookDoc);
      }

      const courseDocs: Array<{ _id: mongoose.Types.ObjectId; courseCode: string; title: string; classId: string }> = [];
      for (const c of deptCfg.courses) {
        for (const cls of deptCfg.classes) {
          const courseDoc = await CourseOffering.findOneAndUpdate(
            { courseCode: c.code, classId: cls.classId, semester: deptCfg.semester },
            {
              $setOnInsert: {
                departmentId: dept._id,
                courseCode: c.code,
                title: c.title,
                credits: c.credits,
                facultyName: c.facultyName,
                classId: cls.classId,
                semester: deptCfg.semester,
                syllabusUrl: `https://example.test/syllabus/${c.code.toLowerCase()}`,
                materials: [
                  { title: `${c.title} Lecture Notes`, url: `https://example.test/materials/${c.code.toLowerCase()}`, kind: 'notes' },
                ],
                deletedAt: null,
              },
            },
            { upsert: true, new: true },
          );
          if (!courseDocs.some((existing) => existing.courseCode === courseDoc.courseCode && existing.classId === courseDoc.classId)) {
            courseDocs.push(courseDoc);
          }

          await StudentAssignment.findOneAndUpdate(
            { courseCode: c.code, classId: cls.classId, semester: deptCfg.semester, title: `${c.code} Unit Evaluation` },
            {
              $setOnInsert: {
                courseOfferingId: courseDoc._id,
                courseCode: c.code,
                courseTitle: c.title,
                classId: cls.classId,
                semester: deptCfg.semester,
                title: `${c.code} Unit Evaluation`,
                description: `Submit practical problem set and case notes for ${c.title}.`,
                dueDate: new Date(nowMs + 7 * dayMs),
                maxMarks: 25,
                resourceUrl: `https://example.test/assignments/${c.code.toLowerCase()}`,
                materials: [],
                deletedAt: null,
              },
            },
            { upsert: true },
          );
        }
      }

      for (const cls of deptCfg.classes) {
        const classSlots = [
          { dayOfWeek: 'MON', startTime: '09:00', endTime: '10:00', cIdx: 0, room: `${deptCfg.code}-101`, slotType: 'lecture' },
          { dayOfWeek: 'TUE', startTime: '10:15', endTime: '11:15', cIdx: 1, room: `${deptCfg.code}-102`, slotType: 'lecture' },
          { dayOfWeek: 'WED', startTime: '11:30', endTime: '12:30', cIdx: 2, room: `${deptCfg.code}-103`, slotType: 'tutorial' },
          { dayOfWeek: 'THU', startTime: '14:00', endTime: '15:00', cIdx: 0, room: `${deptCfg.code}-LAB`, slotType: 'lab' },
        ] as const;

        for (const slot of classSlots) {
          const courseMeta = deptCfg.courses[slot.cIdx];
          await TimetableSlot.findOneAndUpdate(
            { classId: cls.classId, semester: deptCfg.semester, dayOfWeek: slot.dayOfWeek, startTime: slot.startTime },
            {
              $setOnInsert: {
                classId: cls.classId,
                semester: deptCfg.semester,
                dayOfWeek: slot.dayOfWeek,
                startTime: slot.startTime,
                endTime: slot.endTime,
                courseCode: courseMeta.code,
                courseTitle: courseMeta.title,
                facultyName: courseMeta.facultyName,
                room: slot.room,
                slotType: slot.slotType,
              },
            },
            { upsert: true },
          );
        }
      }

      const semesterDoc = await AcademicSemester.findOneAndUpdate(
        { code: `2026-27-SEM${deptCfg.semester}-${deptCfg.code}`, deletedAt: null },
        {
          $setOnInsert: {
            code: `2026-27-SEM${deptCfg.semester}-${deptCfg.code}`,
            title: `${deptCfg.program} Semester ${deptCfg.semester} (2026-27)`,
            semesterNumber: deptCfg.semester,
            academicYear,
            departmentId: dept._id,
            status: 'ACTIVE',
          },
        },
        { upsert: true, new: true },
      );

      const examSubjects = [];
      for (const c of deptCfg.courses) {
        const examSub = await ExamSubject.findOneAndUpdate(
          { subjectCode: c.code, departmentId: dept._id, semester: deptCfg.semester, deletedAt: null },
          {
            $setOnInsert: {
              subjectCode: c.code,
              title: c.title,
              departmentId: dept._id,
              semester: deptCfg.semester,
              credits: c.credits,
              maxInternalMarks: 30,
              maxExternalMarks: 70,
              maxPracticalMarks: c.hasPractical ? 25 : 0,
              hasPractical: c.hasPractical,
              passingPercentage: 40,
            },
          },
          { upsert: true, new: true },
        );
        examSubjects.push(examSub);

        await ExamFacultyAssignment.findOneAndUpdate(
          { facultyUserId: facultyUser._id, subjectId: examSub._id, academicYear, roleType: 'EXAMINER', deletedAt: null },
          {
            $setOnInsert: {
              facultyLoginId: facultyUser.loginId,
              facultyName: facultyUser.displayName,
              departmentId: dept._id,
              semester: deptCfg.semester,
              assignedBy: examAdmin._id,
            },
          },
          { upsert: true },
        );
      }

      const completedExam = await Examination.findOneAndUpdate(
        { examCode: `MID-2026-${deptCfg.code}`, deletedAt: null },
        {
          $setOnInsert: {
            examCode: `MID-2026-${deptCfg.code}`,
            title: `${deptCfg.program} Sem ${deptCfg.semester} Mid-Term Exam`,
            academicYear,
            semester: deptCfg.semester,
            semesterId: semesterDoc._id,
            departmentId: dept._id,
            examType: 'MID_TERM',
            subjectIds: examSubjects.map((s) => s._id),
            startDate: new Date('2026-10-12T09:30:00Z'),
            endDate: new Date('2026-10-16T12:30:00Z'),
            durationMinutes: 120,
            status: 'COMPLETED',
            createdBy: examAdmin._id,
          },
        },
        { upsert: true, new: true },
      );

      const scheduledExam = await Examination.findOneAndUpdate(
        { examCode: `END-2026-${deptCfg.code}`, deletedAt: null },
        {
          $setOnInsert: {
            examCode: `END-2026-${deptCfg.code}`,
            title: `${deptCfg.program} Sem ${deptCfg.semester} End-Term Exam`,
            academicYear,
            semester: deptCfg.semester,
            semesterId: semesterDoc._id,
            departmentId: dept._id,
            examType: 'END_TERM',
            subjectIds: examSubjects.map((s) => s._id),
            startDate: new Date('2026-12-23T09:30:00Z'),
            endDate: new Date('2026-12-29T12:30:00Z'),
            durationMinutes: 180,
            instructions: 'Bring printed Admit Card and College ID.',
            status: 'SCHEDULED',
            createdBy: examAdmin._id,
          },
        },
        { upsert: true, new: true },
      );

      const slotDates = ['2026-12-23', '2026-12-26', '2026-12-29'];
      const timetableEntries = [];
      for (let sIdx = 0; sIdx < examSubjects.length; sIdx++) {
        const subj = examSubjects[sIdx];
        const tt = await ExamTimetable.findOneAndUpdate(
          { examinationId: scheduledExam._id, subjectId: subj._id, deletedAt: null },
          {
            $setOnInsert: {
              subjectCode: subj.subjectCode,
              subjectTitle: subj.title,
              departmentId: dept._id,
              semester: deptCfg.semester,
              examDate: new Date(`${slotDates[sIdx]}T00:00:00Z`),
              startTime: '10:00',
              endTime: '13:00',
              durationMinutes: 180,
              roomNumber: `${deptCfg.code}-HALL-0${sIdx + 1}`,
              seatCapacity: 60,
              invigilatorName: facultyUser.displayName,
              isPublished: true,
              publishedAt: new Date(),
              publishedBy: examAdmin._id,
            },
          },
          { upsert: true, new: true },
        );
        timetableEntries.push({
          subjectCode: tt.subjectCode,
          subjectTitle: tt.subjectTitle,
          examDate: tt.examDate,
          startTime: tt.startTime,
          endTime: tt.endTime,
          roomNumber: tt.roomNumber,
        });
      }

      for (const cls of deptCfg.classes) {
        for (let cNum = 0; cNum < cls.count; cNum++) {
          globalStudentSeq += 1;
          const idx = globalStudentSeq;
          const padded = String(idx).padStart(3, '0');
          const studentId = `STU-DEMO-${padded}`;
          const loginId = `STU26DEMO${padded}`;
          const rollNumber = `26DEMO${padded}`;
          const firstName = FIRST_NAMES[(idx - 1) % FIRST_NAMES.length];
          const lastName = LAST_NAMES[((idx - 1) * 3) % LAST_NAMES.length];
          const fullName = `${firstName} ${lastName} (Synthetic)`;
          const collegeEmail = `${loginId.toLowerCase()}@campus.local`;
          const guardianFirst = GUARDIAN_PREFIXES[(idx - 1) % GUARDIAN_PREFIXES.length];
          const guardianContactName = `${guardianFirst} ${lastName} (Synthetic)`;
          const phone = `+91 98100 ${String(10000 + idx).slice(-5)}`;
          const guardianPhone = `+91 98200 ${String(20000 + idx).slice(-5)}`;
          const alternateEmail = `student.${padded}.synthetic@example.test`;
          const currentAddress = `Sector ${((idx % 12) + 1)}, House ${100 + idx}, Demo Campus City`;

          let studentUser = await User.findOne({
            $or: [{ studentId }, { loginId }],
            deletedAt: null,
          });
          if (!studentUser) {
            studentUser = await User.create({
              loginId,
              displayName: fullName,
              email: collegeEmail,
              studentId,
              passwordHash,
              status: 'active',
              mustChangePassword: false,
              assignments: [{
                role: 'STUDENT',
                departmentId: dept._id,
                classId: cls.classId,
                permissions: [],
              }],
            });
          }

          await StudentProfile.findOneAndUpdate(
            { studentId, deletedAt: null },
            {
              $setOnInsert: {
                studentId,
                userId: studentUser._id,
                rollNumber,
                fullName,
                departmentId: dept._id,
                departmentCode: dept.code,
                departmentName: dept.name,
                classId: cls.classId,
                semester: deptCfg.semester,
                academicYear,
                admissionBatch: deptCfg.admissionBatch,
                program: deptCfg.program,
                mentorName: cls.mentorName,
                collegeEmail,
                phone,
                alternateEmail,
                guardianContactName,
                guardianPhone,
                currentAddress,
                status: 'active',
                deletedAt: null,
              },
            },
            { upsert: true },
          );

          const classCourses = courseDocs.filter((doc) => doc.classId === cls.classId);
          for (let cIdx = 0; cIdx < classCourses.length; cIdx++) {
            const course = classCourses[cIdx];
            await StudentEnrollment.findOneAndUpdate(
              { studentId, courseOfferingId: course._id },
              {
                $setOnInsert: {
                  studentId,
                  courseOfferingId: course._id,
                  courseCode: course.courseCode,
                  semester: deptCfg.semester,
                  status: 'enrolled',
                  deletedAt: null,
                },
              },
              { upsert: true },
            );

            const totalClasses = 28;
            const attendedClasses = Math.min(27, Math.max(19, 20 + ((idx + cIdx * 2) % 8)));
            await AttendanceRecord.findOneAndUpdate(
              { studentId, courseCode: course.courseCode, semester: deptCfg.semester },
              {
                $setOnInsert: {
                  studentId,
                  courseOfferingId: course._id,
                  courseCode: course.courseCode,
                  courseTitle: course.title,
                  semester: deptCfg.semester,
                  academicYear,
                  totalClasses,
                  attendedClasses,
                  monthlyStats: [
                    { month: '2026-12', label: 'Dec 2026', totalClasses: 10, attendedClasses: Math.min(10, Math.max(6, attendedClasses - 16)) },
                    { month: '2026-11', label: 'Nov 2026', totalClasses: 18, attendedClasses: Math.min(18, attendedClasses - 8) },
                  ],
                  recentLogs: [
                    { date: new Date(nowMs - dayMs), status: 'present', topic: `${course.courseCode} Core Lecture` },
                    { date: new Date(nowMs - 3 * dayMs), status: idx % 5 === 0 ? 'absent' : 'present', topic: `${course.courseCode} Tutorial` },
                  ],
                  deletedAt: null,
                },
              },
              { upsert: true },
            );
          }

          if (idx <= 8) {
            await GatepassRequest.findOneAndUpdate(
              { studentId, destination: `Home Town Visit #${idx}`, deletedAt: null },
              {
                $setOnInsert: {
                  studentId,
                  passType: idx % 2 === 0 ? 'weekend' : 'day_out',
                  destination: `Home Town Visit #${idx}`,
                  reason: 'Family function and medical checkup.',
                  outDate: new Date(nowMs + 2 * dayMs),
                  returnDate: new Date(nowMs + 3 * dayMs),
                  status: idx <= 4 ? 'pending' : 'approved',
                  remarks: idx <= 4 ? '' : 'Approved by class mentor.',
                },
              },
              { upsert: true },
            );
          }

          // Library issue for each student (mix of issued, returned, and overdue w/ fine)
          const issueCode = `ISS-DEMO-${padded}`;
          const existingIssue = await BookIssue.findOne({ issueCode, deletedAt: null }).lean();
          if (!existingIssue) {
            const bookDoc = bookDocs[(idx - 1) % bookDocs.length];
            const isOverdue = idx % 5 === 0;
            const isReturned = !isOverdue && idx % 4 === 0;
            const dueAt = isOverdue ? new Date(nowMs - 6 * dayMs) : new Date(nowMs + 10 * dayMs);
            const issuedAt = new Date(dueAt.getTime() - 14 * dayMs);

            await BookIssue.create({
              issueCode,
              departmentId: dept._id,
              bookId: bookDoc._id,
              borrowerUserId: studentUser._id,
              borrowerLoginId: studentUser.loginId,
              borrowerStudentId: studentId,
              borrowerDepartmentId: dept._id,
              issuedByUserId: facultyUser._id,
              returnedToUserId: isReturned ? facultyUser._id : null,
              issuedAt,
              dueAt,
              returnedAt: isReturned ? new Date(nowMs - dayMs) : null,
              renewCount: 0,
              status: isReturned ? 'returned' : 'issued',
              fineRatePerDay: 5,
              overdueDays: isOverdue ? 6 : 0,
              fineAmount: isOverdue ? 30 : 0,
              fineStatus: isOverdue ? 'pending' : 'none',
              fineNote: isOverdue ? 'Auto-accrued demo overdue charge' : '',
              notes: 'Synthetic demo library circulation record.',
            });

            if (!isReturned) {
              await LibraryBook.updateOne(
                { _id: bookDoc._id, availableCopies: { $gt: 0 } },
                { $inc: { availableCopies: -1 } },
              );
            }
          }

          // Exam registrations, admit card, marks, and results for all 50 students
          for (const examDoc of [scheduledExam, completedExam]) {
            const reg = await ExamRegistration.findOneAndUpdate(
              { examinationId: examDoc._id, studentId, deletedAt: null },
              {
                $setOnInsert: {
                  rollNumber,
                  studentName: fullName,
                  departmentId: dept._id,
                  classId: cls.classId,
                  semester: deptCfg.semester,
                  subjectIds: examSubjects.map((s) => s._id),
                  eligibilityStatus: 'ELIGIBLE',
                  registrationStatus: 'REGISTERED',
                  registeredBy: examAdmin._id,
                },
              },
              { upsert: true, new: true },
            );

            if (examDoc.examCode.startsWith('END-')) {
              await AdmitCard.findOneAndUpdate(
                { examinationId: examDoc._id, studentId, deletedAt: null },
                {
                  $setOnInsert: {
                    admitCardNumber: `AC-END26-${rollNumber}`,
                    registrationId: reg._id,
                    rollNumber,
                    studentName: fullName,
                    departmentId: dept._id,
                    departmentName: dept.name,
                    classId: cls.classId,
                    semester: deptCfg.semester,
                    examCenter: `Block ${deptCfg.code} — Main Examination Hall`,
                    entries: timetableEntries,
                    status: 'ISSUED',
                    issuedBy: examAdmin._id,
                  },
                },
                { upsert: true },
              );
            }
          }

          const isDemoFail = idx % 13 === 0;
          const subjectResults = [];
          for (let subIdx = 0; subIdx < examSubjects.length; subIdx++) {
            const subj = examSubjects[subIdx];
            const internal = isDemoFail && subIdx === 0 ? 10 : 20 + ((idx + subIdx * 2) % 9);
            const external = isDemoFail && subIdx === 0 ? 22 : 45 + ((idx * 3 + subIdx * 5) % 23);
            const practical = subj.hasPractical ? 18 + ((idx + subIdx) % 7) : 0;
            const metrics = computeMarkMetrics({
              internalMarks: internal,
              externalMarks: external,
              practicalMarks: practical,
              maxInternalMarks: subj.maxInternalMarks,
              maxExternalMarks: subj.maxExternalMarks,
              maxPracticalMarks: subj.maxPracticalMarks,
              passingPercentage: subj.passingPercentage,
              isAbsent: false,
            });

            await ExamMark.findOneAndUpdate(
              { examinationId: completedExam._id, subjectId: subj._id, studentId, deletedAt: null },
              {
                $setOnInsert: {
                  rollNumber,
                  studentName: fullName,
                  departmentId: dept._id,
                  semester: deptCfg.semester,
                  facultyUserId: facultyUser._id,
                  internalMarks: internal,
                  externalMarks: external,
                  practicalMarks: practical,
                  totalMarks: metrics.totalMarks,
                  maxTotalMarks: metrics.maxTotalMarks,
                  percentage: metrics.percentage,
                  grade: metrics.grade,
                  gradePoints: metrics.gradePoints,
                  passed: metrics.passed,
                  isAbsent: false,
                  approvalStatus: 'PUBLISHED',
                  submittedAt: new Date(),
                  approvedBy: actorUser._id,
                  approvedAt: new Date(),
                },
              },
              { upsert: true },
            );

            subjectResults.push({
              subjectId: subj._id,
              subjectCode: subj.subjectCode,
              subjectTitle: subj.title,
              credits: subj.credits,
              internalMarks: internal,
              externalMarks: external,
              practicalMarks: practical,
              totalMarks: metrics.totalMarks,
              maxMarks: metrics.maxTotalMarks,
              percentage: metrics.percentage,
              grade: metrics.grade,
              gradePoints: metrics.gradePoints,
              status: metrics.passed ? ('PASS' as const) : ('FAIL' as const),
            });
          }

          const totalObtained = roundTwo(subjectResults.reduce((acc, row) => acc + row.totalMarks, 0));
          const totalMax = subjectResults.reduce((acc, row) => acc + row.maxMarks, 0);
          const percentage = roundTwo((totalObtained / totalMax) * 100);
          const sgpa = computeSgpa(subjectResults.map((row) => ({ credits: row.credits, gradePoints: row.gradePoints })));
          const allPassed = subjectResults.every((row) => row.status === 'PASS');

          await ExamResult.findOneAndUpdate(
            { examinationId: completedExam._id, studentId, deletedAt: null },
            {
              $setOnInsert: {
                rollNumber,
                studentName: fullName,
                departmentId: dept._id,
                classId: cls.classId,
                semester: deptCfg.semester,
                academicYear,
                subjectResults,
                totalObtained,
                totalMax,
                percentage,
                sgpa,
                cgpa: sgpa,
                resultStatus: allPassed ? 'PASS' : 'COMPARTMENT',
                isPublished: true,
                publishedAt: new Date(),
                publishedBy: examAdmin._id,
              },
            },
            { upsert: true },
          );

          // Finance invoices for all 50 students (Tuition + Exam fee)
          const tuitionFee = feeStructures.find((f) => f.code === deptCfg.tuitionCode)!;
          const scholarshipPaise = idx % 6 === 0 ? 500000 : 0;
          const tuitionPayable = tuitionFee.grossPaise - scholarshipPaise;
          const tuitionPaid = idx % 5 === 0 ? 0 : idx % 3 === 0 ? Math.floor(tuitionPayable / 2) : tuitionPayable;

          const existingTuition = await Invoice.findOne({ studentId, code: tuitionFee.code, voidedAt: null }).lean();
          if (!existingTuition) {
            await Invoice.create({
              invoiceNo: `FIN-TUI-${padded}`,
              studentId,
              code: tuitionFee.code,
              title: tuitionFee.title,
              semester: deptCfg.semester,
              dueDate: tuitionFee.dueDate,
              grossPaise: tuitionFee.grossPaise,
              scholarshipPaise,
              scholarship: scholarshipPaise ? 'Merit Aid (Synthetic)' : undefined,
              createdBy: actorUser.loginId,
              receipts: tuitionPaid > 0 ? [{
                receiptNo: `RCPT-TUI-${padded}`,
                issuedAt: '2026-12-10T10:00:00Z',
                amountPaise: tuitionPaid,
                mode: idx % 2 === 0 ? 'UPI' : 'NEFT',
                remarks: 'Synthetic demo tuition payment',
              }] : [],
            });
          }

          const examFeeCode = 'DEMO50-EXAM-2026';
          const existingExamFee = await Invoice.findOne({ studentId, code: examFeeCode, voidedAt: null }).lean();
          if (!existingExamFee) {
            const examFeePaid = idx % 4 === 0 ? 0 : 250000;
            await Invoice.create({
              invoiceNo: `FIN-EXM-${padded}`,
              studentId,
              code: examFeeCode,
              title: 'End-Term Examination Fee',
              semester: deptCfg.semester,
              dueDate: '2027-01-10',
              grossPaise: 250000,
              scholarshipPaise: 0,
              createdBy: actorUser.loginId,
              receipts: examFeePaid > 0 ? [{
                receiptNo: `RCPT-EXM-${padded}`,
                issuedAt: '2026-12-12T11:30:00Z',
                amountPaise: examFeePaid,
                mode: 'Card',
                remarks: 'Synthetic demo exam fee payment',
              }] : [],
            });
          }
        }
      }
    }

    await AuditLog.create({
      action: 'DEMO_STUDENTS_SEEDED',
      actorId: actorUser._id,
      actorLabel: actorUser.loginId,
      targetLabel: '50-STUDENT-COHORT',
      summary: 'Seeded 50 synthetic students across Admin, Student, Library, Exam, and Finance portals.',
      metadata: { count: globalStudentSeq, studentRange: 'STU-DEMO-001..STU-DEMO-050' },
    });

    console.log(`Seeded ${globalStudentSeq} students (STU-DEMO-001..STU-DEMO-${String(globalStudentSeq).padStart(3, '0')}) across Admin, Student, Library, Exam, and Finance portals.`);
    console.log('Sample Student Login IDs: STU26DEMO001, STU26DEMO021 (BCA), STU26DEMO036 (BBA)');
    console.log('Sample Library Librarian Login IDs: FAC-CSE-DEMO, FAC-BCA-DEMO, FAC-BBA-DEMO | Exam Admin: EXA-DEMO-01');
    if (demoPassword.generated) {
      console.log(`Generated shared temporary password for newly created demo accounts: ${demoPassword.password}`);
    } else {
      console.log('Used password from SEED_DEMO_PASSWORD for newly created demo accounts.');
    }
  } finally {
    await mongoose.disconnect();
  }
}

void runSeed().catch((error) => {
  console.error('Failed to seed 50 demo students:', error instanceof Error ? error.message : error);
  process.exit(1);
});
