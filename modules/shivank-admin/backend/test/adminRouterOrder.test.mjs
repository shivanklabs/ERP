import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const routesSource = readFileSync(resolve(__dirname, '../src/routes.ts'), 'utf8');
const dataRoutesSource = readFileSync(resolve(__dirname, '../src/superAdminDataRoutes.ts'), 'utf8');

test('superAdminDataRouter is mounted after requireAuthenticated and CSRF middleware', () => {
  const authIdx = routesSource.indexOf('adminRouter.use(requireAuthenticated)');
  const csrfIdx = routesSource.indexOf('adminRequestHasValidCsrf(');
  const websiteIdx = routesSource.indexOf("adminRouter.use('/website', websiteAdminRouter)");
  const academicIdx = routesSource.indexOf('adminRouter.use(academicAdminRouter)');
  const dataIdx = routesSource.indexOf("adminRouter.use('/data', superAdminDataRouter)");

  assert.ok(authIdx !== -1, 'requireAuthenticated middleware must be mounted');
  assert.ok(csrfIdx !== -1, 'CSRF middleware must be mounted');
  assert.ok(dataIdx !== -1, 'superAdminDataRouter must be mounted at /data');
  assert.ok(authIdx < dataIdx, '/data must be mounted after requireAuthenticated');
  assert.ok(csrfIdx < dataIdx, '/data must be mounted after CSRF middleware');
  assert.ok(websiteIdx < dataIdx && academicIdx < dataIdx, '/data must follow /website and academicAdminRouter');
  assert.ok(
    dataRoutesSource.includes("requireAnyRole('IT_CELL_ADMIN')"),
    'superAdminDataRouter must restrict all routes to IT_CELL_ADMIN',
  );
});
