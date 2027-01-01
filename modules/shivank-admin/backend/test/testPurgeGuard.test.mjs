import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateTestPurgeGuard, isProtectedTestPurgeLoginId } from '../src/securityPolicy.ts';

const testDir = dirname(fileURLToPath(import.meta.url));
const routesSource = readFileSync(resolve(testDir, '../src/routes.ts'), 'utf8');
const serverSource = readFileSync(resolve(testDir, '../../../../apps/api/src/server.ts'), 'utf8');
const authSource = readFileSync(resolve(testDir, '../../../../apps/api/src/routes/auth.ts'), 'utf8');

test('isProtectedTestPurgeLoginId matches ADMIN01 and dev case-insensitively', () => {
  assert.equal(isProtectedTestPurgeLoginId('ADMIN01'), true);
  assert.equal(isProtectedTestPurgeLoginId('admin01'), true);
  assert.equal(isProtectedTestPurgeLoginId('dev'), true);
  assert.equal(isProtectedTestPurgeLoginId(' DEV '), true);
  assert.equal(isProtectedTestPurgeLoginId('STU-71F87637'), true);
  assert.equal(isProtectedTestPurgeLoginId('ANY-LOGIN', '150499'), true);
  assert.equal(isProtectedTestPurgeLoginId('25BCAFSD009'), false);
  assert.equal(isProtectedTestPurgeLoginId('FAC-CSE-02'), false);
});

test('evaluateTestPurgeGuard blocks with 403 when ALLOW_TEST_HARD_DELETE flag is disabled', () => {
  const result = evaluateTestPurgeGuard({
    flagEnabled: false,
    actorRoles: ['IT_CELL_ADMIN'],
    actorId: 'admin-1',
    targetId: 'user-2',
    targetLoginId: '25BCAFSD009',
    targetRoles: ['STUDENT'],
    activeItAdminCount: 2,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 403);
});

test('evaluateTestPurgeGuard blocks non-IT_CELL_ADMIN roles with 403', () => {
  for (const role of ['HOD', 'PRINCIPAL', 'DEAN', 'FACULTY', 'STUDENT', 'PARENT']) {
    const result = evaluateTestPurgeGuard({
      flagEnabled: true,
      actorRoles: [role],
      actorId: 'actor-1',
      targetId: 'user-2',
      targetLoginId: '25BCAFSD009',
      targetRoles: ['STUDENT'],
      activeItAdminCount: 2,
    });
    assert.equal(result.ok, false, `Expected ${role} to be rejected`);
    if (!result.ok) assert.equal(result.status, 403);
  }
});

test('evaluateTestPurgeGuard blocks ADMIN01, dev, self, and last active IT_CELL_ADMIN', () => {
  const base = {
    flagEnabled: true,
    actorRoles: ['IT_CELL_ADMIN'],
    actorId: 'admin-1',
    targetId: 'user-2',
    targetLoginId: '25BCAFSD009',
    targetRoles: ['STUDENT'],
    activeItAdminCount: 2,
  };

  for (const protectedLogin of ['ADMIN01', 'admin01', 'dev', 'DEV']) {
    const res = evaluateTestPurgeGuard({ ...base, targetLoginId: protectedLogin });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 403);
  }

  const selfRes = evaluateTestPurgeGuard({ ...base, targetId: 'admin-1' });
  assert.equal(selfRes.ok, false);
  if (!selfRes.ok) assert.equal(selfRes.status, 403);

  const lastAdminRes = evaluateTestPurgeGuard({
    ...base,
    targetLoginId: 'TEMP-ADMIN-02',
    targetRoles: ['IT_CELL_ADMIN'],
    activeItAdminCount: 1,
  });
  assert.equal(lastAdminRes.ok, false);
  if (!lastAdminRes.ok) assert.equal(lastAdminRes.status, 403);
});

test('evaluateTestPurgeGuard allows normal test user purge when flag is enabled and actor is IT_CELL_ADMIN', () => {
  const res = evaluateTestPurgeGuard({
    flagEnabled: true,
    actorRoles: ['IT_CELL_ADMIN'],
    actorId: 'admin-1',
    targetId: 'test-user-9',
    targetLoginId: '25BCAFSD009',
    targetRoles: ['STUDENT'],
    activeItAdminCount: 1,
  });
  assert.deepEqual(res, { ok: true });
});

test('test-purge route enforces env flag, IT_CELL_ADMIN, rate limit, session/WS kill, transaction, Department unset, and AuditLog', () => {
  assert.match(routesSource, /adminRouter\.delete\('\/users\/:userId\/test-purge',\s*requireAnyRole\('IT_CELL_ADMIN'\)/);
  assert.match(routesSource, /ALLOW_TEST_HARD_DELETE\s*!==\s*'false'/);
  assert.match(routesSource, /deleteUserSessions\(targetUserIdStr\)/);
  assert.match(routesSource, /disconnectUserSockets\(targetUserIdStr/);
  assert.match(routesSource, /withTransaction\(/);
  assert.match(routesSource, /Department\.updateMany\(\{\s*hodUserId:\s*targetOid\s*\},\s*\{\s*\$set:\s*\{\s*hodUserId:\s*null\s*\}\s*\}/);
  assert.match(routesSource, /action:\s*'TEST_USER_HARD_DELETED'/);
  assert.match(routesSource, /invalidateHierarchyGraph\(\)/);

  // Rate limiter mounted at API layer keyed by userId with limit 40 / 15m
  assert.match(serverSource, /app\.delete\('\/api\/admin\/users\/:userId\/test-purge',\s*testPurgeLimiter\)/);
  assert.match(serverSource, /limit:\s*40/);

  // Auth /me exposes allowTestHardDelete strictly to IT_CELL_ADMIN (default-on unless explicitly 'false')
  assert.match(authSource, /isItCellAdmin\s*\?\s*\{\s*allowTestHardDelete:\s*process\.env\.ALLOW_TEST_HARD_DELETE\s*!==\s*'false'\s*\}/);
});
