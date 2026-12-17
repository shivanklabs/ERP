import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: '../../.env' });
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
import { studentRouter } from '../../../modules/dev-student/backend/src/routes.js';
import { libraryRouter } from '../../../modules/saurabh-library/backend/src/routes.js';
import { registerGuardianLinkVerifier, registerSaurabhLibraryContracts } from '../../../modules/saurabh-library/backend/src/contracts.js';
import { parentRouter } from '../../../modules/shivank-parent/backend/src/routes.js';
import { isVerifiedLibraryGuardian } from '../../../modules/shivank-parent/backend/src/services/parentService.js';
import { examRouter } from '../../../modules/nishta-exam/backend/src/routes.js';
import { initExamContractProvider } from '../../../modules/nishta-exam/backend/src/examContractProvider.js';

import { financeRouter } from '../../../modules/yash-finance/backend/routes.js';
import { initFinance } from '../../../modules/yash-finance/backend/contracts.js';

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
app.use(cors({ origin: webOrigin, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-File-Name'] }));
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
app.use('/api/student', studentRouter);
app.use('/api/library', libraryRouter);
app.use('/api/parent', parentRouter);
app.use('/api/exam', examRouter);
app.use('/api/finance', financeRouter);
app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof mongoose.Error.ValidationError) { res.status(400).json({ error: 'The submitted data is invalid.' }); return; }
  if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') { res.status(400).json({ error: 'The submitted data is invalid.' }); return; }
  if (error && typeof error === 'object' && 'code' in error && error.code === 11000) { res.status(409).json({ error: 'A record with one of these unique values already exists.' }); return; }
  console.error('Request failed:', error instanceof Error ? error.message : 'Unknown error');
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

await mongoose.connect(mongoUri);
app.listen(port, '127.0.0.1', () => console.log(`College ERP API listening on http://127.0.0.1:${port}`));
