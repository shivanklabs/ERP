import {
  registerExamContractProvider,
  type InternalMarkDetail,
  type StudentExamContractPayload,
} from '../../../dev-student/backend/src/contracts/crossModuleContracts.js';
import { ExamMark } from '../../database/models/ExamMark.js';
import { ExamRegistration } from '../../database/models/ExamRegistration.js';
import { ExamResult } from '../../database/models/ExamResult.js';
import { ExamTimetable } from '../../database/models/ExamTimetable.js';

export function initExamContractProvider() {
  registerExamContractProvider({
    async getStudentExamSummary(studentId: string): Promise<StudentExamContractPayload> {
      const normalizedId = studentId.trim().toUpperCase();
      const [registrations, results, marks] = await Promise.all([
        ExamRegistration.find({
          studentId: normalizedId,
          registrationStatus: 'REGISTERED',
          deletedAt: null,
        })
          .select('examinationId subjectIds')
          .lean(),
        ExamResult.find({
          studentId: normalizedId,
          isPublished: true,
          deletedAt: null,
        })
          .sort({ semester: -1 })
          .lean(),
        ExamMark.find({
          studentId: normalizedId,
          approvalStatus: { $in: ['HOD_APPROVED', 'PUBLISHED'] },
          deletedAt: null,
        })
          .populate('subjectId', 'subjectCode title maxInternalMarks')
          .sort({ semester: -1 })
          .lean(),
      ]);

      const examIds = registrations.map((r) => r.examinationId);
      const todayStart = new Date(new Date().toISOString().slice(0, 10));
      const upcomingSlots = examIds.length
        ? await ExamTimetable.find({
            examinationId: { $in: examIds },
            isPublished: true,
            examDate: { $gte: todayStart },
            deletedAt: null,
          })
            .populate('examinationId', 'examCode examType')
            .sort({ examDate: 1, startTime: 1 })
            .lean()
        : [];

      const upcomingExams = upcomingSlots.map((slot) => {
        const exam = slot.examinationId as unknown as { examCode?: string; examType?: string } | null;
        return {
          examCode: exam?.examCode ?? '',
          courseCode: slot.subjectCode,
          courseTitle: slot.subjectTitle,
          examType: exam?.examType ?? 'END_TERM',
          examDate: slot.examDate.toISOString(),
          timeSlot: `${slot.startTime} - ${slot.endTime}`,
          venue: `Room ${slot.roomNumber}`,
        };
      });

      const publishedResults = results.map((res) => ({
        semester: res.semester,
        academicYear: res.academicYear,
        publishedAt: (res.publishedAt ?? res.updatedAt).toISOString(),
        sgpa: res.sgpa,
        cgpa: res.cgpa,
        resultStatus: res.resultStatus === 'FAIL' ? ('SUPPLEMENTARY' as const) : res.resultStatus,
        subjects: res.subjectResults.map((s) => ({
          courseCode: s.subjectCode,
          courseTitle: s.subjectTitle,
          credits: s.credits,
          internalMarks: s.internalMarks,
          externalMarks: s.externalMarks + s.practicalMarks,
          totalMarks: s.totalMarks,
          maxMarks: s.maxMarks,
          grade: s.grade,
          gradePoints: s.gradePoints,
          status: s.status,
        })),
      }));

      const internalMarks: InternalMarkDetail[] = marks.map((m) => {
        const subj = m.subjectId as unknown as { subjectCode?: string; title?: string; maxInternalMarks?: number } | null;
        const maxInt = subj?.maxInternalMarks ?? 30;
        const totalInt = m.internalMarks;
        const test1 = Math.round(totalInt * 0.4);
        const test2 = Math.round(totalInt * 0.4);
        const remainder = Math.max(0, totalInt - test1 - test2);
        return {
          semester: m.semester,
          courseCode: subj?.subjectCode ?? '',
          courseTitle: subj?.title ?? '',
          test1Marks: test1,
          test2Marks: test2,
          assignmentMarks: remainder,
          attendanceMarks: 0,
          totalInternal: totalInt,
          maxInternal: maxInt,
        };
      });

      const hasAny = upcomingExams.length > 0 || publishedResults.length > 0 || internalMarks.length > 0;
      return {
        available: hasAny,
        source: hasAny ? 'nishta-exam-live' : 'unavailable',
        note: hasAny
          ? 'Live examination schedule and published results provided by the Examination Cell Portal (nishta-exam).'
          : 'No upcoming exams or published results exist for this student yet.',
        collegeLabel: 'CampusOS Institute of Technology — Office of the Controller of Examinations',
        upcomingExams,
        publishedResults,
        internalMarks,
      };
    },
  });
}
