import { randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: '../../.env' });
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import express from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import helmet from 'helmet';
import mongoose from 'mongoose';
import '../../../shared/academics-core/index.js';
import { startNotificationOutboxWorker, stopNotificationOutboxWorker } from '../../../shared/utils/notificationOutbox.js';
import { createCompressionMiddleware } from './middleware/compression.js';
import { InMemoryCacheAdapter, type CacheAdapter } from '../../../shared/auth/backend/cacheAdapter.js';
import { authRouter } from './routes/auth.js';
import { quickSearchRouter } from './routes/quickSearch.js';
import { createWebsitePublicRouter } from '../../../modules/shivank-admin/backend/src/websitePublicRoutes.js';
import { createFacultyAccountRequestPublicRouter } from '../../../modules/shivank-admin/backend/src/facultyAccountRequestRoutes.js';
import { adminRouter } from '../../../modules/shivank-admin/backend/src/routes.js';
import { User } from '../../../modules/shivank-admin/database/models/User.js';
import { WebsiteContentModel } from '../../../modules/shivank-admin/database/models/WebsiteContent.js';
import { defaultWebsiteContent } from '../../../modules/shivank-admin/shared/websiteContent.js';
import { studentRouter } from '../../../modules/dev-student/backend/src/routes.js';
import { libraryRouter } from '../../../modules/saurabh-library/backend/src/routes.js';
import { registerGuardianLinkVerifier, registerSaurabhLibraryContracts } from '../../../modules/saurabh-library/backend/src/contracts.js';
import { registerLibraryAdminContract } from '../../../modules/saurabh-library/backend/src/adminContract.js';
import { registerExamAdminContract } from '../../../modules/nishta-exam/backend/src/adminContract.js';
import { registerFinanceAdminContract } from '../../../modules/yash-finance/backend/adminContract.js';
import { registerStudentAdminContract } from '../../../modules/dev-student/backend/src/adminContract.js';
import { registerParentAdminContract } from '../../../modules/shivank-parent/backend/src/adminContract.js';
import { registerCommunicationAdminContract } from '../../../modules/communication/backend/src/adminContract.js';
import { registerFacultyAdminContract } from '../../../modules/shivank-faculty/backend/src/adminContract.js';
import { registerQrAttendanceAdminContract } from '../../../modules/qr-attendance/backend/src/adminContract.js';
import { createQrAttendanceRouter } from '../../../modules/qr-attendance/backend/src/routes.js';
import { parentRouter } from '../../../modules/shivank-parent/backend/src/routes.js';
import { facultyRouter } from '../../../modules/shivank-faculty/backend/src/routes.js';
import { isVerifiedLibraryGuardian } from '../../../modules/shivank-parent/backend/src/services/parentService.js';
import { AdminSetting } from '../../../modules/shivank-admin/database/models/AdminSetting.js';
import { SystemErrorEvent } from '../../../modules/shivank-admin/database/models/SystemErrorEvent.js';
import {
  detectModuleFromPath,
  sanitizeRequestPath,
  shouldBlockPortalRequest,
  type PortalControlsPolicy,
  type PortalToggleKey,
} from '../../../modules/shivank-admin/backend/src/incidentHelpers.js';
import { examRouter } from '../../../modules/nishta-exam/backend/src/routes.js';
import { initExamContractProvider } from '../../../modules/nishta-exam/backend/src/examContractProvider.js';

import { financeRouter } from '../../../modules/yash-finance/backend/routes.js';
import { initFinance } from '../../../modules/yash-finance/backend/contracts.js';
import { createCommunicationRouter } from '../../../modules/communication/backend/src/routes.js';
import { attachCommunicationWs, closeCommunicationWs } from '../../../modules/communication/backend/src/wsHub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Purpose: Resolve allowed browser origins from WEB_ORIGIN, RENDER_EXTERNAL_URL, or local Vite default.
 * Inputs: Environment variables WEB_ORIGIN and RENDER_EXTERNAL_URL.
 * Outputs: Normalized array of allowed origin strings without trailing slashes.
 * Side Effects: None.
 */
function resolveAllowedOrigins(): string[] {
  const configured = process.env.WEB_ORIGIN?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || 'http://localhost:5173';
  return configured
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/**
 * Purpose: Locate the built Vite frontend directory (apps/web/dist) across dev and compiled dist execution paths.
 * Inputs: None.
 * Outputs: Absolute directory path containing index.html, or null if not built.
 * Side Effects: Checks filesystem paths synchronously once at startup.
 */
function resolveWebDistDir(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../../../../apps/web/dist'),
    path.resolve(__dirname, '../../../../apps/web/dist'),
    path.resolve(__dirname, '../../../apps/web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), '../../apps/web/dist'),
  ];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return null;
}

/**
 * Purpose: Ensure default public website content exists on first boot against an empty MongoDB database and optionally bootstrap an initial IT Cell admin when configured via env.
 * Inputs: Environment variables BOOTSTRAP_ADMIN_LOGIN and BOOTSTRAP_ADMIN_PASSWORD.
 * Outputs: Promise<void>.
 * Side Effects: Inserts initial WebsiteContent document only if absent; creates initial IT_CELL_ADMIN only when none exists and both bootstrap env vars satisfy policy.
 */
async function ensureInitialProductionState(): Promise<void> {
  await WebsiteContentModel.updateOne(
    { key: 'public-site' },
    { $setOnInsert: { key: 'public-site', content: defaultWebsiteContent, revision: 1, updatedBy: null } },
    { upsert: true },
  );

  const bootstrapLogin = process.env.BOOTSTRAP_ADMIN_LOGIN?.trim().toUpperCase();
  const bootstrapPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!bootstrapLogin || !bootstrapPassword) return;
  if (bootstrapPassword.length < 16) {
    console.warn('Skipping BOOTSTRAP_ADMIN creation: BOOTSTRAP_ADMIN_PASSWORD must be at least 16 characters.');
    return;
  }
  if (await User.exists({ 'assignments.role': 'IT_CELL_ADMIN', deletedAt: null })) return;

  await User.create({
    loginId: bootstrapLogin,
    displayName: 'IT Cell Administrator',
    passwordHash: await bcrypt.hash(bootstrapPassword, 12),
    status: 'active',
    mustChangePassword: false,
    assignments: [{ role: 'IT_CELL_ADMIN', permissions: ['admin:manage'] }],
  });
  console.log(`Initial IT Cell administrator provisioned from environment with login ID ${bootstrapLogin}.`);
}

const isProduction = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST?.trim() || (isProduction ? '0.0.0.0' : '127.0.0.1');
const mongoUri = process.env.MONGODB_URI;
const sessionSecret = process.env.SESSION_SECRET;
const allowedOrigins = resolveAllowedOrigins();
if (!mongoUri) throw new Error('MONGODB_URI is required.');
if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32 || sessionSecret === 'replace-with-at-least-32-random-bytes') throw new Error('SESSION_SECRET must be a non-placeholder value containing at least 32 bytes. Copy .env.example and set a random local value.');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', isProduction ? 1 : false);
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'connect-src': ["'self'", 'ws:', 'wss:'],
    },
  },
}));
app.use(cors({
  origin(origin, callback) {
    if (!origin) { callback(null, true); return; }
    const normalized = origin.replace(/\/+$/, '');
    callback(null, allowedOrigins.includes(normalized));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-File-Name'],
  exposedHeaders: ['X-Server-Time-Ms'],
}));
app.use(createCompressionMiddleware());
// Explicit higher JSON limits strictly for legitimate CMS rich-content and bulk import routes;
// all other routes stay protected by the global 32kb cap below.
app.use('/api/admin/website', express.json({ limit: '5mb' }));
app.use('/api/comm/notices/attachments', express.json({ limit: '5mb' }));
app.use('/api/admin/data', express.json({ limit: '2mb' }));
app.use('/api/faculty/hod/students/bulk-update', express.json({ limit: '2mb' }));
app.use('/api/library/manage/books/bulk', express.json({ limit: '2mb' }));
app.use('/api/library/manage/mappings/bulk', express.json({ limit: '2mb' }));
app.use(express.json({ limit: '32kb' }));
const parsedPoolSize = Number(process.env.MONGODB_MAX_POOL_SIZE ?? 20);
const maxPoolSize = Number.isFinite(parsedPoolSize) && parsedPoolSize >= 5 ? Math.floor(parsedPoolSize) : 20;
await mongoose.connect(mongoUri, {
  maxPoolSize,
  minPoolSize: Math.min(2, maxPoolSize),
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
});
const sessionStore = MongoStore.create({
  client: mongoose.connection.getClient() as unknown as Parameters<typeof MongoStore.create>[0]['client'],
  collectionName: 'sessions',
  ttl: 60 * 60 * 8,
  touchAfter: 3600,
  autoRemove: 'native',
});
app.use(session({
  name: 'college_erp.sid',
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: { httpOnly: true, secure: isProduction, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000, path: '/' },
}));

registerSaurabhLibraryContracts();
registerLibraryAdminContract();
registerExamAdminContract();
registerFinanceAdminContract();
registerStudentAdminContract();
registerParentAdminContract();
registerCommunicationAdminContract();
registerFacultyAdminContract();
registerQrAttendanceAdminContract();
initFinance();
registerGuardianLinkVerifier({ isVerifiedGuardian: isVerifiedLibraryGuardian });
initExamContractProvider();

const publicInquiryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many inquiry submissions. Try again later.' },
});

const CONTROLS_CACHE_MS = 10_000;
const CONTROLS_CACHE_KEY = 'portal-controls';
const portalControlsCache: CacheAdapter<PortalControlsPolicy> = new InMemoryCacheAdapter<PortalControlsPolicy>(4);
let lastKnownControls: PortalControlsPolicy | null = null;
const DEFAULT_CONTROLS: PortalControlsPolicy = {
  maintenanceMode: false,
  maintenanceMessage: '',
  modules: { faculty: true, attendance: true, student: true, library: true, parent: true, exam: true, finance: true, comm: true },
};

/**
 * Purpose: Read cached portal-controls policy from MongoDB via CacheAdapter with a 10s TTL (Redis-ready).
 * Inputs: None.
 * Outputs: PortalControlsPolicy object (falls back to last known or safe enabled defaults on read failure).
 * Side Effects: Periodically queries AdminSetting 'portal-controls' and updates portalControlsCache.
 */
async function getCachedPortalControls(): Promise<PortalControlsPolicy> {
  const cached = portalControlsCache.get(CONTROLS_CACHE_KEY);
  if (cached) return cached;
  try {
    const saved = await AdminSetting.findOne({ key: 'portal-controls' }).lean();
    const raw = saved?.value as Partial<PortalControlsPolicy> | undefined;
    const value: PortalControlsPolicy = {
      maintenanceMode: typeof raw?.maintenanceMode === 'boolean' ? raw.maintenanceMode : DEFAULT_CONTROLS.maintenanceMode,
      maintenanceMessage: typeof raw?.maintenanceMessage === 'string' ? raw.maintenanceMessage.slice(0, 300) : '',
      modules: {
        faculty: typeof raw?.modules?.faculty === 'boolean' ? raw.modules.faculty : true,
        attendance: typeof raw?.modules?.attendance === 'boolean' ? raw.modules.attendance : true,
        student: typeof raw?.modules?.student === 'boolean' ? raw.modules.student : true,
        library: typeof raw?.modules?.library === 'boolean' ? raw.modules.library : true,
        parent: typeof raw?.modules?.parent === 'boolean' ? raw.modules.parent : true,
        exam: typeof raw?.modules?.exam === 'boolean' ? raw.modules.exam : true,
        finance: typeof raw?.modules?.finance === 'boolean' ? raw.modules.finance : true,
        comm: typeof raw?.modules?.comm === 'boolean' ? raw.modules.comm : true,
      },
    };
    portalControlsCache.set(CONTROLS_CACHE_KEY, value, CONTROLS_CACHE_MS);
    lastKnownControls = value;
    return value;
  } catch {
    return lastKnownControls ?? DEFAULT_CONTROLS;
  }
}

/**
 * Purpose: Enforce maintenance mode and per-module kill-switch toggles on portal routers while exempting IT_CELL_ADMIN.
 * Inputs: Target PortalToggleKey.
 * Outputs: Express middleware returning 503 when blocked or calling next().
 * Side Effects: Reads cached policy and checks the session user's role only when a block is active.
 */
function portalAvailabilityGuard(moduleKey: PortalToggleKey): express.RequestHandler {
  return async (req, res, next) => {
    try {
      const controls = await getCachedPortalControls();
      if (!controls.maintenanceMode && controls.modules[moduleKey] !== false) {
        next();
        return;
      }
      let isItCellAdmin = false;
      if (req.session.userId && mongoose.isValidObjectId(req.session.userId)) {
        const account = await User.findOne({ _id: req.session.userId, status: 'active', deletedAt: null })
          .select('assignments.role')
          .lean();
        isItCellAdmin = Boolean(account?.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN'));
      }
      const decision = shouldBlockPortalRequest(controls, moduleKey, isItCellAdmin);
      if (decision.blocked) {
        res.status(503).json({ error: decision.message });
        return;
      }
      next();
    } catch {
      const controls = lastKnownControls ?? DEFAULT_CONTROLS;
      if (controls.maintenanceMode) {
        res.status(503).json({ error: controls.maintenanceMessage || 'System is temporarily under maintenance.' });
        return;
      }
      next();
    }
  };
}

/**
 * Purpose: Assign a short correlation ID to every API request and emit a structured warning when an API call exceeds 500ms.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: None.
 * Side Effects: Sets res.locals.requestId and X-Request-Id header; logs [SLOW_API] warnings on slow /api requests.
 */
const SLOW_API_THRESHOLD_MS = 500;
app.use((req, res, next) => {
  const requestId = `REQ-${randomBytes(4).toString('hex').toUpperCase()}`;
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  if (req.originalUrl.startsWith('/api/')) {
    const startedAt = performance.now();
    res.on('finish', () => {
      const durationMs = Math.round(performance.now() - startedAt);
      if (durationMs >= SLOW_API_THRESHOLD_MS) {
        console.warn(`[SLOW_API] ${requestId} ${req.method} ${sanitizeRequestPath(req.originalUrl)} ${res.statusCode} ${durationMs}ms`);
      }
    });
  }
  next();
});

const DB_READY_LABELS: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/**
 * Purpose: Expose a DB-aware readiness/health check returning 200 only when MongoDB is connected and answers ping, plus safe runtime telemetry.
 * Inputs: Express Request, Response.
 * Outputs: JSON { data: { status, db, dbState, uptimeSeconds, memoryMb } }.
 * Side Effects: Sends lightweight db.admin().ping() when connected (2s timeout).
 */
app.get('/api/health', async (_req, res) => {
  const readyState = mongoose.connection.readyState;
  const dbState = DB_READY_LABELS[readyState] ?? 'unknown';
  let isHealthy = false;
  if (readyState === 1 && mongoose.connection.db) {
    try {
      await Promise.race([
        mongoose.connection.db.admin().ping(),
        new Promise((_, reject) => {
          const t = setTimeout(() => reject(new Error('DB ping timeout')), 2000);
          t.unref?.();
        }),
      ]);
      isHealthy = true;
    } catch {
      isHealthy = false;
    }
  }
  const mem = process.memoryUsage();
  res.status(isHealthy ? 200 : 503).json({
    data: {
      status: isHealthy ? 'ok' : 'degraded',
      db: dbState,
      dbState,
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: {
        rss: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        heapUsed: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      },
    },
  });
});
app.use('/api/auth', authRouter);
app.use('/api/quick-search', quickSearchRouter);
app.use('/api/public', createWebsitePublicRouter(publicInquiryLimiter));
app.use('/api/public', createFacultyAccountRequestPublicRouter(publicInquiryLimiter));
const testPurgeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  keyGenerator: (req) => (req.session?.userId ? `user:${req.session.userId}` : `ip:${ipKeyGenerator(req.ip ?? '')}`),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many delete requests. Please wait a few minutes before trying again.' },
});
app.delete('/api/admin/users/:userId/test-purge', testPurgeLimiter);
app.use('/api/admin', adminRouter);
const commWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  keyGenerator: (req) => (req.session?.userId ? `user:${req.session.userId}` : `ip:${ipKeyGenerator(req.ip ?? '')}`),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many messages sent. Please wait a moment.' },
});

app.use('/api/faculty', portalAvailabilityGuard('faculty'), facultyRouter);
app.use('/api/student', portalAvailabilityGuard('student'), studentRouter);
app.use('/api/library', portalAvailabilityGuard('library'), libraryRouter);
app.use('/api/parent', portalAvailabilityGuard('parent'), parentRouter);
app.use('/api/exam', portalAvailabilityGuard('exam'), examRouter);
app.use('/api/finance', portalAvailabilityGuard('finance'), financeRouter);
const qrMarkLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  keyGenerator: (req) => (req.session?.userId ? `user:${req.session.userId}` : `ip:${ipKeyGenerator(req.ip ?? '')}`),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many attendance scan attempts. Please wait a moment.' },
});

app.use('/api/comm', portalAvailabilityGuard('comm'), createCommunicationRouter(commWriteLimiter));
app.use('/api/attendance', portalAvailabilityGuard('attendance'), createQrAttendanceRouter(qrMarkLimiter));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Route not found.' }));

const webDistDir = isProduction || process.env.SERVE_WEB === 'true' ? resolveWebDistDir() : null;
if (webDistDir) {
  app.use('/assets', express.static(path.join(webDistDir, 'assets'), { index: false, maxAge: '1y', immutable: true }));
  app.use('/images', express.static(path.join(webDistDir, 'images'), { index: false, maxAge: '30d' }));
  app.use(express.static(webDistDir, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
} else {
  app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
}

app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : `REQ-${randomBytes(4).toString('hex').toUpperCase()}`;
  let statusCode = 500;
  let errorType = 'UnhandledError';
  let publicMessage = 'An unexpected server error occurred.';
  if (error instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    errorType = 'MongooseValidationError';
    publicMessage = 'The submitted data is invalid.';
  } else if (error instanceof mongoose.Error.CastError) {
    statusCode = 400;
    errorType = 'MongooseCastError';
    publicMessage = 'Invalid resource identifier.';
  } else if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') {
    statusCode = 400;
    errorType = 'ZodValidationError';
    publicMessage = 'The submitted data is invalid.';
  } else if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
    statusCode = 409;
    errorType = 'DuplicateKeyError';
    publicMessage = 'A record with one of these unique values already exists.';
  }
  const summary = (error instanceof Error ? error.message : 'Unknown error').slice(0, 240);
  const actorLoginId = typeof (res.locals.actor as { loginId?: unknown } | undefined)?.loginId === 'string'
    ? (res.locals.actor as { loginId: string }).loginId
    : null;
  if (statusCode >= 500 || statusCode === 409) {
    void SystemErrorEvent.create({
      requestId,
      module: detectModuleFromPath(req.originalUrl || req.path),
      method: req.method.slice(0, 12),
      path: sanitizeRequestPath(req.originalUrl || req.path),
      statusCode,
      errorType,
      messageSummary: statusCode >= 500 ? summary : publicMessage,
      actorLoginId,
    }).catch(() => undefined);
  }
  if (statusCode >= 500) {
    console.error(`Request failed [${requestId}]:`, summary);
  }
  res.status(statusCode).json({ error: publicMessage, requestId });
});

await ensureInitialProductionState();
const httpServer = createServer(app);
attachCommunicationWs({
  server: httpServer,
  store: sessionStore,
  sessionSecret,
  allowedOrigins,
});
httpServer.listen(port, host, () => console.log(`College ERP API listening on http://${host}:${port}${webDistDir ? ' (serving web UI + API)' : ''} (WS: /api/comm/ws)`));
startNotificationOutboxWorker(5_000);

let shuttingDown = false;
/**
 * Purpose: Gracefully drain HTTP connections, close active WebSocket clients, and disconnect MongoDB on SIGTERM/SIGINT.
 * Inputs: OS termination signal name.
 * Outputs: None.
 * Side Effects: Stops listener, closes WS hub, disconnects Mongoose, and exits cleanly within 8 seconds.
 */
function handleShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down gracefully…`);
  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10_000);
  forceTimer.unref?.();

  stopNotificationOutboxWorker();
  closeCommunicationWs();
  httpServer.close(() => {
    void mongoose.disconnect()
      .catch((err: unknown) => {
        console.error('MongoDB disconnect error during shutdown:', err instanceof Error ? err.message : 'unknown');
      })
      .finally(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      });
  });
}

process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGINT', () => handleShutdown('SIGINT'));
