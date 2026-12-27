export class ExamError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ExamError';
    this.status = status;
  }
}

export type ExamActorLike = {
  assignments: Array<{ role: string; departmentId?: string | null; classId?: string | null }>;
};

export function hasRole(actor: ExamActorLike, ...roles: string[]): boolean {
  return actor.assignments.some((entry) => roles.includes(entry.role));
}

export function isExamAdmin(actor: ExamActorLike): boolean {
  return hasRole(actor, 'EXAM_ADMIN', 'IT_CELL_ADMIN', 'PRINCIPAL');
}

export function isHod(actor: ExamActorLike): boolean {
  return hasRole(actor, 'HOD');
}

export function isFaculty(actor: ExamActorLike): boolean {
  return hasRole(actor, 'FACULTY', 'CLASS_MENTOR');
}

export function isStudent(actor: ExamActorLike): boolean {
  return hasRole(actor, 'STUDENT');
}

export function hodDepartmentIds(actor: ExamActorLike): string[] {
  return actor.assignments
    .filter((entry) => entry.role === 'HOD' && entry.departmentId)
    .map((entry) => String(entry.departmentId));
}

export function facultyDepartmentIds(actor: ExamActorLike): string[] {
  return actor.assignments
    .filter((entry) => ['FACULTY', 'CLASS_MENTOR', 'HOD'].includes(entry.role) && entry.departmentId)
    .map((entry) => String(entry.departmentId));
}

export function resolveExamPortalCapabilities(actor: ExamActorLike) {
  return {
    isExamAdmin: isExamAdmin(actor),
    isHod: isHod(actor),
    isFaculty: isFaculty(actor),
    isStudent: isStudent(actor),
    hodDepartmentIds: hodDepartmentIds(actor),
  };
}

export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface MarkComputationInput {
  internalMarks: number;
  externalMarks: number;
  practicalMarks: number;
  maxInternalMarks: number;
  maxExternalMarks: number;
  maxPracticalMarks: number;
  passingPercentage: number;
  isAbsent: boolean;
}

export interface MarkComputationResult {
  totalMarks: number;
  maxTotalMarks: number;
  percentage: number;
  grade: string;
  gradePoints: number;
  passed: boolean;
}

export function computeMarkMetrics(input: MarkComputationInput): MarkComputationResult {
  if (input.internalMarks < 0 || input.internalMarks > input.maxInternalMarks) {
    throw new ExamError(400, `Internal marks must be between 0 and ${input.maxInternalMarks}.`);
  }
  if (input.externalMarks < 0 || input.externalMarks > input.maxExternalMarks) {
    throw new ExamError(400, `External marks must be between 0 and ${input.maxExternalMarks}.`);
  }
  if (input.practicalMarks < 0 || input.practicalMarks > input.maxPracticalMarks) {
    throw new ExamError(400, `Practical marks must be between 0 and ${input.maxPracticalMarks}.`);
  }

  const maxTotalMarks = Math.max(1, input.maxInternalMarks + input.maxExternalMarks + input.maxPracticalMarks);

  if (input.isAbsent) {
    return {
      totalMarks: 0,
      maxTotalMarks,
      percentage: 0,
      grade: 'AB',
      gradePoints: 0,
      passed: false,
    };
  }

  const totalMarks = roundTwo(input.internalMarks + input.externalMarks + input.practicalMarks);
  const percentage = roundTwo((totalMarks / maxTotalMarks) * 100);
  const passed = percentage >= input.passingPercentage;

  if (!passed) {
    return { totalMarks, maxTotalMarks, percentage, grade: 'F', gradePoints: 0, passed: false };
  }
  if (percentage >= 90) return { totalMarks, maxTotalMarks, percentage, grade: 'O', gradePoints: 10, passed: true };
  if (percentage >= 80) return { totalMarks, maxTotalMarks, percentage, grade: 'A+', gradePoints: 9, passed: true };
  if (percentage >= 70) return { totalMarks, maxTotalMarks, percentage, grade: 'A', gradePoints: 8, passed: true };
  if (percentage >= 60) return { totalMarks, maxTotalMarks, percentage, grade: 'B+', gradePoints: 7, passed: true };
  if (percentage >= 50) return { totalMarks, maxTotalMarks, percentage, grade: 'B', gradePoints: 6, passed: true };
  return { totalMarks, maxTotalMarks, percentage, grade: 'C', gradePoints: 5, passed: true };
}

export function computeSgpa(items: Array<{ credits: number; gradePoints: number }>): number {
  const totalCredits = items.reduce((sum, item) => sum + item.credits, 0);
  if (totalCredits <= 0) return 0;
  const weightedPoints = items.reduce((sum, item) => sum + item.credits * item.gradePoints, 0);
  return roundTwo(weightedPoints / totalCredits);
}

export function csvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function xmlEscape(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return safe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
