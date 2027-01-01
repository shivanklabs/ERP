import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { disconnectUserSockets } from '../../../../modules/communication/backend/src/wsHub.js';
import { AuditLog } from '../../../../modules/shivank-admin/database/models/AuditLog.js';
import { PasswordResetCode } from '../../../../modules/shivank-admin/database/models/PasswordResetCode.js';
import { User } from '../../../../modules/shivank-admin/database/models/User.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { createCsrfToken, csrfMatches, deleteUserSessions, recordUserSession, removeUserSessionIndex, requireAuthenticated, STEP_UP_WINDOW_MS, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';

export const authRouter = Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  skipSuccessfulRequests: true,
  // Composite ip + loginId prevents one mistyping student from locking out an entire college Wi-Fi NAT IP.
  keyGenerator: (req) => {
    const loginId = typeof req.body?.loginId === 'string' ? req.body.loginId.trim().toUpperCase() : 'UNKNOWN';
    return `${ipKeyGenerator(req.ip ?? '')}:${loginId}`;
  },
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many failed sign-in attempts for this account from your network. Please wait a few minutes and try again.' },
});
const loginIdLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // High distributed ceiling prevents a single bad actor from trivially locking out a Principal/HOD campus-wide.
  limit: 50,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const loginId = typeof req.body?.loginId === 'string' ? req.body.loginId.trim().toUpperCase() : '';
    return loginId ? `login:${loginId}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
  handler: (req, res) => {
    const loginId = typeof req.body?.loginId === 'string' ? req.body.loginId.trim().toUpperCase() : 'UNKNOWN';
    console.warn(`[SECURITY_ALERT] Distributed failed login spike detected for loginId=${loginId} from ip=${req.ip ?? 'unknown'}`);
    res.status(429).json({ error: 'Too many failed sign-in attempts for this Login ID. Please wait a few minutes and try again.' });
  },
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});
const credentialsSchema = z.object({ loginId: z.string().trim().min(1).max(40), password: z.string().min(1).max(200) });
const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(6).max(200) });
const updateLoginIdSchema = z.object({
  newLoginId: z
    .string()
    .trim()
    .min(3, 'Login ID must be at least 3 characters.')
    .max(40, 'Login ID must be at most 40 characters.')
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/, 'Use only letters, numbers, dot (.), underscore (_), or hyphen (-).'),
});
const updateNotificationChannelSchema = z.object({
  channel: z.enum(['email', 'whatsapp', 'sms', 'in_app']),
});
const forgotRequestSchema = z.object({
  email: z.string().trim().max(254).optional(),
  phone: z.string().trim().max(30).optional(),
  channel: z.enum(['email', 'whatsapp', 'sms']).default('email'),
});
const forgotResetSchema = z.object({
  email: z.string().trim().max(254).optional(),
  phone: z.string().trim().max(30).optional(),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
  newPassword: z.string().min(6, 'Password must be at least 6 characters.').max(200).optional().or(z.literal('')),
});
const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\D/g, '').slice(-10) : '';
    return `${ipKeyGenerator(req.ip ?? '')}:${phone || email || 'anon'}`;
  },
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many recovery attempts. Try again later.' },
});
const forgotAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 6,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const phoneDigits = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\D/g, '').slice(-10) : '';
    if (phoneDigits.length === 10) return `forgot-phone:${phoneDigits}`;
    if (email) return `forgot-email:${email}`;
    return `forgot-ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many recovery attempts for this account. Please wait 15 minutes and try again.' },
});
const loginIdChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => (req.session.userId ? `lid:${req.session.userId}` : `ip:${ipKeyGenerator(req.ip ?? '')}`),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many Login ID change attempts. Please wait a few minutes.' },
});
const RESERVED_LOGIN_PREFIXES: Array<{ prefix: string; allowedRoles: string[] }> = [
  { prefix: 'ADMIN', allowedRoles: ['IT_CELL_ADMIN'] },
  { prefix: 'IT', allowedRoles: ['IT_CELL_ADMIN'] },
  { prefix: 'PRINCIPAL', allowedRoles: ['PRINCIPAL', 'IT_CELL_ADMIN'] },
  { prefix: 'DEAN', allowedRoles: ['DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'] },
  { prefix: 'HOD', allowedRoles: ['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'] },
  { prefix: 'EXAM', allowedRoles: ['EXAM_ADMIN', 'IT_CELL_ADMIN'] },
  { prefix: 'FINANCE', allowedRoles: ['IT_CELL_ADMIN'] },
  { prefix: 'LIB', allowedRoles: ['IT_CELL_ADMIN'] },
];

authRouter.get('/csrf', (req, res) => {
  if (!req.session.csrfToken) req.session.csrfToken = createCsrfToken();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { token: req.session.csrfToken } });
});

/**
 * Purpose: Authenticate user credentials and return specific errors for unknown ID, deactivated account, or wrong password.
 * Inputs: Request body { loginId, password } and X-CSRF-Token header.
 * Outputs: JSON { data: { signedIn: true } } on success, or 401/403 with exact failure reason.
 * Side Effects: Regenerates session, sets userId and csrfToken in session store.
 */
authRouter.post('/login', (req, res, next) => {
  if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
    return;
  }
  next();
}, loginLimiter, loginIdLimiter, async (req, res, next) => {
  try {
    const input = credentialsSchema.parse(req.body);
    const account = await User.findOne({ loginId: input.loginId.toUpperCase(), deletedAt: null }).select('+passwordHash');
    // Generic error message prevents Login ID enumeration.
    if (!account) { res.status(401).json({ error: 'Invalid Login ID or password.' }); return; }
    if (account.status !== 'active') { res.status(403).json({ error: 'This account is deactivated. Contact the administrator.' }); return; }
    const valid = await bcrypt.compare(input.password, account.passwordHash);
    if (!valid) { res.status(401).json({ error: 'Invalid Login ID or password.' }); return; }
    await new Promise<void>((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
    const loginAt = new Date().toISOString();
    req.session.userId = String(account._id);
    req.session.csrfToken = createCsrfToken();
    req.session.loginAt = loginAt;
    void recordUserSession(String(account._id), req.sessionID).catch(() => undefined);
    const primaryRole = account.assignments?.[0]?.role ?? 'USER';
    const userAgent = String(req.header('user-agent') ?? '').slice(0, 160);
    void AuditLog.create({
      action: 'USER_LOGIN',
      actorId: account._id,
      actorLabel: account.loginId,
      targetId: String(account._id),
      targetLabel: account.loginId,
      summary: `${account.displayName} (${primaryRole}) signed in.`,
      metadata: { event: 'LOGIN', loginAt, role: primaryRole, userAgent },
    }).catch(() => undefined);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { signedIn: true } });
  } catch (error) { next(error); }
});

authRouter.get('/me', requireAuthenticated, (req, res) => {
  const actor = res.locals.actor as Actor;
  const accountId = actor.id;
  const isItCellAdmin = actor.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN');
  void User.findById(accountId).select('mustChangePassword').lean().then((account) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        ...actor,
        mustChangePassword: account?.mustChangePassword ?? false,
        ...(isItCellAdmin ? { allowTestHardDelete: process.env.ALLOW_TEST_HARD_DELETE !== 'false' } : {}),
      },
    });
  }).catch(() => res.status(500).json({ error: 'Could not load account.' }));
});

/**
 * Purpose: Verify the authenticated user's current password and grant a 5-minute step-up authorization window
 * for high-blast-radius mutations (finance ledger reversals, budget changes, exam unlock, admin role grants).
 * Inputs: Request body { password } and valid X-CSRF-Token header.
 * Outputs: JSON { data: { verified: true, expiresAt } }.
 * Side Effects: Stores stepUpUntil timestamp in req.session.
 */
authRouter.post('/step-up', requireAuthenticated, async (req, res, next) => {
  try {
    if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
      res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
      return;
    }
    const { password } = z.object({ password: z.string().min(1).max(200) }).strict().parse(req.body ?? {});
    const account = await User.findOne({ _id: req.session.userId, status: 'active', deletedAt: null }).select('+passwordHash').lean();
    if (!account || !(await bcrypt.compare(password, account.passwordHash))) {
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }
    const expiresAt = Date.now() + STEP_UP_WINDOW_MS;
    req.session.stepUpUntil = expiresAt;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { verified: true, expiresAt: new Date(expiresAt).toISOString() } });
  } catch (error) { next(error); }
});

authRouter.post('/change-password', requireAuthenticated, async (req, res, next) => {
  try {
    if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) { res.status(403).json({ error: 'Security token expired. Refresh and try again.' }); return; }
    const input = changePasswordSchema.parse(req.body);
    const account = await User.findById(req.session.userId).select('+passwordHash');
    if (!account || !(await bcrypt.compare(input.currentPassword, account.passwordHash))) { res.status(400).json({ error: 'Current password is incorrect.' }); return; }
    if (input.currentPassword === input.newPassword) { res.status(400).json({ error: 'Choose a password different from the current password.' }); return; }
    account.passwordHash = await bcrypt.hash(input.newPassword, 12);
    account.mustChangePassword = false;
    await account.save();
    await deleteUserSessions(String(account._id), req.sessionID);
    disconnectUserSockets(String(account._id), 'Password changed');
    const preservedLoginAt = req.session.loginAt ?? new Date().toISOString();
    await new Promise<void>((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
    req.session.userId = String(account._id);
    req.session.csrfToken = createCsrfToken();
    req.session.loginAt = preservedLoginAt;
    void recordUserSession(String(account._id), req.sessionID).catch(() => undefined);
    res.json({ data: { changed: true } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Allow an authenticated user (e.g. faculty) to customize their own Login ID / username.
 * Inputs: Request body { newLoginId } and valid X-CSRF-Token header.
 * Outputs: JSON { data: { loginId } } on success, or 409 if already taken.
 * Side Effects: Updates User.loginId and writes an AuditLog entry.
 */
authRouter.post('/update-login-id', requireAuthenticated, loginIdChangeLimiter, async (req, res, next) => {
  try {
    if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
      res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
      return;
    }
    const actor = res.locals.actor as Actor;
    const input = updateLoginIdSchema.parse(req.body ?? {});
    const normalized = input.newLoginId.toUpperCase();
    if (normalized === actor.loginId.toUpperCase()) {
      res.json({ data: { loginId: normalized, unchanged: true } });
      return;
    }
    const actorRoles = new Set((actor.assignments ?? []).map((a) => a.role));
    const blockedPrefix = RESERVED_LOGIN_PREFIXES.find(
      ({ prefix, allowedRoles }) =>
        (normalized === prefix || normalized.startsWith(`${prefix}-`) || normalized.startsWith(`${prefix}_`) || normalized.startsWith(`${prefix}.`)) &&
        !allowedRoles.some((r) => actorRoles.has(r)),
    );
    if (blockedPrefix) {
      res.status(403).json({ error: `Login ID cannot start with reserved prefix "${blockedPrefix.prefix}". Choose a personal Login ID.` });
      return;
    }
    const taken = await User.exists({ loginId: normalized, _id: { $ne: actor.id } });
    if (taken) {
      res.status(409).json({ error: 'This Login ID is already taken. Choose another one.' });
      return;
    }
    const account = await User.findById(actor.id);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const oldLoginId = account.loginId;
    account.loginId = normalized;
    await account.save();
    void AuditLog.create({
      action: 'LOGIN_ID_UPDATED',
      actorId: account._id,
      actorLabel: normalized,
      targetId: String(account._id),
      targetLabel: normalized,
      summary: `${account.displayName} changed Login ID from ${oldLoginId} to ${normalized}.`,
      metadata: { oldLoginId, newLoginId: normalized },
    }).catch(() => undefined);
    res.json({ data: { loginId: normalized } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Persist the authenticated user's single preferred notification channel (email, whatsapp, sms, or in_app).
 * Inputs: Request body { channel } and valid X-CSRF-Token header.
 * Outputs: JSON { data: { preferredNotificationChannel } }.
 * Side Effects: Updates User.preferredNotificationChannel.
 */
authRouter.post('/update-notification-channel', requireAuthenticated, async (req, res, next) => {
  try {
    if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
      res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
      return;
    }
    const actor = res.locals.actor as Actor;
    const input = updateNotificationChannelSchema.parse(req.body ?? {});
    const account = await User.findByIdAndUpdate(
      actor.id,
      { $set: { preferredNotificationChannel: input.channel } },
      { new: true, runValidators: true },
    ).select('preferredNotificationChannel').lean();
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ data: { preferredNotificationChannel: account.preferredNotificationChannel } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Verify that the email exists on an active User account (primary or alternate email), then send a 6-digit OTP strictly via the user's preferred channel and report exact delivery failure if unsent.
 * Inputs: Request body { email }.
 * Outputs: 200 with delivery confirmation, 404 if email is not registered, or 502/503 with exact dispatch failure reason.
 * Side Effects: Stores a bcrypt-hashed 15-minute OTP in PasswordResetCode and invokes the configured webhook.
 */
authRouter.post('/forgot/request', (req, res, next) => {
  if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh the page and try again.' });
    return;
  }
  next();
}, forgotLimiter, forgotAccountLimiter, async (req, res, next) => {
  try {
    const input = forgotRequestSchema.parse(req.body ?? {});
    const isPhoneChannel = input.channel === 'whatsapp' || input.channel === 'sms';
    const rawEmail = (input.email ?? '').trim().toLowerCase();
    const rawPhoneDigits = (input.phone ?? '').replace(/\D/g, '');
    const last10 = rawPhoneDigits.length >= 10 ? rawPhoneDigits.slice(-10) : '';

    if (isPhoneChannel && !last10) {
      res.status(400).json({ error: 'Enter a valid 10+ digit registered mobile number.' });
      return;
    }
    if (!isPhoneChannel && (!rawEmail || !rawEmail.includes('@'))) {
      res.status(400).json({ error: 'Enter a valid registered email address.' });
      return;
    }

    let account = null as null | {
      _id: unknown;
      loginId: string;
      displayName: string;
      email?: string | null;
      staffDetails?: { phone?: string | null } | null;
    };

    if (isPhoneChannel) {
      const phoneRegex = new RegExp(`${last10.split('').join('[\\s-]*')}$`);
      account = await User.findOne({
        'staffDetails.phone': { $regex: phoneRegex },
        status: 'active',
        deletedAt: null,
      })
        .select('_id loginId displayName email staffDetails.phone')
        .lean();

      if (!account) {
        const studentProfile = await StudentProfile.findOne({
          phone: { $regex: phoneRegex },
          deletedAt: null,
        })
          .select('studentId')
          .lean();
        if (studentProfile?.studentId) {
          account = await User.findOne({
            studentId: studentProfile.studentId,
            status: 'active',
            deletedAt: null,
          })
            .select('_id loginId displayName email staffDetails.phone')
            .lean();
        }
      }
    } else {
      account = await User.findOne({
        $or: [
          { email: rawEmail },
          { 'staffDetails.alternateEmail': rawEmail },
        ],
        status: 'active',
        deletedAt: null,
      })
        .select('_id loginId displayName email staffDetails.phone')
        .lean();
    }

    if (!account) {
      // Generic 200 prevents email/mobile account enumeration.
      res.json({
        data: {
          sent: true,
          channel: input.channel,
          dispatch: [],
          message: 'If an active account matches those details, a 6-digit recovery code has been queued for delivery.',
        },
      });
      return;
    }

    const existingOtp = await PasswordResetCode.findOne({
      userId: account._id,
      usedAt: null,
      createdAt: { $gt: new Date(Date.now() - 60_000) },
    })
      .select('createdAt')
      .lean();
    if (existingOtp) {
      res.status(429).json({ error: 'A recovery code was already sent just now. Please wait 60 seconds before requesting a new code.' });
      return;
    }

    const code = String(randomInt(100000, 1000000));
    const codeHash = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const lookupKey = isPhoneChannel ? `phone:${last10}` : rawEmail;
    await PasswordResetCode.deleteMany({ userId: account._id, usedAt: null });
    const createdOtp = await PasswordResetCode.create({
      userId: account._id,
      email: lookupKey,
      codeHash,
      expiresAt,
    });

    const loginUrl = `${resolveErpPublicUrl()}/erp`;
    const targetPhone = isPhoneChannel
      ? (input.phone?.trim() || account.staffDetails?.phone || undefined)
      : (account.staffDetails?.phone || undefined);
    const message = [
      `Hello ${account.displayName},`,
      `Your CampusOS ERP recovery code is: ${code} (valid for 15 minutes).`,
      `Your Login ID is: ${account.loginId}`,
      `Open ${loginUrl} to verify the code and set a new password if needed.`,
    ].join('\n');

    const queued = await enqueueNotificationOutbox({
      recipientName: account.displayName,
      email: rawEmail || account.email || undefined,
      phone: targetPhone,
      subject: 'CampusOS ERP Recovery Code & Login ID',
      message,
      preferredChannel: input.channel,
    });
    const dispatch = [{ channel: input.channel, status: 'SENT' as const, detail: `Queued via NotificationOutbox (${queued.id})` }];
    const primaryResult = dispatch[0];

    res.json({
      data: {
        sent: true,
        channel: primaryResult.channel,
        dispatch,
        message: `Account verified. A 6-digit recovery code has been queued for delivery via ${primaryResult.channel.toUpperCase()}.`,
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Verify a 6-digit recovery OTP (by email or mobile number) to return the user's Login ID and optionally set a new password.
 * Inputs: Request body { email?, phone?, code, newPassword? }.
 * Outputs: JSON { data: { loginId, passwordUpdated } }.
 * Side Effects: Marks OTP used, increments failed attempts, optionally updates User.passwordHash and records AuditLog.
 */
authRouter.post('/forgot/reset', (req, res, next) => {
  if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh the page and try again.' });
    return;
  }
  next();
}, forgotLimiter, forgotAccountLimiter, async (req, res, next) => {
  try {
    const input = forgotResetSchema.parse(req.body ?? {});
    const rawEmail = (input.email ?? '').trim().toLowerCase();
    const rawPhoneDigits = (input.phone ?? '').replace(/\D/g, '');
    const last10 = rawPhoneDigits.length >= 10 ? rawPhoneDigits.slice(-10) : '';
    const lookupKey = last10 ? `phone:${last10}` : rawEmail;
    if (!lookupKey) {
      res.status(400).json({ error: 'Provide the registered email or mobile number used to request the code.' });
      return;
    }
    const record = await PasswordResetCode.findOne({
      email: lookupKey,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    })
      .select('+codeHash')
      .sort({ createdAt: -1 });

    if (!record) {
      res.status(400).json({ error: 'Recovery code is invalid or expired. Request a new code.' });
      return;
    }
    if (record.attempts >= 5) {
      record.usedAt = new Date();
      await record.save();
      res.status(429).json({ error: 'Too many invalid attempts. Request a new code.' });
      return;
    }

    const matches = await bcrypt.compare(input.code, record.codeHash);
    if (!matches) {
      record.attempts += 1;
      await record.save();
      res.status(400).json({ error: 'Incorrect recovery code. Please try again.' });
      return;
    }

    const account = await User.findOne({ _id: record.userId, status: 'active', deletedAt: null }).select('+passwordHash');
    if (!account) {
      res.status(404).json({ error: 'Account not found or deactivated.' });
      return;
    }

    record.usedAt = new Date();
    await record.save();

    let passwordUpdated = false;
    if (input.newPassword && input.newPassword.length >= 6) {
      account.passwordHash = await bcrypt.hash(input.newPassword, 12);
      account.mustChangePassword = false;
      await account.save();
      await deleteUserSessions(String(account._id));
      disconnectUserSockets(String(account._id), 'Password reset');
      passwordUpdated = true;
    }

    void AuditLog.create({
      action: passwordUpdated ? 'PASSWORD_RECOVERED_BY_CODE' : 'LOGIN_ID_RECOVERED_BY_CODE',
      actorId: account._id,
      actorLabel: account.loginId,
      targetId: String(account._id),
      targetLabel: account.loginId,
      summary: passwordUpdated
        ? `${account.displayName} recovered Login ID and set a new password via email code.`
        : `${account.displayName} recovered Login ID via email code.`,
    }).catch(() => undefined);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        loginId: account.loginId,
        passwordUpdated,
        message: passwordUpdated
          ? `Your Login ID is ${account.loginId} and your new password has been saved.`
          : `Your Login ID is ${account.loginId}.`,
      },
    });
  } catch (error) { next(error); }
});

authRouter.post('/logout', requireAuthenticated, (req, res) => {
  if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) { res.status(403).json({ error: 'Security token expired. Refresh and try again.' }); return; }
  const actor = res.locals.actor as Actor;
  const loginAt = req.session.loginAt ?? null;
  const logoutAt = new Date().toISOString();
  const durationMinutes =
    loginAt && !Number.isNaN(Date.parse(loginAt))
      ? Math.max(0, Math.round((Date.parse(logoutAt) - Date.parse(loginAt)) / 60000))
      : null;
  const userAgent = String(req.header('user-agent') ?? '').slice(0, 160);
  const destroyedSessionId = req.sessionID;
  req.session.destroy((error) => {
    if (error) { res.status(500).json({ error: 'Could not end the session.' }); return; }
    void removeUserSessionIndex(destroyedSessionId);
    disconnectUserSockets(actor.id, 'Signed out');
    void AuditLog.create({
      action: 'USER_LOGOUT',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: actor.id,
      targetLabel: actor.loginId,
      summary:
        durationMinutes !== null
          ? `${actor.displayName} signed out after ${durationMinutes} min.`
          : `${actor.displayName} signed out.`,
      metadata: { event: 'LOGOUT', loginAt, logoutAt, durationMinutes, userAgent },
    }).catch(() => undefined);
    res.clearCookie('college_erp.sid', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' });
    res.json({ data: { signedOut: true } });
  });
});

/**
 * Purpose: Generate a random 6-character alphanumeric password for new or reset accounts.
 * Inputs: None.
 * Outputs: 6-character string from an unambiguous alphanumeric alphabet.
 * Side Effects: None.
 */
export function generateTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < 6; i += 1) {
    result += alphabet[randomInt(alphabet.length)];
  }
  return result;
}
