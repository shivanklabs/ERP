import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../../../shivank-admin/database/models/User.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import { GuardianStudentLink } from '../../database/models/GuardianStudentLink.js';
import { ParentNotification } from '../../database/models/ParentNotification.js';
import { ParentProfile } from '../../database/models/ParentProfile.js';

for (const candidate of ['../../.env', '.env']) {
  if (!process.env.MONGODB_URI && existsSync(candidate)) {
    loadEnvFile(candidate);
  }
}

/**
 * Purpose: Seed synthetic Parent Portal guardian accounts, multi-child/multi-guardian links, and notifications for local development.
 * Inputs: MONGODB_URI environment variable and optional PARENT_SEED_PASSWORD override.
 * Outputs: Logs seeded synthetic parent credentials and linked student IDs to stdout.
 * Side Effects: Upserts synthetic User, ParentProfile, GuardianStudentLink, and ParentNotification documents in MongoDB.
 */
async function seedParentPortal(): Promise<void> {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('MONGODB_URI is required to run the Parent Portal seed script.');
  }

  const demoPassword = process.env.PARENT_SEED_PASSWORD ?? 'ParentDemo#2026';
  const passwordHash = await bcrypt.hash(demoPassword, 12);

  await mongoose.connect(mongoUri);

  const students = await StudentProfile.find({ status: 'active', deletedAt: null })
    .sort({ studentId: 1 })
    .limit(2)
    .lean();

  if (!students.length) {
    console.log('No active StudentProfile records found. Run `npm run seed:student` first so guardian links target existing students.');
    await mongoose.disconnect();
    return;
  }

  const primaryStudent = students[0];
  const secondaryStudent = students[1] ?? null;

  const syntheticParents = [
    {
      loginId: 'PAR-DEMO01',
      parentProfileId: 'PARP-DEMO01',
      fullName: 'Rajesh Sharma (Synthetic Guardian)',
      email: 'rajesh.sharma.synthetic@example.test',
      phone: '+91-9810000101',
      occupation: 'Civil Engineer',
      address: 'Sector 14, Synthetic Enclave, New Delhi',
    },
    {
      loginId: 'PAR-DEMO02',
      parentProfileId: 'PARP-DEMO02',
      fullName: 'Meera Sharma (Synthetic Co-Guardian)',
      email: 'meera.sharma.synthetic@example.test',
      phone: '+91-9810000102',
      occupation: 'School Educator',
      address: 'Sector 14, Synthetic Enclave, New Delhi',
    },
  ];

  const userIdsByProfile = new Map<string, mongoose.Types.ObjectId>();

  for (const guardian of syntheticParents) {
    const user = await User.findOneAndUpdate(
      { loginId: guardian.loginId },
      {
        $set: {
          displayName: guardian.fullName,
          email: guardian.email,
          passwordHash,
          status: 'active',
          mustChangePassword: false,
          parentProfileId: guardian.parentProfileId,
          assignments: [{ role: 'PARENT', permissions: ['parent:read_only'] }],
          deletedAt: null,
        },
      },
      { new: true, upsert: true },
    );

    userIdsByProfile.set(guardian.parentProfileId, user._id);

    await ParentProfile.findOneAndUpdate(
      { parentProfileId: guardian.parentProfileId },
      {
        $set: {
          userId: user._id,
          fullName: guardian.fullName,
          email: guardian.email,
          phone: guardian.phone,
          occupation: guardian.occupation,
          address: guardian.address,
          preferredContactMethod: 'in_app',
          status: 'active',
          deletedAt: null,
        },
      },
      { upsert: true },
    );
  }

  const primaryUserId = userIdsByProfile.get('PARP-DEMO01')!;
  const coGuardianUserId = userIdsByProfile.get('PARP-DEMO02')!;

  await GuardianStudentLink.findOneAndUpdate(
    { parentProfileId: 'PARP-DEMO01', studentId: primaryStudent.studentId, deletedAt: null },
    {
      $set: {
        parentUserId: primaryUserId,
        relationship: 'father',
        isPrimaryGuardian: true,
        verificationStatus: 'verified',
        verificationMethod: 'admission_record',
        verifiedAt: new Date(),
        verificationNote: 'Verified against synthetic admission dossier.',
        accessMode: 'read_only',
      },
    },
    { upsert: true },
  );

  await GuardianStudentLink.findOneAndUpdate(
    { parentProfileId: 'PARP-DEMO02', studentId: primaryStudent.studentId, deletedAt: null },
    {
      $set: {
        parentUserId: coGuardianUserId,
        relationship: 'mother',
        isPrimaryGuardian: false,
        verificationStatus: 'verified',
        verificationMethod: 'document_kyc',
        verifiedAt: new Date(),
        verificationNote: 'Verified co-guardian with read-only access.',
        accessMode: 'read_only',
      },
    },
    { upsert: true },
  );

  if (secondaryStudent) {
    await GuardianStudentLink.findOneAndUpdate(
      { parentProfileId: 'PARP-DEMO01', studentId: secondaryStudent.studentId, deletedAt: null },
      {
        $set: {
          parentUserId: primaryUserId,
          relationship: 'father',
          isPrimaryGuardian: true,
          verificationStatus: 'verified',
          verificationMethod: 'admin_verified',
          verifiedAt: new Date(),
          verificationNote: 'Verified multi-child guardian link.',
          accessMode: 'read_only',
        },
      },
      { upsert: true },
    );
  }

  await ParentNotification.findOneAndUpdate(
    { studentId: primaryStudent.studentId, title: 'Mid-Semester Parent Academic Review Published' },
    {
      $setOnInsert: {
        studentId: primaryStudent.studentId,
        parentProfileId: null,
        category: 'academic',
        tone: 'info',
        title: 'Mid-Semester Parent Academic Review Published',
        message: `Updated subject attendance and internal evaluation progress for ${primaryStudent.fullName} are now available for read-only review.`,
        publishedAt: new Date(),
        acknowledgedByParentIds: [],
        deletedAt: null,
      },
    },
    { upsert: true },
  );

  await ParentNotification.findOneAndUpdate(
    { studentId: primaryStudent.studentId, title: 'Semester Fee Due Date Reminder' },
    {
      $setOnInsert: {
        studentId: primaryStudent.studentId,
        parentProfileId: null,
        category: 'fee',
        tone: 'warning',
        title: 'Semester Fee Due Date Reminder',
        message: 'Please review the authorized fee ledger in the Fee Status tab. Contact the Accounts Office for offline/bank settlement.',
        publishedAt: new Date(Date.now() - 86400000),
        acknowledgedByParentIds: [],
        deletedAt: null,
      },
    },
    { upsert: true },
  );

  console.log('Seeded synthetic Parent Portal data:');
  console.log(`- Primary Guardian: PAR-DEMO01 / ${demoPassword} (linked to ${primaryStudent.studentId}${secondaryStudent ? `, ${secondaryStudent.studentId}` : ''})`);
  console.log(`- Co-Guardian:      PAR-DEMO02 / ${demoPassword} (linked to ${primaryStudent.studentId})`);
  await mongoose.disconnect();
}

void seedParentPortal().catch((error) => {
  console.error('Failed to seed Parent Portal:', error instanceof Error ? error.message : error);
  process.exit(1);
});
