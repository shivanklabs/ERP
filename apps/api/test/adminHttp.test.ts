import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before, describe } from 'node:test';
import bcrypt from 'bcryptjs';
import MongoStore from 'connect-mongo';
import express, { type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import mongoose from 'mongoose';
import { AdminSetting } from '../../../modules/shivank-admin/database/models/AdminSetting.js';
import { AuditLog } from '../../../modules/shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../modules/shivank-admin/database/models/Department.js';
import { User, type UserRole } from '../../../modules/shivank-admin/database/models/User.js';
import { adminRouter } from '../../../modules/shivank-admin/backend/src/routes.js';
import { authRouter } from '../src/routes/auth.js';

type ApiResponse<T = unknown> = {
  status: number;
  headers: Headers;
  body: { data?: T; error?: string };
};

type AssignmentInput = {
  role: UserRole;
  departmentId?: mongoose.Types.ObjectId;
  classId?: string;
  permissions?: string[];
};

type UserListData = {
  items: Array<{
    _id: string;
    loginId: string;
    displayName: string;
    passwordHash?: string;
    assignments: Array<{ role: string; departmentId?: string; classId?: string }>;
  }>;
  total: number;
  page: number;
  pages: number;
};

type DashboardData = {
  students: { value: number | null; note: string };
  faculty: { value: number | null; note: string };
  departments: { value: number | null; note: string };
  courses: { value: number | null; note: string };
  feeCollection: { value: number | null; note: string };
  pendingFees: { value: number | null; note: string };
  attendance: { value: number | null; note: string };
  examinations: { value: number | null; note: string };
  recentActivity: Array<{ action: string; actorLabel: string; targetLabel?: string }>;
};

const testMongoUri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/college_erp_admin_http_test';
const testSessionSecret = randomBytes(32).toString('hex');

/**
 * Purpose: Create an isolated HTTP client with an in-memory cookie jar and CSRF tracking.
 * Inputs: Base server URL string.
 * Outputs: Helper methods for GET/POST/PUT/PATCH requests and session login.
 * Side Effects: Sends HTTP requests to the local test Express server and stores response cookies.
 */
class TestHttpClient {
  private readonly baseUrl: string;
  private readonly cookies = new Map<string, string>();
  public csrfToken = '';

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  /**
   * Purpose: Parse and store Set-Cookie headers from an HTTP response.
   * Inputs: Fetch Headers instance.
   * Outputs: None.
   * Side Effects: Mutates the internal cookie map for subsequent requests.
   */
  private captureCookies(headers: Headers): void {
    const rawCookies = headers.getSetCookie();
    for (const entry of rawCookies) {
      const [pair] = entry.split(';');
      if (!pair) continue;
      const eqIndex = pair.indexOf('=');
      if (eqIndex <= 0) continue;
      const name = pair.slice(0, eqIndex).trim();
      const value = pair.slice(eqIndex + 1).trim();
      if (value === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  /**
   * Purpose: Format stored cookies as an HTTP Cookie request header value.
   * Inputs: None.
   * Outputs: Cookie header string or undefined when empty.
   * Side Effects: None.
   */
  private cookieHeader(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return Array.from(this.cookies.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  /**
   * Purpose: Execute an HTTP JSON request against the test API server.
   * Inputs: Path, HTTP method, optional JSON payload, and optional CSRF override/omission flag.
   * Outputs: Parsed ApiResponse containing status, headers, and JSON body.
   * Side Effects: Performs network I/O and updates stored session cookies.
   */
  async request<T = unknown>(
    path: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: unknown;
      headers?: Record<string, string>;
      includeCsrf?: boolean;
      csrfOverride?: string;
    } = {},
  ): Promise<ApiResponse<T>> {
    const method = options.method ?? 'GET';
    const headers = new Headers();
    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) headers.set(k, v);
    }
    const cookie = this.cookieHeader();
    if (cookie) headers.set('Cookie', cookie);
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    if (options.csrfOverride !== undefined) {
      headers.set('X-CSRF-Token', options.csrfOverride);
    } else if (options.includeCsrf !== false && method !== 'GET' && this.csrfToken) {
      headers.set('X-CSRF-Token', this.csrfToken);
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    this.captureCookies(response.headers);
    const body = (await response.json()) as { data?: T; error?: string };
    return { status: response.status, headers: response.headers, body };
  }

  /**
   * Purpose: Fetch a fresh CSRF token and persist the backing session cookie.
   * Inputs: None.
   * Outputs: The active CSRF token string.
   * Side Effects: Calls GET /api/auth/csrf and updates csrfToken on this client.
   */
  async refreshCsrf(): Promise<string> {
    const res = await this.request<{ token: string }>('/api/auth/csrf');
    assert.equal(res.status, 200);
    assert.ok(res.body.data?.token);
    this.csrfToken = res.body.data.token;
    return this.csrfToken;
  }

  /**
   * Purpose: Authenticate this client using loginId and password and refresh CSRF state.
   * Inputs: loginId and plaintext password.
   * Outputs: None (asserts 200 signedIn response).
   * Side Effects: Creates an authenticated session in MongoDB and updates client cookies/CSRF.
   */
  async loginAs(loginId: string, password: string): Promise<void> {
    await this.refreshCsrf();
    const res = await this.request<{ signedIn: boolean }>('/api/auth/login', {
      method: 'POST',
      body: { loginId, password },
    });
    assert.equal(res.status, 200, `Expected login success for ${loginId}, got ${res.status}: ${res.body.error ?? ''}`);
    assert.equal(res.body.data?.signedIn, true);
    await this.refreshCsrf();
  }
}

/**
 * Purpose: Seed a synthetic user directly in MongoDB for authorization tests.
 * Inputs: loginId, displayName, plaintext password, assignments, and optional status/mustChangePassword/studentId.
 * Outputs: Created Mongoose User document.
 * Side Effects: Inserts a document into the test database users collection.
 */
async function createTestUser(params: {
  loginId: string;
  displayName: string;
  password: string;
  assignments: AssignmentInput[];
  status?: 'active' | 'inactive';
  mustChangePassword?: boolean;
  studentId?: string;
}) {
  const passwordHash = await bcrypt.hash(params.password, 10);
  return User.create({
    loginId: params.loginId,
    displayName: params.displayName,
    passwordHash,
    assignments: params.assignments.map((entry) => ({
      role: entry.role,
      departmentId: entry.departmentId,
      classId: entry.classId,
      permissions: entry.permissions ?? [],
    })),
    status: params.status ?? 'active',
    mustChangePassword: params.mustChangePassword ?? false,
    studentId: params.studentId,
  });
}

describe('Admin & Auth HTTP integration (MongoDB-backed)', () => {
  let server: Server;
  let store: MongoStore;
  let baseUrl = '';

  const adminLogin = 'IT-TEST-01';
  const adminPass = 'AdminPass!2026A';
  const principalLogin = 'PRI-TEST-01';
  const principalPass = 'PrincipalPass!2026A';
  const deanALogin = 'DEA-TEST-A1';
  const deanAPass = 'DeanPass!2026A';
  const hodA1Login = 'HOD-TEST-A1';
  const hodA1Pass = 'HodA1Pass!2026A';
  const hodA2Login = 'HOD-TEST-A2';
  const hodA2Pass = 'HodA2Pass!2026A';
  const hodB1Login = 'HOD-TEST-B1';
  const hodB1Pass = 'HodB1Pass!2026A';
  const mentorLogin = 'MEN-TEST-A1';
  const mentorPass = 'MentorPass!2026A';

  let deptAId = '';
  let deptBId = '';
  let hodA1Id = '';
  let hodA2Id = '';
  let hodB1Id = '';
  let studentCsBId = '';

  before(async () => {
    await mongoose.connect(testMongoUri);
    await mongoose.connection.dropDatabase();
    await Promise.all([
      User.createIndexes(),
      Department.createIndexes(),
      AuditLog.createIndexes(),
      AdminSetting.createIndexes(),
    ]);

    const deptA = await Department.create({ code: 'CSE', name: 'Computer Science' });
    const deptB = await Department.create({ code: 'ECE', name: 'Electronics' });
    deptAId = String(deptA._id);
    deptBId = String(deptB._id);

    await createTestUser({
      loginId: adminLogin,
      displayName: 'IT Cell Admin',
      password: adminPass,
      assignments: [{ role: 'IT_CELL_ADMIN', permissions: ['admin:manage'] }],
    });
    await createTestUser({
      loginId: principalLogin,
      displayName: 'College Principal',
      password: principalPass,
      assignments: [{ role: 'PRINCIPAL' }],
    });
    await createTestUser({
      loginId: deanALogin,
      displayName: 'Dean Engineering',
      password: deanAPass,
      assignments: [{ role: 'DEAN', departmentId: deptA._id }],
    });
    const hodA1 = await createTestUser({
      loginId: hodA1Login,
      displayName: 'HOD CSE One',
      password: hodA1Pass,
      assignments: [{ role: 'HOD', departmentId: deptA._id }],
    });
    const hodA2 = await createTestUser({
      loginId: hodA2Login,
      displayName: 'HOD CSE Two',
      password: hodA2Pass,
      assignments: [{ role: 'HOD', departmentId: deptA._id }],
    });
    const hodB1 = await createTestUser({
      loginId: hodB1Login,
      displayName: 'HOD ECE One',
      password: hodB1Pass,
      assignments: [{ role: 'HOD', departmentId: deptB._id }],
    });
    await createTestUser({
      loginId: mentorLogin,
      displayName: 'Mentor CS-A',
      password: mentorPass,
      assignments: [{ role: 'CLASS_MENTOR', departmentId: deptA._id, classId: 'CS-A' }],
    });
    const studentB = await createTestUser({
      loginId: 'STU-TEST-B1',
      displayName: 'Student CS-B',
      password: 'StudentPass!2026B',
      studentId: 'STU-CSB-001',
      assignments: [{ role: 'STUDENT', departmentId: deptA._id, classId: 'CS-B' }],
    });

    hodA1Id = String(hodA1._id);
    hodA2Id = String(hodA2._id);
    hodB1Id = String(hodB1._id);
    studentCsBId = String(studentB._id);

    store = MongoStore.create({ mongoUrl: testMongoUri, collectionName: 'sessions', ttl: 3600 });
    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: '32kb' }));
    app.use(
      session({
        name: 'college_erp.sid',
        secret: testSessionSecret,
        resave: false,
        saveUninitialized: false,
        store,
        cookie: { httpOnly: true, secure: false, sameSite: 'strict', maxAge: 3600 * 1000, path: '/' },
      }),
    );
    app.use('/api/auth', authRouter);
    app.use('/api/admin', adminRouter);
    app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (error instanceof mongoose.Error.ValidationError) {
        res.status(400).json({ error: 'The submitted data is invalid.' });
        return;
      }
      if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') {
        res.status(400).json({ error: 'The submitted data is invalid.' });
        return;
      }
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        res.status(409).json({ error: 'A record with one of these unique values already exists.' });
        return;
      }
      res.status(500).json({ error: 'An unexpected server error occurred.' });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    if (store) {
      await store.close();
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  test('unauthenticated requests fail with 401 and login requires CSRF token', async () => {
    const client = new TestHttpClient(baseUrl);
    const unauth = await client.request('/api/admin/dashboard');
    assert.equal(unauth.status, 401);

    const noCsrfLogin = await client.request('/api/auth/login', {
      method: 'POST',
      body: { loginId: adminLogin, password: adminPass },
    });
    assert.equal(noCsrfLogin.status, 403);

    const csrfRes = await client.request<{ token: string }>('/api/auth/csrf');
    assert.equal(csrfRes.status, 200);
    assert.equal(csrfRes.headers.get('cache-control'), 'no-store');
    assert.ok(csrfRes.body.data?.token);
    client.csrfToken = csrfRes.body.data.token;

    const badId = await client.request('/api/auth/login', {
      method: 'POST',
      body: { loginId: 'NON-EXISTENT-ID', password: 'WrongPassword123' },
    });
    assert.equal(badId.status, 401);
    assert.equal(badId.body.error, 'Invalid Login ID or password.');

    const badPass = await client.request('/api/auth/login', {
      method: 'POST',
      body: { loginId: adminLogin, password: 'WrongPassword123' },
    });
    assert.equal(badPass.status, 401);
    assert.equal(badPass.body.error, 'Invalid Login ID or password.');
  });

  test('failed login rate limiter blocks after 5 failed attempts for a single loginId', async () => {
    const targetId = 'RATE-LOCK-01';
    await createTestUser({
      loginId: targetId,
      displayName: 'Rate Limited User',
      password: 'ValidPassword!2026',
      assignments: [{ role: 'STAFF' }],
    });

    const client = new TestHttpClient(baseUrl);
    await client.refreshCsrf();
    for (let attempt = 0; attempt < 5; attempt++) {
      const failed = await client.request('/api/auth/login', {
        method: 'POST',
        body: { loginId: targetId, password: 'WrongPassword!99' },
      });
      assert.equal(failed.status, 401);
    }

    const blocked = await client.request('/api/auth/login', {
      method: 'POST',
      body: { loginId: targetId, password: 'ValidPassword!2026' },
    });
    assert.equal(blocked.status, 429);
  });

  test('every admin mutation route rejects missing or mismatched CSRF token with 403', async () => {
    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);

    const mutations: Array<{ path: string; method: 'POST' | 'PUT' | 'PATCH'; body: unknown }> = [
      { path: '/api/admin/departments', method: 'POST', body: { code: 'MECH', name: 'Mechanical' } },
      { path: `/api/admin/departments/${deptAId}`, method: 'PATCH', body: { description: 'Updated' } },
      { path: `/api/admin/departments/${deptAId}/hod`, method: 'PATCH', body: { loginId: hodA1Login } },
      { path: '/api/admin/users', method: 'POST', body: { displayName: 'Blocked Staff', role: 'STAFF' } },
      { path: `/api/admin/users/${hodA1Id}/status`, method: 'PATCH', body: { status: 'inactive' } },
      { path: `/api/admin/users/${hodA1Id}/reset-password`, method: 'POST', body: {} },
      { path: '/api/admin/settings/delegation', method: 'PUT', body: { delegationRules: [] } },
    ];

    for (const item of mutations) {
      const missingCsrf = await admin.request(item.path, {
        method: item.method,
        body: item.body,
        includeCsrf: false,
      });
      assert.equal(missingCsrf.status, 403, `Expected 403 without CSRF for ${item.method} ${item.path}`);

      const wrongCsrf = await admin.request(item.path, {
        method: item.method,
        body: item.body,
        csrfOverride: 'invalid-csrf-token',
      });
      assert.equal(wrongCsrf.status, 403, `Expected 403 with wrong CSRF for ${item.method} ${item.path}`);
    }
  });

  test('temporary password gate blocks portal access until password is changed', async () => {
    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);

    const created = await admin.request<{ loginId: string; initialPassword: string }>('/api/admin/users', {
      method: 'POST',
      body: { displayName: 'New Dept Staff', role: 'STAFF', departmentId: deptAId },
    });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('cache-control'), 'no-store');
    assert.ok(created.body.data?.loginId);
    assert.ok(created.body.data?.initialPassword);

    const staff = new TestHttpClient(baseUrl);
    await staff.loginAs(created.body.data.loginId, created.body.data.initialPassword);

    const meBefore = await staff.request<{ mustChangePassword: boolean }>('/api/auth/me');
    assert.equal(meBefore.status, 200);
    assert.equal(meBefore.body.data?.mustChangePassword, true);

    const blocked = await staff.request('/api/admin/departments');
    assert.equal(blocked.status, 403);

    const changed = await staff.request<{ changed: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: { currentPassword: created.body.data.initialPassword, newPassword: 'StaffNewPass!2026A' },
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.data?.changed, true);

    const meAfter = await staff.request<{ mustChangePassword: boolean }>('/api/auth/me');
    assert.equal(meAfter.status, 200);
    assert.equal(meAfter.body.data?.mustChangePassword, false);
  });

  test('department CRUD enforces role scope, partial unique code index, and HOD validation', async () => {
    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);

    const created = await admin.request<{ _id: string; code: string }>('/api/admin/departments', {
      method: 'POST',
      body: { code: 'civil', name: 'Civil Engineering' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data?.code, 'CIVIL');

    const duplicate = await admin.request('/api/admin/departments', {
      method: 'POST',
      body: { code: 'CIVIL', name: 'Duplicate Civil' },
    });
    assert.equal(duplicate.status, 409);

    await Department.updateOne({ _id: created.body.data?._id }, { $set: { deletedAt: new Date(), status: 'inactive' } });
    const reusedAfterSoftDelete = await admin.request<{ code: string }>('/api/admin/departments', {
      method: 'POST',
      body: { code: 'CIVIL', name: 'Civil Engineering Reopened' },
    });
    assert.equal(reusedAfterSoftDelete.status, 201);

    const hod = new TestHttpClient(baseUrl);
    await hod.loginAs(hodA1Login, hodA1Pass);

    assert.equal((await hod.request('/api/admin/departments', { method: 'POST', body: { code: 'BIO', name: 'BioTech' } })).status, 403);
    assert.equal((await hod.request(`/api/admin/departments/${deptAId}`, { method: 'PATCH', body: { status: 'inactive' } })).status, 403);
    assert.equal((await hod.request(`/api/admin/departments/${deptBId}`)).status, 404);
    assert.equal((await hod.request(`/api/admin/departments/${deptAId}`)).status, 200);
    assert.equal((await hod.request(`/api/admin/departments/${deptBId}`, { method: 'PATCH', body: { description: 'Cross dept' } })).status, 404);
    assert.equal((await hod.request(`/api/admin/departments/${deptAId}`, { method: 'PATCH', body: { description: 'CSE updated' } })).status, 200);

    const invalidHod = await admin.request(`/api/admin/departments/${deptAId}/hod`, {
      method: 'PATCH',
      body: { loginId: hodB1Login },
    });
    assert.equal(invalidHod.status, 400);

    const validHod = await admin.request<{ loginId: string }>(`/api/admin/departments/${deptAId}/hod`, {
      method: 'PATCH',
      body: { loginId: hodA1Login },
    });
    assert.equal(validHod.status, 200);
    assert.equal(validHod.body.data?.loginId, hodA1Login);

    const auditEntry = await AuditLog.findOne({ action: 'DEPARTMENT_HOD_ASSIGNED', targetId: deptAId }).lean();
    assert.ok(auditEntry);
    assert.equal(auditEntry.targetLabel, hodA1Login);
  });

  test('user provisioning, visibility, peer-HOD denial, cross-dept denial, and class mentor scope work end-to-end', async () => {
    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);

    assert.equal((await admin.request('/api/admin/users', { method: 'POST', body: { displayName: 'Rogue Admin', role: 'IT_CELL_ADMIN' } })).status, 403);
    assert.equal((await admin.request('/api/admin/users', { method: 'POST', body: { displayName: 'Parent Requires Guardian Link', role: 'PARENT' } })).status, 400);
    assert.equal((await admin.request('/api/admin/users', { method: 'POST', body: { displayName: 'Bad HOD', role: 'HOD', departmentId: deptAId, studentId: 'S-1' } })).status, 400);
    assert.equal((await admin.request('/api/admin/users', { method: 'POST', body: { displayName: 'Incomplete Student', role: 'STUDENT', departmentId: deptAId } })).status, 400);

    const principal = new TestHttpClient(baseUrl);
    await principal.loginAs(principalLogin, principalPass);
    const principalUsers = await principal.request<UserListData>('/api/admin/users');
    assert.equal(principalUsers.status, 200);
    assert.equal(principalUsers.body.data?.items.some((u) => u.loginId === adminLogin), false);
    assert.equal(principalUsers.body.data?.items.every((u) => u.passwordHash === undefined), true);

    const hodA1 = new TestHttpClient(baseUrl);
    await hodA1.loginAs(hodA1Login, hodA1Pass);

    assert.equal((await hodA1.request(`/api/admin/users/${hodA2Id}/status`, { method: 'PATCH', body: { status: 'inactive' } })).status, 404);
    assert.equal((await hodA1.request(`/api/admin/users/${hodA2Id}/reset-password`, { method: 'POST', body: {} })).status, 404);
    assert.equal((await hodA1.request(`/api/admin/users/${hodB1Id}/status`, { method: 'PATCH', body: { status: 'inactive' } })).status, 404);
    assert.equal((await hodA1.request('/api/admin/users', { method: 'POST', body: { displayName: 'Cross Dept Faculty', role: 'FACULTY', departmentId: deptBId } })).status, 403);
    assert.equal((await hodA1.request(`/api/admin/users/${hodA1Id}/status`, { method: 'PATCH', body: { status: 'inactive' } })).status, 403);
    assert.equal((await hodA1.request(`/api/admin/users/${hodA1Id}/reset-password`, { method: 'POST', body: {} })).status, 403);

    const facultyCreated = await hodA1.request<{ loginId: string }>('/api/admin/users', {
      method: 'POST',
      body: { displayName: 'CSE Faculty Member', role: 'FACULTY', departmentId: deptAId },
    });
    assert.equal(facultyCreated.status, 201);

    const mentor = new TestHttpClient(baseUrl);
    await mentor.loginAs(mentorLogin, mentorPass);

    assert.equal((await mentor.request('/api/admin/users', { method: 'POST', body: { displayName: 'Wrong Class Student', role: 'STUDENT', departmentId: deptAId, classId: 'CS-B', studentId: 'STU-CSA-999' } })).status, 403);
    assert.equal((await mentor.request('/api/admin/users', { method: 'POST', body: { displayName: 'Not Allowed Faculty', role: 'FACULTY', departmentId: deptAId } })).status, 403);
    assert.equal((await mentor.request(`/api/admin/users/${studentCsBId}/status`, { method: 'PATCH', body: { status: 'inactive' } })).status, 404);

    const mentorStudent = await mentor.request<{ loginId: string }>('/api/admin/users', {
      method: 'POST',
      body: { displayName: 'Student CS-A One', role: 'STUDENT', departmentId: deptAId, classId: 'CS-A', studentId: 'STU-CSA-001' },
    });
    assert.equal(mentorStudent.status, 201);

    const mentorVisible = await mentor.request<UserListData>('/api/admin/users');
    assert.equal(mentorVisible.status, 200);
    assert.equal(mentorVisible.body.data?.items.some((u) => u.loginId === mentorStudent.body.data?.loginId), true);
    assert.equal(mentorVisible.body.data?.items.some((u) => u.loginId === 'STU-TEST-B1'), false);

    const mentorRoleFilterBypass = await mentor.request<UserListData>('/api/admin/users?role=CLASS_MENTOR');
    assert.equal(mentorRoleFilterBypass.status, 200);
    assert.equal(mentorRoleFilterBypass.body.data?.items.length, 0);
  });

  test('password reset invalidates all active sessions of the target user in MongoDB', async () => {
    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);

    const staff = new TestHttpClient(baseUrl);
    const staffUser = await createTestUser({
      loginId: 'STF-SESS-01',
      displayName: 'Session Reset Target',
      password: 'StaffSession!2026A',
      assignments: [{ role: 'STAFF', departmentId: new mongoose.Types.ObjectId(deptAId) }],
    });
    await staff.loginAs('STF-SESS-01', 'StaffSession!2026A');
    assert.equal((await staff.request('/api/auth/me')).status, 200);

    const reset = await admin.request<{ loginId: string; initialPassword: string }>(`/api/admin/users/${String(staffUser._id)}/reset-password`, {
      method: 'POST',
      body: {},
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.headers.get('cache-control'), 'no-store');
    assert.ok(reset.body.data?.initialPassword);

    const afterReset = await staff.request('/api/auth/me');
    assert.equal(afterReset.status, 401);

    await staff.loginAs('STF-SESS-01', reset.body.data.initialPassword);
    const meWithTemp = await staff.request<{ mustChangePassword: boolean }>('/api/auth/me');
    assert.equal(meWithTemp.status, 200);
    assert.equal(meWithTemp.body.data?.mustChangePassword, true);
  });

  test('delegation narrowing blocks previously allowed grants and rejects widening', async () => {
    const principal = new TestHttpClient(baseUrl);
    await principal.loginAs(principalLogin, principalPass);
    assert.equal((await principal.request('/api/admin/settings/delegation')).status, 403);

    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);

    const widenAttempt = await admin.request('/api/admin/settings/delegation', {
      method: 'PUT',
      headers: { 'X-Step-Up-Password': adminPass },
      body: { delegationRules: [{ actorRole: 'HOD', assignableRoles: ['IT_CELL_ADMIN'] }] },
    });
    assert.equal(widenAttempt.status, 400);

    const narrow = await admin.request('/api/admin/settings/delegation', {
      method: 'PUT',
      headers: { 'X-Step-Up-Password': adminPass },
      body: { delegationRules: [{ actorRole: 'HOD', assignableRoles: ['STAFF'] }] },
    });
    assert.equal(narrow.status, 200);

    const hodA1 = new TestHttpClient(baseUrl);
    await hodA1.loginAs(hodA1Login, hodA1Pass);

    assert.equal((await hodA1.request('/api/admin/users', { method: 'POST', body: { displayName: 'Blocked Faculty', role: 'FACULTY', departmentId: deptAId } })).status, 403);
    assert.equal((await hodA1.request('/api/admin/users', { method: 'POST', body: { displayName: 'Allowed Staff', role: 'STAFF', departmentId: deptAId } })).status, 201);
  });

  test('dashboard counts and audit logs stay scoped by role', async () => {
    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);
    const adminDash = await admin.request<DashboardData>('/api/admin/dashboard');
    assert.equal(adminDash.status, 200);
    assert.ok((adminDash.body.data?.students.value ?? 0) >= 2);
    assert.equal(adminDash.body.data?.courses.value, null);
    assert.equal(adminDash.body.data?.feeCollection.value, null);

    const hodB1 = new TestHttpClient(baseUrl);
    await hodB1.loginAs(hodB1Login, hodB1Pass);
    const hodBDash = await hodB1.request<DashboardData>('/api/admin/dashboard');
    assert.equal(hodBDash.status, 200);
    assert.equal(hodBDash.body.data?.departments.value, 1);
    assert.equal(hodBDash.body.data?.students.value, 0);

    const adminLogs = await admin.request<{ items: Array<{ actorLabel: string }> }>('/api/admin/audit-logs');
    assert.equal(adminLogs.status, 200);
    assert.ok(adminLogs.body.data?.items.length);

    const hodBLogs = await hodB1.request<{ items: Array<{ actorLabel: string }> }>('/api/admin/audit-logs');
    assert.equal(hodBLogs.status, 200);
    assert.equal(hodBLogs.body.data?.items.every((entry) => entry.actorLabel === hodB1Login), true);
  });

  test('department catalog returns live counts, programs, classes, mentors, and fixed timetable', async () => {
    const admin = new TestHttpClient(baseUrl);
    await admin.loginAs(adminLogin, adminPass);

    const prog = await admin.request<{ _id: string; code: string }>('/api/admin/programs', {
      method: 'POST',
      body: {
        code: 'BCA-CAT-1',
        name: 'Bachelor of Computer Applications',
        degreeType: 'UG',
        departmentId: deptAId,
        durationSemesters: 6,
        description: 'Applied software engineering, databases, and cloud labs.',
        highlights: ['Cloud Lab', 'Capstone Project'],
        eligibility: '10+2 with Math',
        totalSeats: 60,
      },
    });
    assert.equal(prog.status, 201);
    const programId = prog.body.data?._id;
    assert.ok(programId);

    const course = await admin.request<{ id: string }>('/api/admin/academics', {
      method: 'POST',
      body: {
        courseCode: 'BCA-CAT-301',
        title: 'Distributed Systems',
        credits: 4,
        departmentId: deptAId,
        programId,
        classId: 'BCA-CAT-A',
        section: 'A',
        semester: 3,
        facultyName: 'Dr. Catalog Tester',
        description: 'Covers consensus, replication, and microservices.',
        highlights: ['Hands-on Lab'],
      },
    });
    assert.equal(course.status, 201);

    const slot = await admin.request<{ id: string }>('/api/admin/timetable', {
      method: 'POST',
      body: {
        classId: 'BCA-CAT-A',
        semester: 3,
        dayOfWeek: 'MON',
        startTime: '10:00',
        endTime: '11:00',
        courseCode: 'BCA-CAT-301',
        courseTitle: 'Distributed Systems',
        facultyName: 'Dr. Catalog Tester',
        room: 'Room 301',
        slotType: 'lecture',
      },
    });
    assert.equal(slot.status, 201);

    const listRes = await admin.request<{
      items: Array<{ _id: string; programCount?: number; courseCount?: number; classCount?: number; studentCount?: number }>;
    }>('/api/admin/departments?limit=50');
    assert.equal(listRes.status, 200);
    const deptA = listRes.body.data?.items.find((d) => d._id === deptAId);
    assert.ok(deptA);
    assert.ok((deptA.programCount ?? 0) >= 1);
    assert.ok((deptA.courseCount ?? 0) >= 1);
    assert.ok((deptA.classCount ?? 0) >= 1);

    const overview = await admin.request<{
      leadership: { hod: { loginId: string; staffDetails?: { designation?: string } } | null; deans: Array<{ loginId: string }> };
      counts: { programs: number; courses: number; classes: number; timetableSlots: number };
      programs: Array<{ code: string; description: string; highlights: string[]; totalSeats: number; courseCount: number }>;
      courses: Array<{ courseCode: string; programCode: string; section: string; description: string }>;
      classes: Array<{ classId: string; courseCount: number; timetableCount: number }>;
      students: Array<{ studentId: string; admissionBatch: string; attendancePercent: number | null; guardianPhone: string }>;
      timetable: Array<{ courseCode: string; classId: string }>;
    }>(`/api/admin/departments/${deptAId}/overview`);
    assert.equal(overview.status, 200);
    assert.ok(overview.body.data?.leadership);
    assert.ok((overview.body.data?.counts.programs ?? 0) >= 1);
    assert.ok((overview.body.data?.counts.courses ?? 0) >= 1);
    assert.ok((overview.body.data?.counts.classes ?? 0) >= 1);
    // Regression check: TimetableSlot has no departmentId field; catalog must still return matching slots.
    assert.equal(overview.body.data?.timetable.some((t) => t.courseCode === 'BCA-CAT-301' && t.classId === 'BCA-CAT-A'), true);
    const matchedProg = overview.body.data?.programs.find((p) => p.code === 'BCA-CAT-1');
    assert.equal(matchedProg?.totalSeats, 60);
    assert.equal(matchedProg?.courseCount, 1);
    const matchedCourse = overview.body.data?.courses.find((c) => c.courseCode === 'BCA-CAT-301');
    assert.equal(matchedCourse?.programCode, 'BCA-CAT-1');
    assert.equal(matchedCourse?.section, 'A');
    assert.equal(overview.body.data?.classes.some((cl) => cl.classId === 'BCA-CAT-A' && cl.timetableCount >= 1), true);

    // Cross-department RBAC: HOD of Dept B cannot inspect Dept A overview.
    const hodB1 = new TestHttpClient(baseUrl);
    await hodB1.loginAs(hodB1Login, hodB1Pass);
    assert.equal((await hodB1.request(`/api/admin/departments/${deptAId}/overview`)).status, 404);
  });
});
