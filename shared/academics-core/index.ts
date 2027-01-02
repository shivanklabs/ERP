/**
 * Purpose: Canonical Department-first institutional core barrel decoupling all modules from dev-student.
 * Hierarchy: Department -> Program -> AcademicTerm (AcademicSemester) -> CourseOffering -> TimetableSlot
 *   -> AcademicHoliday -> CampusBuilding -> StudentProfile -> StudentEnrollment -> AttendanceRecord.
 */
export { Department } from '../../modules/shivank-admin/database/models/Department.js';
export { Program, type ProgramDoc } from '../../modules/shivank-admin/database/models/Program.js';
export {
  AcademicTerm,
  AcademicTerm as AcademicSemester,
  type AcademicTermDoc,
} from '../../modules/shivank-admin/database/models/AcademicTerm.js';
export { CourseOffering, type CourseOfferingRecord } from './models/CourseOffering.js';
export { TimetableSlot, WEEK_DAYS, type TimetableSlotRecord } from './models/TimetableSlot.js';
export { AcademicHoliday, type AcademicHolidayRecord } from './models/AcademicHoliday.js';
export { CampusBuilding, type CampusBuildingDoc } from './models/CampusBuilding.js';
export { StudentProfile, type StudentProfileRecord } from './models/StudentProfile.js';
export { StudentEnrollment, type StudentEnrollmentRecord } from './models/StudentEnrollment.js';
export { AttendanceRecord, type AttendanceRecordDoc } from './models/AttendanceRecord.js';
export {
  computeCanonicalAttendanceSummary,
  type AttendanceLogStatus,
  type SessionAttendanceEntry,
  type CanonicalAttendanceSummary,
} from './attendanceSync.js';
export { updateStudentDisplayPreferences } from './studentCore.js';
export {
  getDepartmentCatalogCounts,
  getDepartmentCatalogDetail,
  type CatalogStaffDetails,
  type CatalogFacultyRef,
  type CatalogBindingRef,
  type DepartmentCatalogCounts,
  type CatalogProgramItem,
  type CatalogCourseItem,
  type CatalogTimetableItem,
  type CatalogStudentCourseRef,
  type CatalogStudentItem,
  type CatalogClassItem,
  type CatalogFacultyItem,
  type DepartmentCatalogDetail,
} from './departmentCatalog.js';
export {
  compactCodeToken,
  formatClassId,
  formatNextStudentId,
  formatNextStaffId,
  formatUsernameLoginId,
  generateTempPassword,
} from './idGenerator.js';
