import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { AcademicHoliday } from '../../database/models/AcademicHoliday.js';
import { AssignmentSubmission } from '../../database/models/AssignmentSubmission.js';
import { AttendanceRecord } from '../../database/models/AttendanceRecord.js';
import { CourseOffering } from '../../database/models/CourseOffering.js';
import { ExamServiceRequest } from '../../database/models/ExamServiceRequest.js';
import { GatepassRequest } from '../../database/models/GatepassRequest.js';
import { PlacementApplication } from '../../database/models/PlacementApplication.js';
import { PlacementDrive } from '../../database/models/PlacementDrive.js';
import { ProfileChangeRequest } from '../../database/models/ProfileChangeRequest.js';
import { StudentAnnouncement } from '../../database/models/StudentAnnouncement.js';
import { StudentAssignment } from '../../database/models/StudentAssignment.js';
import { StudentComplaint } from '../../database/models/StudentComplaint.js';
import { StudentEnrollment } from '../../database/models/StudentEnrollment.js';
import { StudentProfile } from '../../database/models/StudentProfile.js';
import { TimetableSlot } from '../../database/models/TimetableSlot.js';

function loadLocalEnvIfNeeded() {
  if (process.env.MONGODB_URI) return;
  for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (!existsSync(candidate)) continue;
    for (const rawLine of readFileSync(candidate, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (!(key in process.env)) process.env[key] = value;
    }
    break;
  }
}

loadLocalEnvIfNeeded();

if (process.env.NODE_ENV === 'production') {
  throw new Error('Synthetic student seed script cannot run when NODE_ENV=production.');
}

const mongoUri = process.env.MONGODB_URI;
if (!mongoUri) throw new Error('MONGODB_URI must be set before running seed-dev-student.');

function resolveSeedPassword(): { password: string; generated: boolean } {
  const configured = process.env.SEED_STUDENT_PASSWORD?.trim();
  if (configured) {
    if (configured.length < 12) throw new Error('SEED_STUDENT_PASSWORD must be at least 12 characters.');
    return { password: configured, generated: false };
  }
  return { password: `${randomBytes(10).toString('base64url')}Aa1!`, generated: true };
}

const seedPassword = resolveSeedPassword();
const passwordHash = await bcrypt.hash(seedPassword.password, 12);

await mongoose.connect(mongoUri);

try {
  let cseDept = await Department.findOne({ code: 'CSE', deletedAt: null });
  if (!cseDept) {
    cseDept = await Department.create({
      code: 'CSE',
      name: 'Computer Science & Engineering',
      description: 'Synthetic seed department for local development.',
      status: 'active',
    });
  }

  const classId = 'CSE-2024-A';
  const semester = 5;
  const academicYear = '2026-27';

  const syntheticStudents = [
    {
      loginId: 'STU24CSE001',
      studentId: 'STU-2024-001',
      rollNumber: '24CSE001',
      fullName: 'Aarav Sharma (Synthetic)',
      collegeEmail: 'aarav.sharma.synthetic@campus.local',
      phone: '+91 98000 11001',
      alternateEmail: 'aarav.personal.synthetic@example.test',
      guardianContactName: 'Rajesh Sharma (Synthetic)',
      guardianPhone: '+91 98000 11002',
      currentAddress: 'Hostel Block B, Room 214, Demo Campus',
    },
    {
      loginId: 'STU24CSE002',
      studentId: 'STU-2024-002',
      rollNumber: '24CSE002',
      fullName: 'Priya Nair (Synthetic)',
      collegeEmail: 'priya.nair.synthetic@campus.local',
      phone: '+91 98000 22001',
      alternateEmail: 'priya.personal.synthetic@example.test',
      guardianContactName: 'Meera Nair (Synthetic)',
      guardianPhone: '+91 98000 22002',
      currentAddress: 'Hostel Block C, Room 108, Demo Campus',
    },
  ];

  for (const student of syntheticStudents) {
    let user = await User.findOne({ loginId: student.loginId, deletedAt: null });
    if (!user) {
      user = await User.create({
        loginId: student.loginId,
        displayName: student.fullName,
        email: student.collegeEmail,
        passwordHash,
        status: 'active',
        mustChangePassword: false,
        studentId: student.studentId,
        assignments: [{ role: 'STUDENT', departmentId: cseDept._id, classId, permissions: [] }],
      });
    } else {
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            displayName: student.fullName,
            passwordHash,
            status: 'active',
            mustChangePassword: false,
            studentId: student.studentId,
            assignments: [{ role: 'STUDENT', departmentId: cseDept._id, classId, permissions: [] }],
          },
        },
      );
    }

    await StudentProfile.findOneAndUpdate(
      { studentId: student.studentId },
      {
        $set: {
          userId: user._id,
          rollNumber: student.rollNumber,
          fullName: student.fullName,
          departmentId: cseDept._id,
          departmentCode: cseDept.code,
          departmentName: cseDept.name,
          classId,
          semester,
          academicYear,
          admissionBatch: '2024-2028',
          program: 'B.Tech — Computer Science & Engineering',
          avatarUrl: '',
          mentorName: 'Prof. Ananya Verma (Synthetic)',
          collegeEmail: student.collegeEmail,
          phone: student.phone,
          alternateEmail: student.alternateEmail,
          guardianContactName: student.guardianContactName,
          guardianPhone: student.guardianPhone,
          currentAddress: student.currentAddress,
          status: 'active',
          deletedAt: null,
        },
      },
      { upsert: true, new: true },
    );
  }

  const coursesSeed = [
    {
      courseCode: 'CS501',
      title: 'Database Management Systems',
      credits: 4,
      facultyName: 'Dr. Kavita Rao',
      syllabusUrl: 'https://example.test/syllabus/cs501-dbms',
      materials: [
        { title: 'Unit 1: Relational Algebra & SQL Notes', url: 'https://example.test/materials/cs501-unit1', kind: 'notes' as const },
        { title: 'Unit 2: Indexing & B+ Trees Slides', url: 'https://example.test/materials/cs501-unit2', kind: 'slides' as const },
      ],
    },
    {
      courseCode: 'CS502',
      title: 'Operating Systems',
      credits: 4,
      facultyName: 'Prof. Vikram Menon',
      syllabusUrl: 'https://example.test/syllabus/cs502-os',
      materials: [
        { title: 'Process Scheduling Lab Manual', url: 'https://example.test/materials/cs502-lab1', kind: 'lab' as const },
        { title: 'Memory Management Reference', url: 'https://example.test/materials/cs502-mem', kind: 'reference' as const },
      ],
    },
    {
      courseCode: 'CS503',
      title: 'Computer Networks',
      credits: 3,
      facultyName: 'Dr. Rohit Kulkarni',
      syllabusUrl: 'https://example.test/syllabus/cs503-cn',
      materials: [
        { title: 'TCP/IP & Congestion Control Slides', url: 'https://example.test/materials/cs503-tcp', kind: 'slides' as const },
      ],
    },
    {
      courseCode: 'CS504',
      title: 'Software Engineering',
      credits: 3,
      facultyName: 'Prof. Sneha Iyer',
      syllabusUrl: 'https://example.test/syllabus/cs504-se',
      materials: [
        { title: 'Modular Monolith Architecture Case Study', url: 'https://example.test/materials/cs504-arch', kind: 'notes' as const },
      ],
    },
  ];

  const courseDocs = [];
  for (const item of coursesSeed) {
    const doc = await CourseOffering.findOneAndUpdate(
      { courseCode: item.courseCode, classId, semester },
      {
        $set: {
          ...item,
          departmentId: cseDept._id,
          classId,
          semester,
          deletedAt: null,
        },
      },
      { upsert: true, new: true },
    );
    courseDocs.push(doc);
  }

  for (const student of syntheticStudents) {
    for (const course of courseDocs) {
      await StudentEnrollment.findOneAndUpdate(
        { studentId: student.studentId, courseOfferingId: course._id },
        {
          $set: {
            studentId: student.studentId,
            courseOfferingId: course._id,
            courseCode: course.courseCode,
            semester,
            status: 'enrolled',
            deletedAt: null,
          },
        },
        { upsert: true },
      );
    }
  }

  await TimetableSlot.deleteMany({ classId, semester });
  await TimetableSlot.insertMany([
    { classId, semester, dayOfWeek: 'MON', startTime: '09:00', endTime: '10:00', courseCode: 'CS501', courseTitle: 'Database Management Systems', facultyName: 'Dr. Kavita Rao', room: 'AB-201', slotType: 'lecture' },
    { classId, semester, dayOfWeek: 'MON', startTime: '10:15', endTime: '11:15', courseCode: 'CS502', courseTitle: 'Operating Systems', facultyName: 'Prof. Vikram Menon', room: 'AB-204', slotType: 'lecture' },
    { classId, semester, dayOfWeek: 'TUE', startTime: '09:00', endTime: '10:00', courseCode: 'CS503', courseTitle: 'Computer Networks', facultyName: 'Dr. Rohit Kulkarni', room: 'AB-108', slotType: 'lecture' },
    { classId, semester, dayOfWeek: 'TUE', startTime: '11:30', endTime: '12:30', courseCode: 'CS501', courseTitle: 'Database Management Systems', facultyName: 'Dr. Kavita Rao', room: 'DB-Lab-1', slotType: 'lab' },
    { classId, semester, dayOfWeek: 'WED', startTime: '10:15', endTime: '11:15', courseCode: 'CS504', courseTitle: 'Software Engineering', facultyName: 'Prof. Sneha Iyer', room: 'AB-201', slotType: 'lecture' },
    { classId, semester, dayOfWeek: 'THU', startTime: '09:00', endTime: '10:00', courseCode: 'CS502', courseTitle: 'Operating Systems', facultyName: 'Prof. Vikram Menon', room: 'OS-Lab-2', slotType: 'lab' },
    { classId, semester, dayOfWeek: 'FRI', startTime: '10:15', endTime: '11:15', courseCode: 'CS503', courseTitle: 'Computer Networks', facultyName: 'Dr. Rohit Kulkarni', room: 'AB-108', slotType: 'tutorial' },
    { classId, semester, dayOfWeek: 'SAT', startTime: '09:00', endTime: '10:00', courseCode: 'CS504', courseTitle: 'Software Engineering', facultyName: 'Prof. Sneha Iyer', room: 'AB-201', slotType: 'tutorial' },
  ]);

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  const attendanceSeedByCourse: Record<string, { total: number; attendedA: number; attendedB: number; topic: string }> = {
    CS501: { total: 28, attendedA: 25, attendedB: 22, topic: 'Query Optimization & Indexing' },
    CS502: { total: 26, attendedA: 22, attendedB: 24, topic: 'Virtual Memory & Page Replacement' },
    CS503: { total: 24, attendedA: 17, attendedB: 18, topic: 'TCP Congestion Control' },
    CS504: { total: 22, attendedA: 20, attendedB: 19, topic: 'RBAC & Modular Monolith Design' },
  };

  for (const course of courseDocs) {
    const stats = attendanceSeedByCourse[course.courseCode];
    for (const student of syntheticStudents) {
      const attended = student.studentId === 'STU-2024-001' ? stats.attendedA : stats.attendedB;
      await AttendanceRecord.findOneAndUpdate(
        { studentId: student.studentId, courseCode: course.courseCode, semester },
        {
          $set: {
            studentId: student.studentId,
            courseOfferingId: course._id,
            courseCode: course.courseCode,
            courseTitle: course.title,
            semester,
            academicYear,
            totalClasses: stats.total,
            attendedClasses: attended,
            monthlyStats: [
              { month: '2026-12', label: 'Dec 2026', totalClasses: 8, attendedClasses: Math.min(8, Math.max(5, attended - 14)) },
              { month: '2026-11', label: 'Nov 2026', totalClasses: 10, attendedClasses: 8 },
              { month: '2026-10', label: 'Oct 2026', totalClasses: stats.total - 18, attendedClasses: Math.max(4, attended - 15) },
            ],
            recentLogs: [
              { date: new Date(now - 1 * dayMs), status: 'present', topic: stats.topic },
              { date: new Date(now - 3 * dayMs), status: 'present', topic: `${course.courseCode} Lecture` },
              { date: new Date(now - 5 * dayMs), status: student.studentId === 'STU-2024-001' ? 'absent' : 'present', topic: `${course.courseCode} Tutorial` },
            ],
            deletedAt: null,
          },
        },
        { upsert: true },
      );
    }
  }

  await StudentAssignment.deleteMany({ classId, semester });
  const createdAssignments = await StudentAssignment.insertMany([
    {
      courseOfferingId: courseDocs[0]._id,
      courseCode: 'CS501',
      courseTitle: 'Database Management Systems',
      classId,
      semester,
      title: 'ER Diagram & Normalization Case Study',
      description: 'Submit normalized 3NF schema design notes and query plan summary.',
      dueDate: new Date(now + 4 * dayMs),
      maxMarks: 25,
      resourceUrl: 'https://example.test/assignments/cs501-a1',
      materials: [
        { title: 'Hospital ER Case Dataset (CSV)', url: 'https://example.test/materials/cs501-er-dataset', kind: 'dataset' },
        { title: '3NF Grading Rubric (PDF)', url: 'https://example.test/materials/cs501-rubric', kind: 'rubric' },
      ],
    },
    {
      courseOfferingId: courseDocs[1]._id,
      courseCode: 'CS502',
      courseTitle: 'Operating Systems',
      classId,
      semester,
      title: 'CPU Scheduler Simulation Report',
      description: 'Compare Round Robin and SJF turnaround times on synthetic workloads.',
      dueDate: new Date(now + 8 * dayMs),
      maxMarks: 20,
      resourceUrl: 'https://example.test/assignments/cs502-a2',
      materials: [
        { title: 'Workload Trace Input File', url: 'https://example.test/materials/cs502-trace', kind: 'dataset' },
        { title: 'Report LaTeX Template', url: 'https://example.test/materials/cs502-template', kind: 'template' },
      ],
    },
    {
      courseOfferingId: courseDocs[3]._id,
      courseCode: 'CS504',
      courseTitle: 'Software Engineering',
      classId,
      semester,
      title: 'API Authorization Threat Model',
      description: 'Document RBAC and ownership boundaries for a student portal module.',
      dueDate: new Date(now - 2 * dayMs),
      maxMarks: 20,
      resourceUrl: 'https://example.test/assignments/cs504-a1',
      materials: [
        { title: 'STRIDE Threat Model Reference', url: 'https://example.test/materials/cs504-stride', kind: 'reference' },
      ],
    },
  ]);

  await AssignmentSubmission.deleteMany({ studentId: { $in: syntheticStudents.map((s) => s.studentId) } });
  await AssignmentSubmission.create({
    assignmentId: createdAssignments[2]._id,
    studentId: 'STU-2024-001',
    status: 'graded',
    submittedAt: new Date(now - 3 * dayMs),
    submissionText: 'Submitted threat model covering session auth, CSRF tokens, and studentId ownership checks.',
    attachmentUrl: 'https://example.test/submissions/stu001-cs504',
    marksObtained: 18,
    feedback: 'Clear boundary analysis and strong server-side enforcement summary.',
  });

  await StudentAnnouncement.deleteMany({ title: /\[Synthetic\]/ });
  await StudentAnnouncement.insertMany([
    {
      title: '[Synthetic] Semester 5 Mid-Term Schedule & Hall Tickets',
      message: 'Mid-semester examination seating and exam form deadlines are now active in the Exam Results tab.',
      category: 'exam',
      tone: 'info',
      audienceScope: 'all',
      publishedAt: new Date(now - 1 * dayMs),
    },
    {
      title: '[Synthetic] End-Semester Exam Form & Revaluation Window',
      message: 'Students can submit Semester 5 full exam forms and Semester 4 revaluation/rechecking requests online.',
      category: 'exam',
      tone: 'warning',
      audienceScope: 'all',
      publishedAt: new Date(now - 2 * dayMs),
    },
    {
      title: '[Synthetic] CSE Lab Attendance Checkpoint',
      message: 'Students below 75% attendance in any subject should meet their Class Mentor before Friday.',
      category: 'academic',
      tone: 'warning',
      audienceScope: 'class',
      departmentId: cseDept._id,
      classId,
      publishedAt: new Date(now - 2 * dayMs),
    },
    {
      title: '[Synthetic] Annual Tech Fest Registration Open',
      message: 'Department project showcase teams can register through the campus cultural & technical cell.',
      category: 'campus',
      tone: 'info',
      audienceScope: 'all',
      publishedAt: new Date(now - 4 * dayMs),
    },
  ]);

  await AcademicHoliday.deleteMany({});
  await AcademicHoliday.insertMany([
    {
      title: 'Winter Break / Christmas Holiday',
      date: new Date(now + 12 * dayMs),
      holidayType: 'festival',
      description: 'Campus closed for holiday; hostel dining operates on holiday schedule.',
    },
    {
      title: 'New Year Academic Recess',
      date: new Date(now + 19 * dayMs),
      holidayType: 'academic',
      description: 'No regular lectures or labs scheduled.',
    },
    {
      title: 'Republic Day',
      date: new Date(now + 44 * dayMs),
      holidayType: 'national',
      description: 'National holiday — flag hoisting ceremony at Main Quadrangle, 8:30 AM.',
    },
  ]);

  await GatepassRequest.deleteMany({ studentId: { $in: syntheticStudents.map((s) => s.studentId) } });
  await GatepassRequest.create({
    studentId: 'STU-2024-001',
    passType: 'weekend',
    destination: 'Home — City Center',
    reason: 'Family weekend visit (Synthetic record).',
    outDate: new Date(now + 5 * dayMs),
    returnDate: new Date(now + 7 * dayMs),
    status: 'approved',
    remarks: 'Approved by Hostel Warden (Synthetic).',
  });

  await StudentComplaint.deleteMany({ studentId: { $in: syntheticStudents.map((s) => s.studentId) } });
  await StudentComplaint.create({
    studentId: 'STU-2024-001',
    category: 'facility',
    subject: 'Wi-Fi speed drop in Hostel Block B',
    description: 'Evening bandwidth drops significantly on the 2nd floor corridor (Synthetic record).',
    priority: 'medium',
    status: 'in_review',
    resolutionNote: 'IT Network team scheduled access-point check.',
  });

  await ProfileChangeRequest.deleteMany({ studentId: { $in: syntheticStudents.map((s) => s.studentId) } });
  await ExamServiceRequest.deleteMany({ studentId: { $in: syntheticStudents.map((s) => s.studentId) } });

  await PlacementDrive.deleteMany({});
  const drives = await PlacementDrive.insertMany([
    {
      companyName: 'CloudScale Systems (Synthetic)',
      role: 'Software Engineer Intern',
      ctc: '12.0 LPA / ₹45,000 Stipend',
      location: 'Bengaluru (Hybrid)',
      driveDate: new Date(now + 18 * dayMs),
      deadline: new Date(now + 10 * dayMs),
      minCgpa: 7.5,
      eligibleBranches: ['CSE', 'IT'],
      applyLink: 'https://example.test/careers/cloudscale-swe-intern',
      description: 'Full-stack TypeScript & cloud backend internship with PPO opportunity.',
    },
    {
      companyName: 'FinLedger Labs (Synthetic)',
      role: 'Associate Backend Developer',
      ctc: '10.5 LPA',
      location: 'Pune',
      driveDate: new Date(now + 25 * dayMs),
      deadline: new Date(now + 15 * dayMs),
      minCgpa: 7.0,
      eligibleBranches: ['CSE', 'ECE'],
      applyLink: 'https://example.test/careers/finledger-backend',
      description: 'Node.js, MongoDB, and distributed API engineering role.',
    },
  ]);

  await PlacementApplication.deleteMany({ studentId: { $in: syntheticStudents.map((s) => s.studentId) } });
  await PlacementApplication.create({
    driveId: drives[0]._id,
    studentId: 'STU-2024-001',
    resumeUrl: 'https://example.test/resumes/aarav-sharma-cv',
    skills: 'TypeScript, React, Node.js, MongoDB',
    coverNote: 'Built modular monolith Student Portal features in College ERP.',
    status: 'applied',
  });

  const db = mongoose.connection.db;
  if (db) {
    for (const student of syntheticStudents) {
      await db.collection('student_exam_contract_snapshots').updateOne(
        { studentId: student.studentId },
        {
          $set: {
            studentId: student.studentId,
            upcomingExams: [
              {
                examCode: 'MID-2026-CS501',
                courseCode: 'CS501',
                courseTitle: 'Database Management Systems',
                examType: 'Mid-Semester',
                examDate: new Date(now + 10 * dayMs).toISOString(),
                timeSlot: '10:00 AM - 12:00 PM',
                venue: 'Exam Hall A-102',
              },
              {
                examCode: 'MID-2026-CS502',
                courseCode: 'CS502',
                courseTitle: 'Operating Systems',
                examType: 'Mid-Semester',
                examDate: new Date(now + 13 * dayMs).toISOString(),
                timeSlot: '10:00 AM - 12:00 PM',
                venue: 'Exam Hall A-104',
              },
            ],
            internalMarks: [
              { semester: 5, courseCode: 'CS501', courseTitle: 'Database Management Systems', test1Marks: 13, test2Marks: 14, assignmentMarks: 9, attendanceMarks: 5, totalInternal: 41, maxInternal: 50 },
              { semester: 5, courseCode: 'CS502', courseTitle: 'Operating Systems', test1Marks: 12, test2Marks: 13, assignmentMarks: 8, attendanceMarks: 4, totalInternal: 37, maxInternal: 50 },
              { semester: 5, courseCode: 'CS503', courseTitle: 'Computer Networks', test1Marks: 11, test2Marks: 12, assignmentMarks: 8, attendanceMarks: 4, totalInternal: 35, maxInternal: 50 },
              { semester: 5, courseCode: 'CS504', courseTitle: 'Software Engineering', test1Marks: 14, test2Marks: 13, assignmentMarks: 9, attendanceMarks: 5, totalInternal: 41, maxInternal: 50 },
            ],
            publishedResults: [
              {
                semester: 4,
                academicYear: '2025-26',
                publishedAt: new Date(now - 45 * dayMs).toISOString(),
                sgpa: student.studentId === 'STU-2024-001' ? 8.7 : 9.1,
                cgpa: student.studentId === 'STU-2024-001' ? 8.55 : 8.95,
                resultStatus: 'PASS',
                subjects: [
                  { courseCode: 'CS401', courseTitle: 'Design & Analysis of Algorithms', credits: 4, internalMarks: 26, externalMarks: 60, totalMarks: 86, maxMarks: 100, grade: 'A+', gradePoints: 9, status: 'PASS' },
                  { courseCode: 'CS402', courseTitle: 'Computer Organization', credits: 4, internalMarks: 24, externalMarks: 54, totalMarks: 78, maxMarks: 100, grade: 'A', gradePoints: 8, status: 'PASS' },
                  { courseCode: 'CS403', courseTitle: 'Discrete Mathematics', credits: 3, internalMarks: 27, externalMarks: 61, totalMarks: 88, maxMarks: 100, grade: 'A+', gradePoints: 9, status: 'PASS' },
                ],
              },
              {
                semester: 3,
                academicYear: '2025-26',
                publishedAt: new Date(now - 190 * dayMs).toISOString(),
                sgpa: student.studentId === 'STU-2024-001' ? 8.4 : 8.8,
                cgpa: student.studentId === 'STU-2024-001' ? 8.4 : 8.8,
                resultStatus: 'PASS',
                subjects: [
                  { courseCode: 'CS301', courseTitle: 'Data Structures', credits: 4, internalMarks: 25, externalMarks: 58, totalMarks: 83, maxMarks: 100, grade: 'A', gradePoints: 8, status: 'PASS' },
                  { courseCode: 'CS302', courseTitle: 'Digital Logic Design', credits: 4, internalMarks: 26, externalMarks: 59, totalMarks: 85, maxMarks: 100, grade: 'A+', gradePoints: 9, status: 'PASS' },
                ],
              },
            ],
          },
        },
        { upsert: true },
      );

      await db.collection('student_finance_contract_snapshots').updateOne(
        { studentId: student.studentId },
        {
          $set: {
            studentId: student.studentId,
            totalBilled: 64500,
            totalPaid: student.studentId === 'STU-2024-001' ? 49500 : 64500,
            totalDue: student.studentId === 'STU-2024-001' ? 15000 : 0,
            invoices: [
              {
                invoiceNo: `INV-2026-${student.rollNumber}-T1`,
                semester: 5,
                title: 'Semester 5 Tuition Fee',
                dueDate: new Date(now - 15 * dayMs).toISOString(),
                amount: 49500,
                paidAmount: 49500,
                balanceAmount: 0,
                status: 'PAID',
              },
              {
                invoiceNo: `INV-2026-${student.rollNumber}-H1`,
                semester: 5,
                title: 'Hostel & Mess Maintenance Fee',
                dueDate: new Date(now + 12 * dayMs).toISOString(),
                amount: 15000,
                paidAmount: student.studentId === 'STU-2024-001' ? 0 : 15000,
                balanceAmount: student.studentId === 'STU-2024-001' ? 15000 : 0,
                status: student.studentId === 'STU-2024-001' ? 'DUE' : 'PAID',
              },
            ],
            receipts: [
              {
                receiptNo: `RCPT-${student.rollNumber}-001`,
                invoiceNo: `INV-2026-${student.rollNumber}-T1`,
                issuedAt: new Date(now - 20 * dayMs).toISOString(),
                amount: 49500,
                mode: 'Accounts Counter / Challan (Read-Only Record)',
                remarks: 'Synthetic tuition fee receipt for local testing.',
              },
            ],
          },
        },
        { upsert: true },
      );

      await db.collection('student_library_contract_snapshots').updateOne(
        { studentId: student.studentId },
        {
          $set: {
            studentId: student.studentId,
            books: [
              {
                issueId: `LIB-${student.rollNumber}-01`,
                isbn: '978-0-07-352332-3',
                bookTitle: 'Database System Concepts (7th Ed.)',
                author: 'Silberschatz, Korth, Sudarshan',
                issuedAt: new Date(now - 9 * dayMs).toISOString(),
                dueDate: new Date(now + 5 * dayMs).toISOString(),
                reissueCount: 0,
                maxReissues: 2,
                status: 'ISSUED',
              },
              {
                issueId: `LIB-${student.rollNumber}-02`,
                isbn: '978-1-118-06333-0',
                bookTitle: 'Operating System Concepts',
                author: 'Abraham Silberschatz',
                issuedAt: new Date(now - 19 * dayMs).toISOString(),
                dueDate: new Date(now - 4 * dayMs).toISOString(),
                reissueCount: 1,
                maxReissues: 2,
                status: 'ISSUED',
              },
            ],
          },
        },
        { upsert: true },
      );
    }
  }

  console.log('Synthetic Student Portal seed completed for college_erp.');
  console.log('Seeded student accounts:');
  for (const student of syntheticStudents) {
    console.log(`- Login ID: ${student.loginId} | Student ID: ${student.studentId}`);
  }
  if (seedPassword.generated) {
    console.log(`Generated local dev password (not saved to repo): ${seedPassword.password}`);
  } else {
    console.log('Used SEED_STUDENT_PASSWORD from environment.');
  }
} finally {
  await mongoose.disconnect();
}
