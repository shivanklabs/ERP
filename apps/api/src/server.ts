import { randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: '../../.env' });
import cors from 'cors';
import express from 'express';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { authRouter } from './routes/auth.js';
import { adminRouter } from '../../../modules/shivank-admin/backend/src/routes.js';
import { studentRouter } from '../../../modules/dev-student/backend/src/routes.js';
import { libraryRouter } from '../../../modules/saurabh-library/backend/src/routes.js';
import { registerGuardianLinkVerifier, registerSaurabhLibraryContracts } from '../../../modules/saurabh-library/backend/src/contracts.js';
import { parentRouter } from '../../../modules/shivank-parent/backend/src/routes.js';
import { isVerifiedLibraryGuardian } from '../../../modules/shivank-parent/backend/src/services/parentService.js';
import { AdminSetting } from '../../../modules/shivank-admin/database/models/AdminSetting.js';
import { SystemErrorEvent } from '../../../modules/shivank-admin/database/models/SystemErrorEvent.js';
import { User } from '../../../modules/shivank-admin/database/models/User.js';
import {
  detectModuleFromPath,
  sanitizeRequestPath,
  shouldBlockPortalRequest,
  type PortalControlsPolicy,
  type PortalToggleKey,
} from '../../../modules/shivank-admin/backend/src/incidentHelpers.js';

const port = Number(process.env.PORT ?? 3000);
const mongoUri = process.env.MONGODB_URI;
const sessionSecret = process.env.SESSION_SECRET;
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
if (!mongoUri) throw new Error('MONGODB_URI is required.');
if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32 || sessionSecret === 'replace-with-at-least-32-random-bytes') throw new Error('SESSION_SECRET must be a non-placeholder value containing at least 32 bytes. Copy .env.example and set a random local value.');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: webOrigin, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'X-CSRF-Token'] }));
app.use(express.json({ limit: '32kb' }));
app.use(session({
  name: 'college_erp.sid',
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({ mongoUrl: mongoUri, collectionName: 'sessions', ttl: 60 * 60 * 8, autoRemove: 'native' }),
  cookie: { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000, path: '/' },
}));

registerSaurabhLibraryContracts();
registerGuardianLinkVerifier({ isVerifiedGuardian: isVerifiedLibraryGuardian });

const CONTROLS_CACHE_MS = 10_000;
let cachedControls: { value: PortalControlsPolicy; expiresAt: number } | null = null;
const DEFAULT_CONTROLS: PortalControlsPolicy = {
  maintenanceMode: false,
  maintenanceMessage: '',
  modules: { student: true, library: true, parent: true, exam: false, finance: false },
};

/**
 * Purpose: Read cached portal-controls policy from MongoDB with a short 10s TTL to avoid per-request DB load.
 * Inputs: None.
 * Outputs: PortalControlsPolicy object (falls back to safe enabled defaults on read failure).
 * Side Effects: Periodically queries AdminSetting 'portal-controls' and updates in-memory cache.
 */
async function getCachedPortalControls(): Promise<PortalControlsPolicy> {
  if (cachedControls && cachedControls.expiresAt > Date.now()) return cachedControls.value;
  try {
    const saved = await AdminSetting.findOne({ key: 'portal-controls' }).lean();
    const raw = saved?.value as Partial<PortalControlsPolicy> | undefined;
    const value: PortalControlsPolicy = {
      maintenanceMode: typeof raw?.maintenanceMode === 'boolean' ? raw.maintenanceMode : DEFAULT_CONTROLS.maintenanceMode,
      maintenanceMessage: typeof raw?.maintenanceMessage === 'string' ? raw.maintenanceMessage.slice(0, 300) : '',
      modules: {
        student: typeof raw?.modules?.student === 'boolean' ? raw.modules.student : true,
        library: typeof raw?.modules?.library === 'boolean' ? raw.modules.library : true,
        parent: typeof raw?.modules?.parent === 'boolean' ? raw.modules.parent : true,
        exam: typeof raw?.modules?.exam === 'boolean' ? raw.modules.exam : false,
        finance: typeof raw?.modules?.finance === 'boolean' ? raw.modules.finance : false,
      },
    };
    cachedControls = { value, expiresAt: Date.now() + CONTROLS_CACHE_MS };
    return value;
  } catch {
    return cachedControls?.value ?? DEFAULT_CONTROLS;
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
      if (req.session.userId) {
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
      next();
    }
  };
}

/**
 * Purpose: Assign a short correlation ID to every API request for incident reporting and lookup.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: None.
 * Side Effects: Sets res.locals.requestId and X-Request-Id response header.
 */
app.use((_req, res, next) => {
  const requestId = `REQ-${randomBytes(4).toString('hex').toUpperCase()}`;
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
});

app.get('/api/health', (_req, res) => res.json({ data: { status: 'ok' } }));
app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/student', portalAvailabilityGuard('student'), studentRouter);
app.use('/api/library', portalAvailabilityGuard('library'), libraryRouter);
app.use('/api/parent', portalAvailabilityGuard('parent'), parentRouter);
app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : `REQ-${randomBytes(4).toString('hex').toUpperCase()}`;
  let statusCode = 500;
  let errorType = 'UnhandledError';
  let publicMessage = 'An unexpected server error occurred.';
  if (error instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    errorType = 'MongooseValidationError';
    publicMessage = 'The submitted data is invalid.';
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

await mongoose.connect(mongoUri);
app.listen(port, '127.0.0.1', () => console.log(`College ERP API listening on http://127.0.0.1:${port}`));
