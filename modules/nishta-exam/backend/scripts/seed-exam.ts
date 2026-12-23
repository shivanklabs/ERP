import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import bcrypt from 'bcryptjs';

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

import mongoose from 'mongoose';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import { AcademicSemester } from '../../database/models/AcademicSemester.js';
import { AdmitCard } from '../../database/models/AdmitCard.js';
import { ExamFacultyAssignment } from '../../database/models/ExamFacultyAssignment.js';
import { Examination } from '../../database/models/Examination.js';
import { ExamMark } from '../../database/models/ExamMark.js';
import { ExamNotification } from '../../database/models/ExamNotification.js';
import { ExamRegistration } from '../../database/models/ExamRegistration.js';
import { ExamResult } from '../../database/models/ExamResult.js';
import { ExamSubject } from '../../database/models/ExamSubject.js';
import { ExamTimetable } from '../../database/models/ExamTimetable.js';
import { RevaluationRequest } from '../../database/models/RevaluationRequest.js';
import { computeMarkMetrics, computeSgpa, roundTwo } from '../src/examHelpers.js';

if (process.env.NODE_ENV === 'production') {
  throw new Error('Synthetic exam seed script cannot run when NODE_ENV=production.');
}

const mongoUri = process.env.MONGODB_URI;
if (!mongoUri) throw new Error('MONGODB_URI must be set before running seed:exam.');

function resolveSeedPassword(): { password: string; generated: boolean } {
  const configured = process.env.SEED_EXAM_PASSWORD?.trim();
  if (configured) {
    if (configured.length < 12) throw new Error('SEED_EXAM_PASSWORD must be at least 12 characters.');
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
      description: 'Synthetic seed department for Examination Cell.',
      status: 'active',
    });
  }

  await Department.findOneAndUpdate(
    { code: 'ECE', deletedAt: null },
    {
      $setOnInsert: {
        code: 'ECE',
        name: 'Electronics & Communication Engineering',
        description: 'Synthetic seed department for Examination Cell.',
        status: 'active',
      },
    },
    { upsert: true, new: true },
  );

  const ensureUser = async (
    loginId: string,
    displayName: string,
    assignments: Array<{ role: 'EXAM_ADMIN' | 'HOD' | 'FACULTY' | 'STUDENT'; departmentId?: mongoose.Types.ObjectId; classId?: string }>,
    studentId?: string,
  ) => {
    let user = await User.findOne({ loginId, deletedAt: null });
    if (!user) {
      user = await User.create({
        loginId,
        displayName,
        email: `${loginId.toLowerCase()}@campus.local`,
        passwordHash,
        assignments,
        status: 'active',
        mustChangePassword: false,
        studentId,
      });
    }
    return user;
  };

  const examAdmin = await ensureUser('EXA-CELL-001', 'Dr. Meera Kulkarni (Exam Controller)', [{ role: 'EXAM_ADMIN' }]);
  const hodUser = await ensureUser('HOD-CSE-001', 'Prof. Arvind Deshmukh (HOD CSE)', [{ role: 'HOD', departmentId: cseDept._id }]);
  const facultyUser = await ensureUser('FAC-CSE-001', 'Dr. Sneha Verma (Examiner)', [{ role: 'FACULTY', departmentId: cseDept._id }]);
  await ensureUser('STU24CSE001', 'Aarav Sharma (Synthetic)', [{ role: 'STUDENT', departmentId: cseDept._id, classId: 'CSE-2024-A' }], 'STU-2024-001');
  await ensureUser('STU24CSE002', 'Priya Nair (Synthetic)', [{ role: 'STUDENT', departmentId: cseDept._id, classId: 'CSE-2024-A' }], 'STU-2024-002');

  if (!cseDept.hodUserId) {
    cseDept.hodUserId = hodUser._id;
    await cseDept.save();
  }

  const studentDefs = [
    { studentId: 'STU-2024-001', rollNumber: '24CSE001', fullName: 'Aarav Sharma (Synthetic)' },
    { studentId: 'STU-2024-002', rollNumber: '24CSE002', fullName: 'Priya Nair (Synthetic)' },
    { studentId: 'STU-2024-003', rollNumber: '24CSE003', fullName: 'Rohan Mehta (Synthetic)' },
  ];

  for (const s of studentDefs) {
    await StudentProfile.findOneAndUpdate(
      { studentId: s.studentId, deletedAt: null },
      {
        $setOnInsert: {
          studentId: s.studentId,
          rollNumber: s.rollNumber,
          fullName: s.fullName,
          departmentId: cseDept._id,
          departmentCode: cseDept.code,
          departmentName: cseDept.name,
          classId: 'CSE-2024-A',
          semester: 5,
          academicYear: '2026-27',
          admissionBatch: '2024-28',
          status: 'active',
        },
      },
      { upsert: true, new: true },
    );
  }

  const sem5 = await AcademicSemester.findOneAndUpdate(
    { code: '2026-27-SEM5', deletedAt: null },
    {
      $setOnInsert: {
        code: '2026-27-SEM5',
        title: 'Semester 5 (Odd 2026-27)',
        semesterNumber: 5,
        academicYear: '2026-27',
        departmentId: cseDept._id,
        status: 'ACTIVE',
      },
    },
    { upsert: true, new: true },
  );

  const subjectDefs = [
    { subjectCode: 'CS501', title: 'Operating Systems', maxInternalMarks: 30, maxExternalMarks: 70, maxPracticalMarks: 0, hasPractical: false },
    { subjectCode: 'CS502', title: 'Database Management Systems', maxInternalMarks: 30, maxExternalMarks: 70, maxPracticalMarks: 25, hasPractical: true },
    { subjectCode: 'CS503', title: 'Computer Networks', maxInternalMarks: 30, maxExternalMarks: 70, maxPracticalMarks: 0, hasPractical: false },
  ];

  const subjects = [];
  for (const def of subjectDefs) {
    const subj = await ExamSubject.findOneAndUpdate(
      { subjectCode: def.subjectCode, departmentId: cseDept._id, semester: 5, deletedAt: null },
      {
        $setOnInsert: {
          ...def,
          departmentId: cseDept._id,
          semester: 5,
          credits: 4,
          passingPercentage: 40,
        },
      },
      { upsert: true, new: true },
    );
    subjects.push(subj);

    await ExamFacultyAssignment.findOneAndUpdate(
      { facultyUserId: facultyUser._id, subjectId: subj._id, academicYear: '2026-27', roleType: 'EXAMINER', deletedAt: null },
      {
        $setOnInsert: {
          facultyLoginId: facultyUser.loginId,
          facultyName: facultyUser.displayName,
          departmentId: cseDept._id,
          semester: 5,
          assignedBy: examAdmin._id,
        },
      },
      { upsert: true, new: true },
    );
  }

  const upcomingExam = await Examination.findOneAndUpdate(
    { examCode: 'END-2026-SEM5', deletedAt: null },
    {
      $setOnInsert: {
        examCode: 'END-2026-SEM5',
        title: 'B.Tech Semester V End-Term Examination',
        academicYear: '2026-27',
        semester: 5,
        semesterId: sem5._id,
        departmentId: cseDept._id,
        examType: 'END_TERM',
        subjectIds: subjects.map((s) => s._id),
        startDate: new Date('2026-12-22T09:30:00Z'),
        endDate: new Date('2026-12-28T12:30:00Z'),
        durationMinutes: 180,
        instructions: 'Carry printed Admit Card and College ID card 20 minutes before reporting time.',
        status: 'SCHEDULED',
        createdBy: examAdmin._id,
      },
    },
    { upsert: true, new: true },
  );

  const completedExam = await Examination.findOneAndUpdate(
    { examCode: 'MID-2026-SEM5', deletedAt: null },
    {
      $setOnInsert: {
        examCode: 'MID-2026-SEM5',
        title: 'B.Tech Semester V Mid-Term Examination',
        academicYear: '2026-27',
        semester: 5,
        semesterId: sem5._id,
        departmentId: cseDept._id,
        examType: 'MID_TERM',
        subjectIds: subjects.map((s) => s._id),
        startDate: new Date('2026-10-12T09:30:00Z'),
        endDate: new Date('2026-10-16T12:30:00Z'),
        durationMinutes: 120,
        status: 'COMPLETED',
        createdBy: examAdmin._id,
      },
    },
    { upsert: true, new: true },
  );

  const slotDates = ['2026-12-22', '2026-12-24', '2026-12-26'];
  const timetableEntries = [];
  for (let i = 0; i < subjects.length; i++) {
    const subj = subjects[i];
    const slot = await ExamTimetable.findOneAndUpdate(
      { examinationId: upcomingExam._id, subjectId: subj._id, deletedAt: null },
      {
        $setOnInsert: {
          subjectCode: subj.subjectCode,
          subjectTitle: subj.title,
          departmentId: cseDept._id,
          semester: 5,
          examDate: new Date(`${slotDates[i]}T00:00:00Z`),
          startTime: '10:00',
          endTime: '13:00',
          durationMinutes: 180,
          roomNumber: `EXAM-HALL-0${i + 1}`,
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
      subjectCode: slot.subjectCode,
      subjectTitle: slot.subjectTitle,
      examDate: slot.examDate,
      startTime: slot.startTime,
      endTime: slot.endTime,
      roomNumber: slot.roomNumber,
    });
  }

  for (const examDoc of [upcomingExam, completedExam]) {
    for (const s of studentDefs) {
      const reg = await ExamRegistration.findOneAndUpdate(
        { examinationId: examDoc._id, studentId: s.studentId, deletedAt: null },
        {
          $setOnInsert: {
            rollNumber: s.rollNumber,
            studentName: s.fullName,
            departmentId: cseDept._id,
            classId: 'CSE-2024-A',
            semester: 5,
            subjectIds: subjects.map((subj) => subj._id),
            eligibilityStatus: 'ELIGIBLE',
            registrationStatus: 'REGISTERED',
            registeredBy: examAdmin._id,
          },
        },
        { upsert: true, new: true },
      );

      if (examDoc.examCode === 'END-2026-SEM5') {
        await AdmitCard.findOneAndUpdate(
          { examinationId: examDoc._id, studentId: s.studentId, deletedAt: null },
          {
            $setOnInsert: {
              admitCardNumber: `AC-END26-${s.rollNumber}`,
              registrationId: reg._id,
              rollNumber: s.rollNumber,
              studentName: s.fullName,
              departmentId: cseDept._id,
              departmentName: cseDept.name,
              classId: 'CSE-2024-A',
              semester: 5,
              examCenter: 'Block A — Main Examination Hall',
              entries: timetableEntries,
              status: 'ISSUED',
              issuedBy: examAdmin._id,
            },
          },
          { upsert: true, new: true },
        );
      }
    }
  }

  // Seed published marks & results for completedExam
  for (let sIdx = 0; sIdx < studentDefs.length; sIdx++) {
    const s = studentDefs[sIdx];
    const subjectResults = [];
    for (let subIdx = 0; subIdx < subjects.length; subIdx++) {
      const subj = subjects[subIdx];
      const internal = 24 + ((sIdx + subIdx) % 5);
      const external = 52 + ((sIdx * 4 + subIdx * 3) % 15);
      const practical = subj.hasPractical ? 20 + (sIdx % 4) : 0;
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
        { examinationId: completedExam._id, subjectId: subj._id, studentId: s.studentId, deletedAt: null },
        {
          $setOnInsert: {
            rollNumber: s.rollNumber,
            studentName: s.fullName,
            departmentId: cseDept._id,
            semester: 5,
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
            approvedBy: hodUser._id,
            approvedAt: new Date(),
          },
        },
        { upsert: true, new: true },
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
        status: 'PASS' as const,
      });
    }

    const totalObtained = roundTwo(subjectResults.reduce((acc, item) => acc + item.totalMarks, 0));
    const totalMax = subjectResults.reduce((acc, item) => acc + item.maxMarks, 0);
    const percentage = roundTwo((totalObtained / totalMax) * 100);
    const sgpa = computeSgpa(subjectResults.map((x) => ({ credits: x.credits, gradePoints: x.gradePoints })));

    await ExamResult.findOneAndUpdate(
      { examinationId: completedExam._id, studentId: s.studentId, deletedAt: null },
      {
        $setOnInsert: {
          rollNumber: s.rollNumber,
          studentName: s.fullName,
          departmentId: cseDept._id,
          classId: 'CSE-2024-A',
          semester: 5,
          academicYear: '2026-27',
          subjectResults,
          totalObtained,
          totalMax,
          percentage,
          sgpa,
          cgpa: sgpa,
          resultStatus: 'PASS',
          isPublished: true,
          publishedAt: new Date(),
          publishedBy: examAdmin._id,
        },
      },
      { upsert: true, new: true },
    );
  }

  // Seed one revaluation request for Aarav Sharma
  const aaravResult = await ExamResult.findOne({ examinationId: completedExam._id, studentId: 'STU-2024-001', deletedAt: null }).lean();
  const aaravMark = await ExamMark.findOne({ examinationId: completedExam._id, subjectId: subjects[0]._id, studentId: 'STU-2024-001', deletedAt: null }).lean();
  if (aaravResult && aaravMark) {
    await RevaluationRequest.findOneAndUpdate(
      { requestNumber: 'REV-SEED01', deletedAt: null },
      {
        $setOnInsert: {
          requestNumber: 'REV-SEED01',
          resultId: aaravResult._id,
          markId: aaravMark._id,
          examinationId: completedExam._id,
          subjectId: subjects[0]._id,
          subjectCode: subjects[0].subjectCode,
          subjectTitle: subjects[0].title,
          studentId: 'STU-2024-001',
          rollNumber: '24CSE001',
          studentName: 'Aarav Sharma (Synthetic)',
          departmentId: cseDept._id,
          requestType: 'REVALUATION',
          reason: 'Requesting Section B question 4 total verification.',
          originalInternalMarks: aaravMark.internalMarks,
          originalExternalMarks: aaravMark.externalMarks,
          originalPracticalMarks: aaravMark.practicalMarks,
          originalTotalMarks: aaravMark.totalMarks,
          status: 'SUBMITTED',
        },
      },
      { upsert: true, new: true },
    );
  }

  const existingNotice = await ExamNotification.findOne({ title: 'End-Term Semester V Timetable & Admit Cards Live', deletedAt: null });
  if (!existingNotice) {
    await ExamNotification.create({
      title: 'End-Term Semester V Timetable & Admit Cards Live',
      message: 'Admit cards and room allocations for END-2026-SEM5 are published. Verify your roll number and subject codes before exam day.',
      category: 'ADMIT_CARD',
      examinationId: upcomingExam._id,
      departmentId: cseDept._id,
      semester: 5,
      targetRoles: ['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'],
      isPinned: true,
      createdBy: examAdmin._id,
      createdByName: examAdmin.displayName,
    });
  }

  console.log('Examination Cell synthetic data seeded successfully.');
  console.log(`Login IDs: EXA-CELL-001 (Exam Admin), HOD-CSE-001 (HOD), FAC-CSE-001 (Faculty), STU24CSE001 / STU24CSE002 (Students)`);
  if (seedPassword.generated) {
    console.log(`Generated local synthetic password (set SEED_EXAM_PASSWORD to override): ${seedPassword.password}`);
  }
} finally {
  await mongoose.disconnect();
}
