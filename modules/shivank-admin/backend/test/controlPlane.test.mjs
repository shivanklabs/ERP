import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertNotStale,
  buildPolicyZodSchema,
  clearAdminContracts,
  ControlPlaneError,
  diffSnapshots,
  getAdminContract,
  invalidateControlPlanePolicyCache,
  listAdminContracts,
  registerAdminContract,
} from '../src/controlPlaneRegistry.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../../..');

test('AdminContractRegistry registers, retrieves, and lists contracts cleanly', () => {
  clearAdminContracts();
  registerAdminContract({
    moduleId: 'Library',
    label: 'Library',
    policies: [{ key: 'fineRatePerDay', label: 'Fine/Day', type: 'number', defaultValue: 5, min: 0, max: 100 }],
    overrides: {},
  });
  const found = getAdminContract('library');
  assert.ok(found);
  assert.equal(found.moduleId, 'library');
  assert.equal(listAdminContracts().length, 1);
  clearAdminContracts();
});

test('buildPolicyZodSchema enforces bounds and rejects unknown keys', () => {
  const schema = buildPolicyZodSchema([
    { key: 'fineRatePerDay', label: 'Fine/Day', type: 'number', defaultValue: 5, min: 0, max: 100 },
    { key: 'graceDays', label: 'Grace Days', type: 'number', defaultValue: 0, min: 0, max: 7 },
  ]);
  const valid = schema.parse({ fineRatePerDay: 10, graceDays: 2 });
  assert.deepEqual(valid, { fineRatePerDay: 10, graceDays: 2 });
  assert.throws(() => schema.parse({ fineRatePerDay: 200, graceDays: 0 }));
  assert.throws(() => schema.parse({ fineRatePerDay: 5, graceDays: 0, extra: true }));
});

test('assertNotStale throws 409 Conflict when expectedUpdatedAt differs from DB updatedAt', () => {
  const dbDate = new Date('2026-12-28T01:00:00.000Z');
  assert.doesNotThrow(() => assertNotStale(dbDate.toISOString(), dbDate));
  assert.throws(
    () => assertNotStale('2026-12-28T00:55:00.000Z', dbDate),
    (err) => err instanceof ControlPlaneError && err.statusCode === 409,
  );
});

test('diffSnapshots returns only changed keys with before/after values', () => {
  const diff = diffSnapshots(
    { fineRatePerDay: 5, graceDays: 0, unchanged: true },
    { fineRatePerDay: 10, graceDays: 0, unchanged: true },
  );
  assert.deepEqual(diff, { fineRatePerDay: { before: 5, after: 10 } });
});

test('all 7 ERP module contracts are registered in server.ts and runtime policy guards are wired', () => {
  const serverSrc = readFileSync(resolve(repoRoot, 'apps/api/src/server.ts'), 'utf8');
  const expectedRegistrations = [
    'registerLibraryAdminContract()',
    'registerExamAdminContract()',
    'registerFinanceAdminContract()',
    'registerStudentAdminContract()',
    'registerParentAdminContract()',
    'registerCommunicationAdminContract()',
    'registerFacultyAdminContract()',
  ];
  for (const call of expectedRegistrations) {
    assert.ok(serverSrc.includes(call), `Expected server.ts to call ${call}`);
  }

  const runtimeGuards = [
    ['modules/saurabh-library/backend/src/advancedLibraryService.ts', "getModulePolicyValue('library', 'fineRatePerDay'"],
    ['modules/nishta-exam/backend/src/examMarksResultService.ts', "getModulePolicyValue('exam', 'allowResultPublish'"],
    ['modules/yash-finance/backend/routes.ts', "getModulePolicyValue('finance', 'readOnlyMode'"],
    ['modules/dev-student/backend/src/routes.ts', "getModulePolicyValue('student', 'allowGatepassRequests'"],
    ['modules/shivank-parent/backend/src/routes.ts', "getModulePolicyValue('parent', 'allowGuardianInquiries'"],
  ];
  for (const [relPath, snippet] of runtimeGuards) {
    const src = readFileSync(resolve(repoRoot, relPath), 'utf8');
    assert.ok(src.includes(snippet), `Expected ${relPath} to enforce runtime policy via ${snippet}`);
  }

  assert.doesNotThrow(() => invalidateControlPlanePolicyCache('library'));
  assert.doesNotThrow(() => invalidateControlPlanePolicyCache());
});

test('SuperAdminDataCenter skips redundant registry refetch on tab switch and server sets immutable assets cache', () => {
  const registrySrc = readFileSync(resolve(repoRoot, 'modules/shivank-admin/backend/src/controlPlaneRegistry.ts'), 'utf8');
  assert.ok(registrySrc.includes('POLICY_CACHE_MS = 30_000'), 'Policy cache should use 30s TTL');
  assert.ok(registrySrc.includes('policyCache.set('), 'Policy cache should store fetched values');

  const routesSrc = readFileSync(resolve(repoRoot, 'modules/shivank-admin/backend/src/controlPlaneRoutes.ts'), 'utf8');
  assert.ok(routesSrc.includes('invalidateControlPlanePolicyCache(contract.moduleId)'), 'PUT policy must invalidate cache');
  assert.ok(routesSrc.includes('.select(') && routesSrc.includes('.lean()'), 'GET routes must use select + lean projections');

  const dcSrc = readFileSync(resolve(repoRoot, 'modules/shivank-admin/frontend/src/SuperAdminDataCenter.tsx'), 'utf8');
  assert.ok(dcSrc.includes('if (!event && modules.length > 0'), 'Tab switch should reuse cached registry modules');
  assert.ok(dcSrc.includes('setModules([])'), 'Policy save must invalidate local cache before reloading');

  const serverSrc = readFileSync(resolve(repoRoot, 'apps/api/src/server.ts'), 'utf8');
  assert.ok(serverSrc.includes("immutable: true"), '/assets must keep immutable cache header');
});
