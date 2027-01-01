import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const hodRoutesSrc = readFileSync(resolve(__dirname, '../src/hodManagementRoutes.ts'), 'utf8');

test('hodManagementRoutes includes timetable clash check, course edit/archive, CSV exports, and bulk roster update', () => {
  assert.ok(hodRoutesSrc.includes('slotsOverlap('), 'Timetable POST must check slot overlaps');
  assert.ok(hodRoutesSrc.includes('res.status(409).json('), 'Timetable clash must return 409 Conflict');
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.patch('/courses/:courseId'"), 'Course edit route required');
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.delete('/courses/:courseId'"), 'Course archive route required');
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.get('/export/roster.csv'"), 'Roster CSV export required');
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.get('/export/defaulters.csv'"), 'Defaulters CSV export required');
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.post('/students/bulk-update'"), 'Bulk roster update required');
  assert.ok(hodRoutesSrc.includes('csvEscapeCell'), 'CSV exports must neutralize formula injection');
});

test('hodManagementRoutes exposes scoped department catalog and dean-only program management', () => {
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.get('/departments/:departmentId/catalog'"), 'Department catalog endpoint required');
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.post('/programs'"), 'Program create endpoint required');
  assert.ok(hodRoutesSrc.includes("hodManagementRouter.patch('/programs/:programId'"), 'Program update endpoint required');
  assert.ok(hodRoutesSrc.includes("manifest.highestRole !== 'DEAN'"), 'Program mutations must restrict non-Dean HODs');
  assert.ok(hodRoutesSrc.includes('getDepartmentCatalogDetail'), 'Catalog endpoint must reuse shared academics-core helper');
});
