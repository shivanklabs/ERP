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
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { authRouter } from './routes/auth.js';
import { createWebsitePublicRouter } from '../../../modules/shivank-admin/backend/src/websitePublicRoutes.js';
import { adminRouter } from '../../../modules/shivank-admin/backend/src/routes.js';
import { User } from '../../../modules/shivank-admin/database/models/User.js';
import { WebsiteContentModel } from '../../../modules/shivank-admin/database/models/WebsiteContent.js';
import { defaultWebsiteContent } from '../../../modules/shivank-admin/shared/websiteContent.js';
import { studentRouter } from '../../../modules/dev-student/backend/src/routes.js';
import { libraryRouter } from '../../../modules/saurabh-library/backend/src/routes.js';
import { registerGuardianLinkVerifier, registerSaurabhLibraryContracts } from '../../../modules/saurabh-library/backend/src/contracts.js';
import { parentRouter } from '../../../modules/shivank-parent/backend/src/routes.js';
import { facultyRouter } from '../../../modules/shivank-faculty/backend/src/routes.js';
import { isVerifiedLibraryGuardian } from '../../../modules/shivank-parent/backend/src/services/parentService.js';
import { examRouter } from '../../../modules/nishta-exam/backend/src/routes.js';
import { initExamContractProvider } from '../../../modules/nishta-exam/backend/src/examContractProvider.js';

import { financeRouter } from '../../../modules/yash-finance/backend/routes.js';
import { initFinance } from '../../../modules/yash-finance/backend/contracts.js';
import { createCommunicationRouter } from '../../../modules/communication/backend/src/routes.js';
import { attachCommunicationWs } from '../../../modules/communication/backend/src/wsHub.js';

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
}));
app.use(express.json({ limit: '32kb' }));
const sessionStore = MongoStore.create({ mongoUrl: mongoUri, collectionName: 'sessions', ttl: 60 * 60 * 8, autoRemove: 'native' });
app.use(session({
  name: 'college_erp.sid',
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: { httpOnly: true, secure: isProduction, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000, path: '/' },
}));

registerSaurabhLibraryContracts();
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

app.get('/api/health', (_req, res) => res.json({ data: { status: 'ok' } }));
app.use('/api/auth', authRouter);
app.use('/api/public', createWebsitePublicRouter(publicInquiryLimiter));
app.use('/api/admin', adminRouter);
app.use('/api/faculty', facultyRouter);
app.use('/api/student', studentRouter);
app.use('/api/library', libraryRouter);
app.use('/api/parent', parentRouter);
const commWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many messages sent. Please wait a moment.' },
});

app.use('/api/exam', examRouter);
app.use('/api/finance', financeRouter);
app.use('/api/comm', createCommunicationRouter(commWriteLimiter));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Route not found.' }));

const webDistDir = isProduction || process.env.SERVE_WEB === 'true' ? resolveWebDistDir() : null;
if (webDistDir) {
  app.use(express.static(webDistDir, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
} else {
  app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
}

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof mongoose.Error.ValidationError) { res.status(400).json({ error: 'The submitted data is invalid.' }); return; }
  if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') { res.status(400).json({ error: 'The submitted data is invalid.' }); return; }
  if (error && typeof error === 'object' && 'code' in error && error.code === 11000) { res.status(409).json({ error: 'A record with one of these unique values already exists.' }); return; }
  console.error('Request failed:', error instanceof Error ? error.message : 'Unknown error');
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

await mongoose.connect(mongoUri);
await ensureInitialProductionState();
const httpServer = createServer(app);
attachCommunicationWs({
  server: httpServer,
  store: sessionStore,
  sessionSecret,
  allowedOrigins,
});
httpServer.listen(port, host, () => console.log(`College ERP API listening on http://${host}:${port}${webDistDir ? ' (serving web UI + API)' : ''} (WS: /api/comm/ws)`));
