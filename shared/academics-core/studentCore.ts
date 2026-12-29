import { StudentProfile } from './models/StudentProfile.js';

/**
 * Purpose: Tightly whitelisted self-service cosmetic preference updater allowing students to change ONLY
 * their sanitized display avatarUrl without granting write access to any official institutional StudentProfile fields.
 * Inputs: studentId, departmentId scope check, and { avatarUrl }.
 * Outputs: Updated StudentProfile lean document or null if not found in scope.
 * Side Effects: Updates solely `avatarUrl` on the matching active StudentProfile document.
 */
export async function updateStudentDisplayPreferences(
  studentId: string,
  departmentId: string,
  prefs: { avatarUrl: string },
) {
  return StudentProfile.findOneAndUpdate(
    {
      studentId: studentId.trim().toUpperCase(),
      departmentId,
      deletedAt: null,
    },
    { $set: { avatarUrl: prefs.avatarUrl } },
    { new: true, runValidators: true },
  )
    .select('studentId avatarUrl')
    .lean();
}
