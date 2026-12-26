import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { getServerConfig, getServerDb } from '../lib/env';
import { getInstitutionSettingsWithRedis, redisPeekRateBuckets } from '../lib/redis';
import {
  createTotpSetup,
  decryptMfaSecret,
  encryptMfaSecret,
  generateRecoveryCodes,
  hashOpaqueSecret,
  hashPasswordArgon2id,
  maskEmail,
  sha256Hex,
  verifyPasswordArgon2id,
  verifyTotpCode,
} from '../lib/crypto';
import {
  appendSetCookieHeader,
  clearTrustedDeviceCookie,
  consumeRateLimit,
  getIpHash,
  getUserAgentLabel,
  logSecurityEvent,
  readJsonBody,
  runInBackground,
  sendJson,
  verifyTurnstileServer,
} from '../lib/http';
import {
  forgetCurrentTrustedDevice,
  issueOrRotateStudentTrustedDevice,
  listTrustedDevicesForUser,
  revokeTrustedDeviceById,
  revokeTrustedDevicesForUser,
  verifyStudentTrustedDevice,
} from '../services/trustedDevices';
import {
  consumeChallengeAuthorizationToken,
  createOtpChallenge,
  verifyOtpChallenge,
} from '../services/otp';
import { sendTransactionalEmail } from '../services/brevo';
import {
  createNativeAuthorizationCode,
  exchangeNativeAuthorizationCode,
  revokeNativeRefreshToken,
  rotateNativeRefreshToken,
} from '../services/nativeAuth';
import {
  createServerSession,
  getSessionFromRequest,
  promoteRestrictedSession,
  revokeCurrentSession,
  revokeUserSessions,
  verifyCsrfHeader,
} from '../services/sessions';

const COMMON_PASSWORDS = new Set([
  '123456789012',
  'password1234',
  'password12345',
  'attendify123',
  'attendify1234',
  'qwertyuiop12',
  'admin1234567',
  'student12345',
  'teacher12345',
]);

function isStrongServerPassword(password: string): { ok: boolean; error?: string } {
  if (password.length < 12 || password.length > 128) {
    return { ok: false, error: 'Password must be between 12 and 128 characters.' };
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase()) || /^(\w)\1{7,}$/.test(password.toLowerCase())) {
    return { ok: false, error: 'Choose a less predictable password or longer passphrase.' };
  }
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 3 && password.length < 16) {
    return {
      ok: false,
      error: 'Include at least 3 character types (uppercase, lowercase, digit, symbol) or a 16+ character passphrase.',
    };
  }
  return { ok: true };
}

const StartRegistrationSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  rollNumber: z.string().trim().min(1).max(40),
  prnNumber: z.string().trim().min(2).max(40),
  courseId: z.string().uuid(),
  academicYearId: z.string().uuid(),
  semesterId: z.string().uuid(),
  divisionId: z.string().uuid(),
  turnstileToken: z.string().optional(),
});

const VerifyOtpSchema = z.object({
  challengeId: z.string().uuid(),
  email: z.string().trim().email(),
  otp: z.string().trim(),
});

const CompleteRegistrationSchema = z.object({
  registrationToken: z.string().min(16),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  rollNumber: z.string().trim().min(1).max(40),
  prnNumber: z.string().trim().min(2).max(40),
  courseId: z.string().uuid(),
  academicYearId: z.string().uuid(),
  semesterId: z.string().uuid(),
  divisionId: z.string().uuid(),
  password: z.string().min(12).max(128),
});

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().optional().default(true),
  turnstileToken: z.string().optional(),
  deviceFingerprint: z.string().max(240).optional(),
});

async function fetchRoleContextForUser(
  db: ReturnType<typeof getServerDb>,
  role: 'admin' | 'teacher' | 'student' | 'hod' | 'parent',
  userId: string,
  status: string,
  isRestricted = false
): Promise<{
  teacher: unknown | null;
  student: unknown | null;
  hodDepartments: unknown[];
  parentLinks: unknown[];
  application: unknown | null;
}> {
  if (status === 'active' && !isRestricted) {
    if (role === 'teacher') {
      const { data } = await db
        .from('teachers')
        .select('id, profile_id, faculty_id, department_id, designation, approval_status, is_active, can_approve_leaves, can_edit_within_window, class_teacher_course_id, class_teacher_year, department:departments(id, name, code)')
        .eq('profile_id', userId)
        .maybeSingle();
      return { teacher: data ?? null, student: null, hodDepartments: [], parentLinks: [], application: null };
    }
    if (role === 'student') {
      const { data } = await db
        .from('students')
        .select('id, profile_id, full_name, email, roll_number, prn_number, course_id, academic_year_id, semester_id, division_id, batch_id, verification_status, is_active, avatar_url, graduation_status, course:courses(id, name, code), academic_year:academic_years(id, label), semester:semesters(id, name, semester_number), division:divisions(id, name), batch:batches(id, name)')
        .eq('profile_id', userId)
        .maybeSingle();
      return { teacher: null, student: data ?? null, hodDepartments: [], parentLinks: [], application: null };
    }
    if (role === 'hod') {
      const { data } = await db
        .from('hod_departments')
        .select('id, profile_id, department_id, department:departments(id, name, code)')
        .eq('profile_id', userId);
      return { teacher: null, student: null, hodDepartments: data ?? [], parentLinks: [], application: null };
    }
    if (role === 'parent') {
      const { data } = await db
        .from('parent_student_links')
        .select('id, parent_profile_id, student_id, verification_status, student:students(id, full_name, roll_number, prn_number, course:courses(id, name, code), semester:semesters(id, name, semester_number), division:divisions(id, name))')
        .eq('parent_profile_id', userId)
        .eq('verification_status', 'verified');
      return { teacher: null, student: null, hodDepartments: [], parentLinks: data ?? [], application: null };
    }
    return { teacher: null, student: null, hodDepartments: [], parentLinks: [], application: null };
  }

  if (role === 'student') {
    const { data } = await db
      .from('student_registration_applications')
      .select('id, application_ref, status, created_at, submitted_at, reviewed_at, rejection_reason, info_request_note, email_verified_at, password_set_at')
      .eq('user_id', userId)
      .maybeSingle();
    return { teacher: null, student: null, hodDepartments: [], parentLinks: [], application: data ?? null };
  }

  return { teacher: null, student: null, hodDepartments: [], parentLinks: [], application: null };
}

export async function handleAuthRoute(
  subPath: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const cfg = getServerConfig();
  const ipHash = getIpHash(req);
  const ua = getUserAgentLabel(req);

  // 1. GET /api/auth/session
  if (subPath === '/session' && req.method === 'GET') {
    if (!cfg.statusReport.supabaseConfigured) {
      return sendJson(res, 200, { authenticated: false, restricted: false, serverDbMissing: true }), true;
    }
    const db = getServerDb();
    const [session, settings] = await Promise.all([
      getSessionFromRequest(req, { allowRestricted: true }),
      getInstitutionSettingsWithRedis(),
    ]);
    if (!session) {
      return sendJson(res, 200, { authenticated: false, restricted: false, settings }), true;
    }

    const { data: profile } = await db.from('profiles').select('*').eq('id', session.userId).maybeSingle();

    if (!profile) {
      return sendJson(res, 200, { authenticated: false }), true;
    }

    const roleContext = await fetchRoleContextForUser(
      db,
      profile.role,
      profile.id,
      profile.status,
      session.isRestricted
    );

    sendJson(res, 200, {
      authenticated: !session.isRestricted,
      restricted: session.isRestricted,
      pendingChallengeId: session.pendingChallengeId,
      csrfToken: session.csrfToken,
      aalLevel: session.aalLevel,
      hasVerifiedMfa: session.hasVerifiedMfa,
      profile,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      settings,
      application: roleContext.application,
    });
    return true;
  }

  const db = getServerDb();

  if (cfg.usesAmplify && subPath === '/teacher-invite' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const token = String(body.token || '').trim();
    const password = String(body.password || '');
    const strength = isStrongServerPassword(password);
    if (!strength.ok || !token || token.length > 256) return sendJson(res, 400, { error: strength.error || 'Invalid invitation' }), true;
    if (!(await consumeRateLimit('invite:' + ipHash, 20, 3600, 600)).allowed)
      return sendJson(res, 429, { error: 'Too many requests' }), true;
    const { data: invite } = await db.from('teacher_invitations').select('id,email,full_name')
      .eq('invite_token', token).eq('status', 'pending').gt('expires_at', new Date().toISOString()).maybeSingle();
    if (!invite) return sendJson(res, 400, { error: 'Invalid or expired invitation' }), true;
    const email = invite.email.trim().toLowerCase();
    if (!body.challengeId) {
      const challenge = await createOtpChallenge({ purpose: 'sensitive_action', email, metadata: { inviteId: invite.id }, req });
      if (!challenge.ok || !challenge.otp || !challenge.challengeId)
        return sendJson(res, 429, { error: challenge.error || 'Please wait before retrying' }), true;
      const mail = await sendTransactionalEmail({
        recipientEmail: email, recipientName: invite.full_name, templateKey: 'verification_otp',
        variables: { firstName: invite.full_name.split(' ')[0], otp: challenge.otp },
        idempotencyKey: 'teacher_invite:' + challenge.challengeId,
      });
      if (mail.status !== 'accepted') return sendJson(res, 502, { error: 'Verification email failed' }), true;
      return sendJson(res, 200, { challengeId: challenge.challengeId }), true;
    }
    const verified = await verifyOtpChallenge({ challengeId: String(body.challengeId), purpose: 'sensitive_action', email, otp: String(body.otp || '') });
    const meta = verified.challenge?.metadata as { inviteId?: string } | undefined;
    if (!verified.ok || meta?.inviteId !== invite.id) return sendJson(res, 400, { error: verified.error || 'Invalid challenge' }), true;
    const { error } = await db.rpc('activate_invited_teacher', {
      p_token: token, p_email: email, p_hash: await hashPasswordArgon2id(password),
    });
    if (error) return sendJson(res, 409, { error: 'Account or invitation conflict. Contact the administrator.' }), true;
    return sendJson(res, 201, { ok: true }), true;
  }

  // 2. POST /api/auth/register/start -> Step 1 sends 6-digit OTP via Brevo API
  if (subPath === '/register/start' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const parsed = StartRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: 'Please complete all required student and academic details accurately.' }), true;
    }

    const email = parsed.data.email.toLowerCase();
    const prn = parsed.data.prnNumber.trim();

    // Run Turnstile check, email conflict check, and PRN conflict check in parallel
    const [turnstile, existingProfileRes, existingPrnRes] = await Promise.all([
      verifyTurnstileServer(parsed.data.turnstileToken, req, { expectedAction: 'register_start' }),
      db.from('profiles').select('id, status').eq('email', email).maybeSingle(),
      db.from('students').select('id, profile_id').ilike('prn_number', prn).not('profile_id', 'is', null).maybeSingle(),
    ]);

    if (!turnstile.verified) {
      return sendJson(res, 400, { error: turnstile.error }), true;
    }
    if (existingProfileRes.data) {
      return sendJson(res, 409, {
        error: 'An account with this institutional email already exists. Please sign in or recover your password.',
      }), true;
    }
    if (existingPrnRes.data?.profile_id) {
      return sendJson(res, 409, {
        error: 'An account is already linked to this PRN number. Contact your administrator if needed.',
      }), true;
    }

    const challenge = await createOtpChallenge({
      purpose: 'registration',
      email,
      metadata: {
        fullName: parsed.data.fullName,
        rollNumber: parsed.data.rollNumber,
        prnNumber: prn,
        courseId: parsed.data.courseId,
        academicYearId: parsed.data.academicYearId,
        semesterId: parsed.data.semesterId,
        divisionId: parsed.data.divisionId,
      },
      req,
    });

    if (!challenge.ok || !challenge.challengeId || !challenge.otp) {
      return sendJson(res, 429, {
        error: challenge.error ?? 'Unable to generate verification code.',
        retryAfterSeconds: challenge.retryAfterSeconds ?? 60,
      }), true;
    }

    const mailRes = await sendTransactionalEmail({
      recipientEmail: email,
      recipientName: parsed.data.fullName,
      templateKey: 'verification_otp',
      variables: {
        firstName: parsed.data.fullName.split(/\s+/)[0] || 'Student',
        otp: challenge.otp,
      },
      idempotencyKey: `reg_otp:${challenge.challengeId}`,
    });

    if (mailRes.status !== 'accepted') {
      return sendJson(res, 502, {
        error: mailRes.error || 'Email delivery failed via Brevo. Verify Brevo sender & API settings.',
        deliveryStatus: mailRes.status,
      }), true;
    }

    await logSecurityEvent({
      actorEmail: email,
      actorRole: 'student',
      eventType: 'REGISTRATION_OTP_SENT',
      severity: 'info',
      ipHash,
      userAgent: ua,
      metadata: { challengeId: challenge.challengeId },
    });

    sendJson(res, 200, {
      ok: true,
      challengeId: challenge.challengeId,
      maskedEmail: maskEmail(email),
      expiresInSeconds: 300,
      resendCooldownSeconds: 60,
    });
    return true;
  }

  // 3. POST /api/auth/register/resend
  if (subPath === '/register/resend' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const email = String(body.email ?? '').trim().toLowerCase();
    const firstName = String(body.firstName ?? 'Student').trim() || 'Student';
    const turnstile = await verifyTurnstileServer(body.turnstileToken as string | undefined, req, { expectedAction: 'register_resend' });
    if (!turnstile.verified) {
      return sendJson(res, 400, { error: turnstile.error }), true;
    }
    if (!email.includes('@')) {
      return sendJson(res, 400, { error: 'Valid email address is required.' }), true;
    }

    const challenge = await createOtpChallenge({ purpose: 'registration', email, req });
    if (!challenge.ok || !challenge.challengeId || !challenge.otp) {
      return sendJson(res, 429, {
        error: challenge.error ?? 'Please wait before requesting another code.',
        retryAfterSeconds: challenge.retryAfterSeconds ?? 60,
      }), true;
    }

    const mailRes = await sendTransactionalEmail({
      recipientEmail: email,
      recipientName: firstName,
      templateKey: 'verification_otp',
      variables: { firstName, otp: challenge.otp },
      idempotencyKey: `reg_otp:${challenge.challengeId}`,
    });

    if (mailRes.status !== 'accepted') {
      return sendJson(res, 502, { error: mailRes.error || 'Failed to resend verification email.' }), true;
    }

    sendJson(res, 200, {
      ok: true,
      challengeId: challenge.challengeId,
      maskedEmail: maskEmail(email),
      expiresInSeconds: 300,
      resendCooldownSeconds: 60,
    });
    return true;
  }

  // 4. POST /api/auth/register/verify-otp
  if (subPath === '/register/verify-otp' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: 'Provide a valid 6-digit verification code.' }), true;
    }

    const result = await verifyOtpChallenge({
      challengeId: parsed.data.challengeId,
      purpose: 'registration',
      email: parsed.data.email,
      otp: parsed.data.otp,
      issueAuthorization: true,
    });

    if (!result.ok || !result.authorizationToken) {
      await logSecurityEvent({
        actorEmail: parsed.data.email,
        eventType: 'REGISTRATION_OTP_FAILED',
        severity: result.code === 'MAX_ATTEMPTS' ? 'high' : 'warning',
        ipHash,
        userAgent: ua,
        metadata: { code: result.code },
      });
      return sendJson(res, result.code === 'MAX_ATTEMPTS' ? 429 : 400, {
        error: result.error,
        code: result.code,
        attemptsRemaining: result.attemptsRemaining,
      }), true;
    }

    await logSecurityEvent({
      actorEmail: parsed.data.email,
      actorRole: 'student',
      eventType: 'REGISTRATION_EMAIL_VERIFIED',
      severity: 'info',
      ipHash,
      userAgent: ua,
    });

    sendJson(res, 200, {
      ok: true,
      registrationToken: result.authorizationToken,
    });
    return true;
  }

  // 5. POST /api/auth/register/complete -> Verifies server registrationToken, hashes Argon2id password, creates pending approval record
  if (subPath === '/register/complete' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const parsed = CompleteRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: 'Invalid registration details or password format.' }), true;
    }

    const pwdEval = isStrongServerPassword(parsed.data.password);
    if (!pwdEval.ok) {
      return sendJson(res, 400, { error: pwdEval.error }), true;
    }

    const email = parsed.data.email.toLowerCase();
    const authRes = await consumeChallengeAuthorizationToken({
      authorizationToken: parsed.data.registrationToken,
      purpose: 'registration',
      email,
    });
    if (!authRes.ok) {
      return sendJson(res, 403, { error: authRes.error }), true;
    }

    // Re-check email uniqueness before account creation
    const { data: dupEmail } = await db.from('profiles').select('id').eq('email', email).maybeSingle();
    if (dupEmail) {
      return sendJson(res, 409, { error: 'An account already exists for this email address.' }), true;
    }

    const userId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const applicationRef = `APP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const argonHash = await hashPasswordArgon2id(parsed.data.password);

    // Check genuine enrollment match / duplicates
    let matchStatus: 'matched' | 'new_record' | 'duplicate_prn' | 'duplicate_roll' = 'new_record';
    let matchedStudentId: string | null = null;

    const { data: unclaimed } = await db
      .from('students')
      .select('id')
      .ilike('prn_number', parsed.data.prnNumber)
      .ilike('roll_number', parsed.data.rollNumber)
      .is('profile_id', null)
      .limit(1)
      .maybeSingle();

    if (unclaimed?.id) {
      matchStatus = 'matched';
      matchedStudentId = unclaimed.id;
    } else {
      const { data: dupPrn } = await db
        .from('students')
        .select('id')
        .ilike('prn_number', parsed.data.prnNumber)
        .not('profile_id', 'is', null)
        .limit(1)
        .maybeSingle();
      if (dupPrn) matchStatus = 'duplicate_prn';
    }

    const { error: profErr } = await db.from('profiles').insert({
      id: userId,
      email,
      full_name: parsed.data.fullName,
      role: 'student',
      status: 'pending_admin_approval',
      email_verified_at: nowIso,
      password_set_at: nowIso,
    });

    if (profErr) {
      return sendJson(res, 500, { error: `Unable to create student registration profile (${profErr.message}).` }), true;
    }

    const { error: credErr } = await db.from('auth_credentials').insert({
      user_id: userId,
      password_hash: argonHash,
      hash_algorithm: 'argon2id',
      password_updated_at: nowIso,
    });
    if (credErr) {
      await db.from('profiles').delete().eq('id', userId);
      return sendJson(res, 500, { error: 'Unable to store secure credentials. Contact administrator.' }), true;
    }

    const { error: appErr } = await db.from('student_registration_applications').insert({
      user_id: userId,
      application_ref: applicationRef,
      full_name: parsed.data.fullName,
      institutional_email: email,
      roll_number: parsed.data.rollNumber,
      prn_number: parsed.data.prnNumber,
      course_id: parsed.data.courseId,
      academic_year_id: parsed.data.academicYearId,
      semester_id: parsed.data.semesterId,
      division_id: parsed.data.divisionId,
      status: 'pending_admin_approval',
      email_verified_at: nowIso,
      password_set_at: nowIso,
      submitted_at: nowIso,
      enrollment_match_status: matchStatus,
      matched_student_id: matchedStudentId,
    });
    if (appErr) {
      await db.from('profiles').delete().eq('id', userId);
      return sendJson(res, 500, { error: 'Unable to create student application record.' }), true;
    }

    // Notify admins, send confirmation email, log audit, and create session in parallel
    const applicationRecord = {
      id: userId,
      application_ref: applicationRef,
      status: 'pending_admin_approval',
      created_at: nowIso,
      submitted_at: nowIso,
      email_verified_at: nowIso,
      password_set_at: nowIso,
    };

    const profileRecord = {
      id: userId,
      email,
      full_name: parsed.data.fullName,
      role: 'student',
      status: 'pending_admin_approval',
      email_verified_at: nowIso,
      password_set_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const [adminsRes, sessionMeta] = await Promise.all([
      db.from('profiles').select('id').eq('role', 'admin').eq('status', 'active'),
      createServerSession({
        req,
        res,
        userId,
        aalLevel: 'aal1',
        isRestricted: false,
        rememberMe: true,
      }),
      logSecurityEvent({
        actorId: userId,
        actorEmail: email,
        actorRole: 'student',
        eventType: 'STUDENT_REGISTRATION_SUBMITTED',
        severity: 'info',
        targetUserId: userId,
        ipHash,
        userAgent: ua,
        metadata: { applicationRef, matchStatus },
      }),
    ]);

    runInBackground(
      async () => {
        await Promise.all([
          sendTransactionalEmail({
            recipientEmail: email,
            recipientName: parsed.data.fullName,
            templateKey: 'registration_submitted',
            variables: {
              firstName: parsed.data.fullName.split(/\s+/)[0] || 'Student',
              applicationRef,
              submittedDate: new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
            },
            idempotencyKey: `reg_confirm:${userId}`,
          }),
          adminsRes.data && adminsRes.data.length > 0
            ? db.from('notifications').insert(
                adminsRes.data.map((a) => ({
                  user_id: a.id,
                  title: 'New Student Application Pending Review',
                  message: `${parsed.data.fullName} (PRN ${parsed.data.prnNumber}) verified email via Brevo and awaits enrollment approval.`,
                category: 'approval',
                link: '/admin/registrations',
              }))
            )
          : Promise.resolve(),
      ]);
    });

    sendJson(res, 201, {
      ok: true,
      applicationRef,
      status: 'pending_admin_approval',
      csrfToken: sessionMeta.csrfToken,
      profile: profileRecord,
      application: applicationRecord,
    });
    return true;
  }

  // 6. POST /api/auth/login -> Ultra-Fast 2-Roundtrip Login (direct Admin login, zero unnecessary email delays)
  if (subPath === '/login' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: 'Enter a valid email address and password.' }), true;
    }

    const email = parsed.data.email.toLowerCase();
    const emailHash = sha256Hex(`login:${email}`);
    const ipBucketKey = `login5:ip:${ipHash}`;
    const failBucketKey = `login_fail5:${emailHash}`;
    const now = new Date();

    // Roundtrip 1: peek Redis rate buckets + minimal profile lookup + L2 cached settings + parallel Turnstile check
    const [redisCounts, profileRes, settings, parallelTurnstile] = await Promise.all([
      redisPeekRateBuckets([ipBucketKey, failBucketKey]),
      db
        .from('profiles')
        .select(
          'id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, auth_credentials(password_hash, hash_algorithm), mfa_totp_factors(id, verified_at)'
        )
        .eq('email', email)
        .maybeSingle(),
      getInstitutionSettingsWithRedis(),
      parsed.data.turnstileToken
        ? verifyTurnstileServer(parsed.data.turnstileToken, req, { expectedAction: 'login' })
        : Promise.resolve(null),
    ]);

    let recentFailCount = 0;
    let recentIpCount = 0;
    let ipBlocked = false;
    let failBlocked = false;

    if (redisCounts !== null) {
      recentIpCount = redisCounts[ipBucketKey] ?? 0;
      recentFailCount = redisCounts[failBucketKey] ?? 0;
      // Shared college Wi-Fi supports 350 attempts/15min per NAT IP; strict 5/15min per account
      ipBlocked = recentIpCount > 350;
      failBlocked = recentFailCount > 5;
    } else {
      const rateRes = await db
        .from('auth_rate_limits')
        .select('bucket_key, attempt_count, window_start, blocked_until')
        .in('bucket_key', [ipBucketKey, failBucketKey]);
      const rateRows = rateRes.data ?? [];
      const ipRow = rateRows.find((r) => r.bucket_key === ipBucketKey);
      const failRow = rateRows.find((r) => r.bucket_key === failBucketKey);
      ipBlocked = Boolean(ipRow?.blocked_until && new Date(ipRow.blocked_until) > now);
      failBlocked = Boolean(failRow?.blocked_until && new Date(failRow.blocked_until) > now);
      const recentIpWindow = ipRow ? (now.getTime() - new Date(ipRow.window_start).getTime()) / 1000 <= 900 : false;
      const recentFailWindow = failRow ? (now.getTime() - new Date(failRow.window_start).getTime()) / 1000 <= 900 : false;
      recentFailCount = recentFailWindow ? Number(failRow?.attempt_count ?? 0) : 0;
      recentIpCount = recentIpWindow ? Number(ipRow?.attempt_count ?? 0) : 0;
    }

    if (ipBlocked || failBlocked) {
      return sendJson(res, 429, {
        error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
        captchaRequired: true,
      }), true;
    }

    if (settings?.enable_turnstile !== false) {
      const turnstile =
        parallelTurnstile ?? (await verifyTurnstileServer(parsed.data.turnstileToken, req, { expectedAction: 'login' }));
      if (!turnstile.verified) {
        return sendJson(res, 400, { error: turnstile.error, captchaRequired: true }), true;
      }
    }

    const rawProfile = profileRes.data as (Record<string, unknown> & {
      id: string;
      email: string;
      full_name: string;
      role: 'admin' | 'teacher' | 'student' | 'hod' | 'parent';
      status: string;
      login_email_verification_enabled?: boolean;
      auth_credentials?: { password_hash?: string } | Array<{ password_hash?: string }> | null;
      mfa_totp_factors?: { verified_at?: string | null } | Array<{ verified_at?: string | null }> | null;
    }) | null;

    const genericFail = 'Incorrect email or password. Please verify your credentials and try again.';

    if (!rawProfile) {
      await verifyPasswordArgon2id(
        'TimingSafeDummy!23',
        '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
      );
      await Promise.all([
        consumeRateLimit(ipBucketKey, 350, 900, 300),
        consumeRateLimit(failBucketKey, 5, 900, 120),
        logSecurityEvent({
          actorEmail: email,
          eventType: 'LOGIN_FAILED_UNKNOWN',
          outcome: 'failure',
          severity: 'warning',
          ipHash,
          userAgent: ua,
        }),
      ]);
      return sendJson(res, 401, {
        error: genericFail,
        captchaRequired: recentFailCount + 1 >= 3,
      }), true;
    }

    const { auth_credentials: embeddedCred, mfa_totp_factors: embeddedMfa, ...profile } = rawProfile;
    const credObj = Array.isArray(embeddedCred) ? embeddedCred[0] : embeddedCred;
    const hasVerifiedMfa = Array.isArray(embeddedMfa)
      ? embeddedMfa.some((f) => Boolean(f?.verified_at))
      : Boolean(embeddedMfa?.verified_at);

    let passwordValid = false;

    if (credObj?.password_hash) {
      passwordValid = await verifyPasswordArgon2id(parsed.data.password, credObj.password_hash);
    } else if (!cfg.usesAmplify && cfg.supabaseUrl && (cfg.supabaseAnonKey || cfg.supabaseSecretKey)) {
      // Safe non-destructive dual-bridge: verify pre-existing Supabase Auth user ONCE & upgrade to Argon2id
      try {
        const tokenRes = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: cfg.supabaseAnonKey || cfg.supabaseSecretKey,
          },
          body: JSON.stringify({
            email,
            password: parsed.data.password,
          }),
        });
        if (tokenRes.ok) {
          const authJson = (await tokenRes.json()) as { user?: { id?: string } };
          if (authJson?.user?.id === profile.id) {
            passwordValid = true;
            const upgradedHash = await hashPasswordArgon2id(parsed.data.password, { allowLegacyLength: true });
            runInBackground(async () => {
              await Promise.all([
                db.from('auth_credentials').upsert({
                  user_id: profile.id,
                  password_hash: upgradedHash,
                  hash_algorithm: 'argon2id',
                  legacy_supabase_migrated: true,
                  password_updated_at: new Date().toISOString(),
                }),
                logSecurityEvent({
                  actorId: profile.id,
                  actorEmail: email,
                  actorRole: profile.role,
                  eventType: 'LEGACY_CREDENTIAL_MIGRATED_ARGON2ID',
                  severity: 'info',
                  targetUserId: profile.id,
                }),
              ]);
            });
          }
        }
      } catch {
        passwordValid = false;
      }
    }

    if (!passwordValid) {
      const [failBucket] = await Promise.all([
        consumeRateLimit(failBucketKey, 5, 900, 120),
        consumeRateLimit(ipBucketKey, 350, 900, 300),
        logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: 'LOGIN_FAILED',
          outcome: 'failure',
          severity: 'warning',
          targetUserId: profile.id,
          ipHash,
          userAgent: ua,
        }),
      ]);

      if (failBucket.attemptCount === 5) {
        runInBackground(
          () =>
            sendTransactionalEmail({
              recipientEmail: email,
              recipientName: profile.full_name,
              templateKey: 'security_incident_warning',
              variables: {
                firstName: profile.full_name.split(/\s+/)[0] || 'User',
                detectedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
              },
              idempotencyKey: `sec_warn:${profile.id}:${Math.floor(Date.now() / 3_600_000)}`,
            }),
          { label: 'security_incident_warning' }
        );
      }

      return sendJson(res, 401, {
        error: genericFail,
        captchaRequired: failBucket.attemptCount >= 3,
      }), true;
    }

    if (['suspended', 'inactive', 'disabled'].includes(profile.status)) {
      await logSecurityEvent({
        actorId: profile.id,
        actorEmail: email,
        actorRole: profile.role,
        eventType: 'LOGIN_BLOCKED_ACCOUNT_STATUS',
        outcome: 'blocked',
        severity: 'warning',
        targetUserId: profile.id,
        ipHash,
        userAgent: ua,
        metadata: { status: profile.status },
      });
      return sendJson(res, 403, {
        error: 'Your account is currently suspended or disabled.',
        redirectStatus: 'suspended',
      }), true;
    }

    const idleMinutes = Number(settings?.auth_session_idle_minutes ?? 120);
    const maxHours = Number(settings?.auth_session_max_hours ?? 24);

    // Pending or rejected accounts receive status-only session immediately
    if (profile.status !== 'active') {
      const [sess, appRes] = await Promise.all([
        createServerSession({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          aalLevel: 'aal1',
          isRestricted: false,
          rememberMe: parsed.data.rememberMe,
          idleMinutes,
          maxHours,
        }),
        profile.role === 'student'
          ? db.from('student_registration_applications').select('*').eq('user_id', profile.id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      return sendJson(res, 200, {
        ok: true,
        role: profile.role,
        accountStatus: profile.status,
        csrfToken: sess.csrfToken,
        profile,
        settings,
        application: appRes.data,
      }), true;
    }

    // Only enforce TOTP step-up if user explicitly has a verified TOTP factor
    if (hasVerifiedMfa) {
      const restricted = await createServerSession({
        req,
        res,
        userId: profile.id,
        deviceFingerprint: parsed.data.deviceFingerprint,
        aalLevel: 'aal1',
        isRestricted: true,
        rememberMe: parsed.data.rememberMe,
        idleMinutes,
        maxHours,
      });
      return sendJson(res, 200, {
        ok: true,
        mfaRequired: true,
        csrfToken: restricted.csrfToken,
      }), true;
    }

    // Admin & Teacher direct sign-in: never send email verification codes or block on login alerts
    const skipLoginEmailChallenge = profile.role === 'admin' || profile.role === 'teacher';
    const isStudentRole = profile.role === 'student';
    const deviceHash = sha256Hex(`dev:${profile.id}:${parsed.data.deviceFingerprint || ua}`);
    const emailPolicy = String(settings?.require_login_email_verification_policy ?? 'new_device');
    const trustTtlDays = Number((settings as { student_trusted_device_days?: number } | null)?.student_trusted_device_days ?? 90);
    const shouldCheckDeviceForOtp =
      !skipLoginEmailChallenge &&
      Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) &&
      (emailPolicy === 'every_login' || emailPolicy === 'new_device' || Boolean(profile.login_email_verification_enabled));

    const fetchRoleEntity = () =>
      profile.role === 'teacher'
        ? db
            .from('teachers')
            .select('id, profile_id, faculty_id, department_id, designation, approval_status, is_active, can_approve_leaves, can_edit_within_window, class_teacher_course_id, class_teacher_year, department:departments(id, name, code)')
            .eq('profile_id', profile.id)
            .maybeSingle()
        : profile.role === 'student'
          ? db
              .from('students')
              .select('id, profile_id, full_name, email, roll_number, prn_number, course_id, academic_year_id, semester_id, division_id, batch_id, verification_status, is_active, avatar_url, graduation_status, course:courses(id, name, code), academic_year:academic_years(id, label), semester:semesters(id, name, semester_number), division:divisions(id, name), batch:batches(id, name)')
              .eq('profile_id', profile.id)
              .maybeSingle()
          : profile.role === 'hod'
            ? db.from('hod_departments').select('id, profile_id, department_id, department:departments(id, name, code)').eq('profile_id', profile.id)
            : profile.role === 'parent'
              ? db
                  .from('parent_student_links')
                  .select('id, parent_profile_id, student_id, verification_status, student:students(id, full_name, roll_number, prn_number, course:courses(id, name, code), semester:semesters(id, name, semester_number), division:divisions(id, name))')
                  .eq('parent_profile_id', profile.id)
                  .eq('verification_status', 'verified')
              : Promise.resolve({ data: null });

    let roleSubRes: { data: unknown };
    let fullSess: { sessionId: string; csrfToken: string };
    let isNewDevice = false;
    let trustedDeviceUsed = false;
    const nowDt = new Date();
    const nowIso = nowDt.toISOString();

    if (skipLoginEmailChallenge) {
      // Teacher & Admin never require email OTP challenge: create session, load role entity, and durably persist login audit in parallel
      const [sessCreated, roleRes] = await Promise.all([
        createServerSession({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          aalLevel: 'aal1',
          isRestricted: false,
          rememberMe: parsed.data.rememberMe,
          idleMinutes,
          maxHours,
        }),
        fetchRoleEntity(),
        db.from('profiles').update({ last_login_at: nowIso }).eq('id', profile.id),
        db.from('login_history').insert({
          user_id: profile.id,
          email,
          event_type: 'login',
          user_agent: ua,
        }),
        logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: 'LOGIN_SUCCESS',
          severity: 'info',
          targetUserId: profile.id,
          ipHash,
          userAgent: ua,
          aalLevel: 'aal1',
        }),
      ]);
      fullSess = sessCreated;
      roleSubRes = roleRes;
    } else if (isStudentRole) {
      const [trustedCheck, roleRes] = await Promise.all([
        shouldCheckDeviceForOtp
          ? verifyStudentTrustedDevice({
              req,
              userId: profile.id,
              ua,
              recentFailCount,
            })
          : Promise.resolve({ trusted: false as const, reason: 'no_cookie' as const }),
        fetchRoleEntity(),
      ]);
      roleSubRes = roleRes;

      const trustedStudentDeviceValid = trustedCheck.trusted === true;
      trustedDeviceUsed = trustedStudentDeviceValid;
      isNewDevice = !trustedStudentDeviceValid;

      const requireEmailChallenge =
        Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) &&
        (emailPolicy === 'every_login' ||
          Boolean(profile.login_email_verification_enabled) ||
          (emailPolicy === 'new_device' && !trustedStudentDeviceValid));

      if (requireEmailChallenge) {
        const otpRes = await createOtpChallenge({
          purpose: 'login',
          email,
          userId: profile.id,
          metadata: {
            deviceHash,
            deviceFingerprint: parsed.data.deviceFingerprint ?? '',
            rememberMe: parsed.data.rememberMe,
            deviceLabel: ua,
            reason: trustedCheck.trusted ? 'policy_reverify' : trustedCheck.reason,
          },
          req,
        });

        if (!otpRes.ok || !otpRes.challengeId || !otpRes.otp) {
          return sendJson(res, otpRes.retryAfterSeconds ? 429 : 503, {
            error: otpRes.error ?? 'Unable to initialize verification code. Please try again shortly.',
            ...(otpRes.retryAfterSeconds ? { retryAfterSeconds: otpRes.retryAfterSeconds } : {}),
          }), true;
        }

        const emailSend = await sendTransactionalEmail({
          recipientEmail: email,
          recipientName: profile.full_name,
          templateKey: 'login_verification_code',
          variables: {
            firstName: profile.full_name.split(/\s+/)[0] || 'User',
            otp: otpRes.otp,
            requestedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
            deviceInfo: ua,
          },
          idempotencyKey: `login_otp:${otpRes.challengeId}`,
        });

        if (emailSend.status !== 'accepted') {
          return sendJson(res, 503, {
            error: 'Unable to deliver verification email right now. Please try again shortly.',
          }), true;
        }

        const restricted = await createServerSession({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          aalLevel: 'aal1',
          isRestricted: true,
          pendingChallengeId: otpRes.challengeId,
          rememberMe: parsed.data.rememberMe,
          idleMinutes,
          maxHours,
        });
        return sendJson(res, 200, {
          ok: true,
          emailChallengeRequired: true,
          challengeId: otpRes.challengeId,
          maskedEmail: maskEmail(email),
          csrfToken: restricted.csrfToken,
        }), true;
      }

      const [sessCreated] = await Promise.all([
        createServerSession({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          aalLevel: 'aal1',
          isRestricted: false,
          rememberMe: parsed.data.rememberMe,
          idleMinutes,
          maxHours,
        }),
        trustedCheck.trusted
          ? issueOrRotateStudentTrustedDevice({
              req,
              res,
              userId: profile.id,
              deviceFingerprint: parsed.data.deviceFingerprint,
              ttlDays: trustTtlDays,
              existingDeviceId: trustedCheck.deviceId,
              oldTokenHash: trustedCheck.tokenHash,
              existingExpiresAtIso: trustedCheck.expiresAtIso,
            })
          : Promise.resolve(null),
        db.from('profiles').update({ last_login_at: nowIso }).eq('id', profile.id),
        db.from('login_history').insert({
          user_id: profile.id,
          email,
          event_type: trustedStudentDeviceValid ? 'login_trusted_device' : 'login',
          user_agent: ua,
        }),
        logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: trustedStudentDeviceValid ? 'LOGIN_SUCCESS_TRUSTED_DEVICE' : 'LOGIN_SUCCESS',
          severity: 'info',
          targetUserId: profile.id,
          ipHash,
          userAgent: ua,
          aalLevel: 'aal1',
          metadata: trustedStudentDeviceValid ? { deviceId: trustedCheck.deviceId } : {},
        }),
      ]);
      fullSess = sessCreated;
    } else {
      const [trustedRes, roleRes] = await Promise.all([
        shouldCheckDeviceForOtp
          ? db.from('trusted_devices').select('id').eq('user_id', profile.id).eq('device_hash', deviceHash).maybeSingle()
          : Promise.resolve({ data: { id: 'skipped' } }),
        fetchRoleEntity(),
      ]);
      roleSubRes = roleRes;

      isNewDevice = !trustedRes.data;
      const requireEmailChallenge =
        Boolean(cfg.brevoApiKey && cfg.brevoSenderEmail) &&
        (emailPolicy === 'every_login' ||
          Boolean(profile.login_email_verification_enabled) ||
          (emailPolicy === 'new_device' && isNewDevice));

      if (requireEmailChallenge) {
        const otpRes = await createOtpChallenge({
          purpose: 'login',
          email,
          userId: profile.id,
          metadata: { deviceHash, rememberMe: parsed.data.rememberMe, deviceLabel: ua },
          req,
        });

        if (!otpRes.ok || !otpRes.challengeId || !otpRes.otp) {
          return sendJson(res, otpRes.retryAfterSeconds ? 429 : 503, {
            error: otpRes.error ?? 'Unable to initialize verification code. Please try again shortly.',
            ...(otpRes.retryAfterSeconds ? { retryAfterSeconds: otpRes.retryAfterSeconds } : {}),
          }), true;
        }

        const emailSend = await sendTransactionalEmail({
          recipientEmail: email,
          recipientName: profile.full_name,
          templateKey: 'login_verification_code',
          variables: {
            firstName: profile.full_name.split(/\s+/)[0] || 'User',
            otp: otpRes.otp,
            requestedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
            deviceInfo: ua,
          },
          idempotencyKey: `login_otp:${otpRes.challengeId}`,
        });

        if (emailSend.status !== 'accepted') {
          return sendJson(res, 503, {
            error: 'Unable to deliver verification email right now. Please try again shortly.',
          }), true;
        }

        const restricted = await createServerSession({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          aalLevel: 'aal1',
          isRestricted: true,
          pendingChallengeId: otpRes.challengeId,
          rememberMe: parsed.data.rememberMe,
          idleMinutes,
          maxHours,
        });
        return sendJson(res, 200, {
          ok: true,
          emailChallengeRequired: true,
          challengeId: otpRes.challengeId,
          maskedEmail: maskEmail(email),
          csrfToken: restricted.csrfToken,
        }), true;
      }

      const [sessCreated] = await Promise.all([
        createServerSession({
          req,
          res,
          userId: profile.id,
          deviceFingerprint: parsed.data.deviceFingerprint,
          aalLevel: 'aal1',
          isRestricted: false,
          rememberMe: parsed.data.rememberMe,
          idleMinutes,
          maxHours,
        }),
        db.from('trusted_devices').upsert(
          {
            user_id: profile.id,
            device_hash: deviceHash,
            device_label: ua,
            last_ip_hash: ipHash,
            last_seen_at: nowIso,
          },
          { onConflict: 'user_id,device_hash' }
        ),
        db.from('profiles').update({ last_login_at: nowIso }).eq('id', profile.id),
        db.from('login_history').insert({
          user_id: profile.id,
          email,
          event_type: 'login',
          user_agent: ua,
        }),
        logSecurityEvent({
          actorId: profile.id,
          actorEmail: email,
          actorRole: profile.role,
          eventType: 'LOGIN_SUCCESS',
          severity: 'info',
          targetUserId: profile.id,
          ipHash,
          userAgent: ua,
          aalLevel: 'aal1',
        }),
      ]);
      fullSess = sessCreated;
    }

    if (!skipLoginEmailChallenge && !trustedDeviceUsed && isNewDevice && cfg.brevoApiKey) {
      runInBackground(
        () =>
          sendTransactionalEmail({
            recipientEmail: email,
            recipientName: profile.full_name,
            templateKey: 'new_device_login',
            variables: {
              firstName: profile.full_name.split(/\s+/)[0] || 'User',
              loginDate: nowDt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
              loginTime: nowDt.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
              browser: ua.slice(0, 80),
              deviceType: /mobile|android|iphone/i.test(ua) ? 'Mobile Device' : 'Desktop Browser',
            },
            idempotencyKey: `new_dev:${profile.id}:${deviceHash.slice(0, 10)}:${nowIso.slice(0, 13)}`,
          }),
        { label: 'login_new_device_email' }
      );
    }

    sendJson(res, 200, {
      ok: true,
      role: profile.role,
      accountStatus: profile.status,
      requireAdminMfaSetup: false,
      csrfToken: fullSess.csrfToken,
      aalLevel: 'aal1',
      hasVerifiedMfa,
      profile,
      settings,
      teacher: profile.role === 'teacher' ? roleSubRes.data : null,
      student: profile.role === 'student' ? roleSubRes.data : null,
      hodDepartments: profile.role === 'hod' ? (roleSubRes.data ?? []) : [],
      parentLinks: profile.role === 'parent' ? (roleSubRes.data ?? []) : [],
    });
    return true;
  }

  // 7. POST /api/auth/mfa/verify (supports TOTP OR single-use recovery code; prevents replay)
  if (subPath === '/mfa/verify' && req.method === 'POST') {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    if (!session) {
      return sendJson(res, 401, { error: 'Authentication session expired. Please sign in again.' }), true;
    }
    const body = await readJsonBody(req);
    const code = String(body.code ?? '').trim();

    const { data: factor } = await db
      .from('mfa_totp_factors')
      .select('*')
      .eq('user_id', session.userId)
      .maybeSingle();

    if (!factor || !factor.verified_at) {
      return sendJson(res, 400, { error: 'No verified authenticator enrolled.' }), true;
    }

    let verified = false;
    if (/^\d{6}$/.test(code)) {
      const secret = decryptMfaSecret(factor.encrypted_secret, factor.iv, factor.auth_tag);
      const check = verifyTotpCode(secret, code, factor.last_used_timestep);
      if (check.replayed) {
        return sendJson(res, 400, { error: 'This authenticator code was already used. Wait for the next 30-second code.' }), true;
      }
      if (check.valid && check.timestep !== null) {
        verified = true;
        await db
          .from('mfa_totp_factors')
          .update({ last_used_timestep: check.timestep })
          .eq('id', factor.id);
      }
    } else if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(code)) {
      // Single-use recovery code verification
      const recHmac = hashOpaqueSecret(`${session.userId}:${code.toUpperCase()}`);
      const { data: recRow } = await db
        .from('mfa_recovery_codes')
        .select('id')
        .eq('user_id', session.userId)
        .eq('code_hmac', recHmac)
        .is('used_at', null)
        .maybeSingle();
      if (recRow) {
        verified = true;
        await db.from('mfa_recovery_codes').update({ used_at: new Date().toISOString() }).eq('id', recRow.id);
      }
    }

    if (!verified) {
      await logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'MFA_VERIFICATION_FAILED',
        severity: 'warning',
        ipHash,
        userAgent: ua,
      });
      return sendJson(res, 400, { error: 'Invalid authenticator or recovery code.' }), true;
    }

    const [rotated, profRes, settings, roleContext] = await Promise.all([
      promoteRestrictedSession({
        req,
        res,
        sessionId: session.sessionId,
        userId: session.userId,
        aalLevel: 'aal2',
        rememberMe: true,
      }),
      db
        .from('profiles')
        .select('id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, created_at')
        .eq('id', session.userId)
        .maybeSingle(),
      getInstitutionSettingsWithRedis(),
      fetchRoleContextForUser(db, session.role, session.userId, session.profileStatus, false),
      db.from('profiles').update({ last_login_at: new Date().toISOString() }).eq('id', session.userId),
      db.from('login_history').insert({ user_id: session.userId, email: session.email, event_type: 'mfa_verified', user_agent: ua }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'MFA_VERIFIED_AAL2',
        severity: 'info',
        aalLevel: 'aal2',
        ipHash,
        userAgent: ua,
      }),
    ]);

    sendJson(res, 200, {
      ok: true,
      role: session.role,
      aalLevel: 'aal2',
      hasVerifiedMfa: true,
      csrfToken: rotated.csrfToken,
      profile: profRes.data ?? null,
      settings,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      application: roleContext.application,
    });
    return true;
  }

  // 8. POST /api/auth/login-email-verify -> completes restricted email OTP login challenge (never bypasses admin MFA)
  if (subPath === '/login-email-verify' && req.method === 'POST') {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    if (!session || !session.pendingChallengeId) {
      return sendJson(res, 401, { error: 'No active login verification challenge.' }), true;
    }

    const body = await readJsonBody(req);
    const otp = String(body.otp ?? '').trim();

    const check = await verifyOtpChallenge({
      challengeId: session.pendingChallengeId,
      purpose: 'login',
      email: session.email,
      otp,
    });

    if (!check.ok) {
      return sendJson(res, check.code === 'MAX_ATTEMPTS' ? 429 : 400, { error: check.error }), true;
    }

    const challengeMeta = (check.challenge?.metadata ?? {}) as { rememberMe?: unknown; deviceFingerprint?: unknown };
    const rememberMe = typeof challengeMeta.rememberMe === 'boolean' ? challengeMeta.rememberMe : true;
    const settings = await getInstitutionSettingsWithRedis();
    const trustTtlDays = Number((settings as { student_trusted_device_days?: number } | null)?.student_trusted_device_days ?? 90);

    const [rotated, profRes, roleContext, issuedTrust] = await Promise.all([
      promoteRestrictedSession({
        req,
        res,
        sessionId: session.sessionId,
        userId: session.userId,
        aalLevel: session.aalLevel,
        rememberMe,
      }),
      db
        .from('profiles')
        .select('id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, created_at')
        .eq('id', session.userId)
        .maybeSingle(),
      fetchRoleContextForUser(db, session.role, session.userId, session.profileStatus, false),
      session.role === 'student'
        ? issueOrRotateStudentTrustedDevice({
            req,
            res,
            userId: session.userId,
            deviceFingerprint: String(challengeMeta.deviceFingerprint ?? ''),
            ttlDays: trustTtlDays,
            verifiedOtpNow: true,
          })
        : db.from('trusted_devices').upsert(
            {
              user_id: session.userId,
              device_hash: session.deviceHash,
              device_label: ua,
              last_ip_hash: ipHash,
              last_seen_at: new Date().toISOString(),
            },
            { onConflict: 'user_id,device_hash' }
          ),
      db.from('profiles').update({ last_login_at: new Date().toISOString() }).eq('id', session.userId),
      db.from('login_history').insert({
        user_id: session.userId,
        email: session.email,
        event_type: 'login_email_verified',
        user_agent: ua,
      }),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'LOGIN_EMAIL_VERIFIED',
        severity: 'info',
        ipHash,
        userAgent: ua,
        metadata: session.role === 'student' ? { trustedDeviceIssued: true } : {},
      }),
    ]);

    sendJson(res, 200, {
      ok: true,
      role: session.role,
      aalLevel: session.aalLevel,
      hasVerifiedMfa: session.hasVerifiedMfa,
      csrfToken: rotated.csrfToken,
      trustedDeviceId: (issuedTrust as { deviceId?: string | null } | null)?.deviceId ?? null,
      profile: profRes.data ?? null,
      settings,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      application: roleContext.application,
    });
    return true;
  }

  // 9. TOTP Enrollment Setup / Confirm / Disable (Requires authenticated session + CSRF)
  if (subPath === '/mfa/setup' && req.method === 'POST') {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: 'Invalid session or CSRF token.' }), true;
    }

    const setup = createTotpSetup(session.email);
    const enc = encryptMfaSecret(setup.secretBase32);

    await db.from('mfa_totp_factors').upsert(
      {
        user_id: session.userId,
        encrypted_secret: enc.encryptedSecret,
        iv: enc.iv,
        auth_tag: enc.authTag,
        verified_at: null,
        last_used_timestep: null,
      },
      { onConflict: 'user_id' }
    );

    sendJson(res, 200, { ok: true, otpauthUri: setup.otpauthUri, secretManual: setup.secretBase32 });
    return true;
  }

  if (subPath === '/mfa/confirm-enroll' && req.method === 'POST') {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: 'Invalid session or CSRF token.' }), true;
    }
    const body = await readJsonBody(req);
    const code = String(body.code ?? '').trim();

    const { data: factor } = await db
      .from('mfa_totp_factors')
      .select('*')
      .eq('user_id', session.userId)
      .maybeSingle();

    if (!factor) {
      return sendJson(res, 400, { error: 'Initialize MFA enrollment first.' }), true;
    }

    const secret = decryptMfaSecret(factor.encrypted_secret, factor.iv, factor.auth_tag);
    const check = verifyTotpCode(secret, code, factor.last_used_timestep);
    if (!check.valid || check.timestep === null) {
      return sendJson(res, 400, { error: 'Invalid 6-digit code from your authenticator app.' }), true;
    }

    const recoveryCodes = generateRecoveryCodes(8);
    await db
      .from('mfa_totp_factors')
      .update({ verified_at: new Date().toISOString(), last_used_timestep: check.timestep })
      .eq('id', factor.id);

    await db.from('mfa_recovery_codes').delete().eq('user_id', session.userId);
    await db.from('mfa_recovery_codes').insert(
      recoveryCodes.map((rc) => ({
        user_id: session.userId,
        code_hmac: hashOpaqueSecret(`${session.userId}:${rc}`),
      }))
    );

    await db.from('profiles').update({ mfa_enrolled_at: new Date().toISOString() }).eq('id', session.userId);
    const rotated = await promoteRestrictedSession({
      req,
      res,
      sessionId: session.sessionId,
      userId: session.userId,
      aalLevel: 'aal2',
      rememberMe: true,
    });

    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: 'TOTP_MFA_ENABLED',
      severity: 'info',
      aalLevel: 'aal2',
      ipHash,
      userAgent: ua,
    });

    sendJson(res, 200, { ok: true, recoveryCodes, aalLevel: 'aal2', csrfToken: rotated.csrfToken });
    return true;
  }

  // 10. Password Recovery via Brevo OTP (Generic response prevents enumeration; never activates unapproved accounts; never bypasses MFA)
  if (subPath === '/recovery/start' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const email = String(body.email ?? '').trim().toLowerCase();
    const turnstile = await verifyTurnstileServer(body.turnstileToken as string | undefined, req, { expectedAction: 'recovery_start' });
    if (!turnstile.verified) {
      return sendJson(res, 400, { error: turnstile.error }), true;
    }
    if (!email.includes('@')) {
      return sendJson(res, 400, { error: 'Enter a valid institutional email.' }), true;
    }

    const { data: prof } = await db.from('profiles').select('id, full_name').eq('email', email).maybeSingle();
    let challengeId: string = crypto.randomUUID(); // decoy ID when email doesn't exist to avoid leaking account existence

    if (prof) {
      const otpRes = await createOtpChallenge({
        purpose: 'password_recovery',
        email,
        userId: prof.id,
        req,
      });
      if (!otpRes.ok) {
        return sendJson(res, 429, { error: otpRes.error }), true;
      }
      if (otpRes.challengeId && otpRes.otp) {
        challengeId = otpRes.challengeId;
        await sendTransactionalEmail({
          recipientEmail: email,
          recipientName: prof.full_name,
          templateKey: 'password_recovery_otp',
          variables: {
            firstName: prof.full_name.split(/\s+/)[0] || 'User',
            otp: otpRes.otp,
          },
          idempotencyKey: `pwd_rec:${otpRes.challengeId}`,
        });
      }
    }

    sendJson(res, 200, {
      ok: true,
      challengeId,
      maskedEmail: maskEmail(email),
    });
    return true;
  }

  if (subPath === '/recovery/verify-otp' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      return sendJson(res, 400, { error: 'Enter a valid 6-digit recovery code.' }), true;
    }
    const resOtp = await verifyOtpChallenge({
      challengeId: parsed.data.challengeId,
      purpose: 'password_recovery',
      email: parsed.data.email,
      otp: parsed.data.otp,
      issueAuthorization: true,
    });
    if (!resOtp.ok || !resOtp.authorizationToken) {
      return sendJson(res, 400, { error: resOtp.error ?? 'Invalid or expired recovery code.' }), true;
    }
    sendJson(res, 200, { ok: true, recoveryToken: resOtp.authorizationToken });
    return true;
  }

  if (subPath === '/recovery/reset' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const email = String(body.email ?? '').trim().toLowerCase();
    const recoveryToken = String(body.recoveryToken ?? '');
    const newPassword = String(body.newPassword ?? '');

    const pwdEval = isStrongServerPassword(newPassword);
    if (!pwdEval.ok) {
      return sendJson(res, 400, { error: pwdEval.error }), true;
    }

    const authToken = await consumeChallengeAuthorizationToken({
      authorizationToken: recoveryToken,
      purpose: 'password_recovery',
      email,
    });
    if (!authToken.ok) {
      return sendJson(res, 403, { error: authToken.error }), true;
    }

    const { data: prof } = await db.from('profiles').select('id, full_name, status, role').eq('email', email).maybeSingle();
    if (!prof) {
      return sendJson(res, 404, { error: 'Account unavailable.' }), true;
    }

    const newHash = await hashPasswordArgon2id(newPassword);
    await db.from('auth_credentials').upsert({
      user_id: prof.id,
      password_hash: newHash,
      hash_algorithm: 'argon2id',
      requires_password_reset: false,
      password_updated_at: new Date().toISOString(),
    });
    await db.from('profiles').update({
      must_change_password: false,
      password_set_at: new Date().toISOString(),
    }).eq('id', prof.id);

    // Revoke ALL active sessions and persistent trusted devices upon security-sensitive password reset
    await Promise.all([
      revokeUserSessions(prof.id, null, 'Password recovery reset'),
      revokeTrustedDevicesForUser(prof.id, 'Password recovery reset'),
    ]);
    appendSetCookieHeader(res, clearTrustedDeviceCookie(req));

    await sendTransactionalEmail({
      recipientEmail: email,
      recipientName: prof.full_name,
      templateKey: 'password_changed',
      variables: {
        firstName: prof.full_name.split(/\s+/)[0] || 'User',
        changedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      },
      idempotencyKey: `pwd_chg:${prof.id}:${Math.floor(Date.now() / 60_000)}`,
    });

    await logSecurityEvent({
      actorId: prof.id,
      actorEmail: email,
      actorRole: prof.role,
      eventType: 'PASSWORD_RESET_COMPLETED',
      severity: 'warning',
      targetUserId: prof.id,
      ipHash,
      userAgent: ua,
    });

    sendJson(res, 200, { ok: true });
    return true;
  }

  // 11. Authenticated Password Change / Session Revocation / Logout
  if (subPath === '/password/change' && req.method === 'POST') {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: 'Invalid session or CSRF token.' }), true;
    }
    const body = await readJsonBody(req);
    const newPassword = String(body.newPassword ?? '');
    const pwdEval = isStrongServerPassword(newPassword);
    if (!pwdEval.ok) {
      return sendJson(res, 400, { error: pwdEval.error }), true;
    }

    const hash = await hashPasswordArgon2id(newPassword);
    await db.from('auth_credentials').upsert({
      user_id: session.userId,
      password_hash: hash,
      hash_algorithm: 'argon2id',
      password_updated_at: new Date().toISOString(),
    });
    await db.from('profiles').update({
      must_change_password: false,
      password_set_at: new Date().toISOString(),
    }).eq('id', session.userId);

    // Revoke other sessions and invalidate old trusted devices after password change & notify via Brevo
    const ipHash = getIpHash(req);
    const ua = getUserAgentLabel(req);
    await Promise.all([
      revokeUserSessions(session.userId, session.sessionId, 'Password updated by user'),
      revokeTrustedDevicesForUser(session.userId, 'Password updated by user'),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'PASSWORD_CHANGED',
        outcome: 'success',
        severity: 'info',
        targetUserId: session.userId,
        ipHash,
        userAgent: ua,
        idempotencyKey: `pwd_chg:${session.userId}:${Math.floor(Date.now() / 15_000)}`,
      }),
    ]);
    appendSetCookieHeader(res, clearTrustedDeviceCookie(req));
    const { data: prof } = await db.from('profiles').select('full_name').eq('id', session.userId).maybeSingle();
    await sendTransactionalEmail({
      recipientEmail: session.email,
      recipientName: prof?.full_name ?? session.email,
      templateKey: 'password_changed',
      variables: {
        firstName: (prof?.full_name ?? 'User').split(/\s+/)[0],
        changedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      },
      idempotencyKey: `pwd_chg:${session.userId}:${Math.floor(Date.now() / 60_000)}`,
    });

    sendJson(res, 200, { ok: true });
    return true;
  }

  if (subPath === '/revoke-others' && req.method === 'POST') {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: 'Invalid session or CSRF token.' }), true;
    }
    const count = await revokeUserSessions(session.userId, session.sessionId, 'User signed out other devices');
    sendJson(res, 200, { ok: true, revokedCount: count });
    return true;
  }

  // 12. Trusted Devices Management (List / Remove Single / Revoke All)
  if (subPath === '/trusted-devices' && req.method === 'GET') {
    const session = await getSessionFromRequest(req);
    if (!session || session.profileStatus !== 'active') {
      return sendJson(res, 401, { error: 'Active authenticated session required.' }), true;
    }
    const [devices, settings] = await Promise.all([
      listTrustedDevicesForUser(req, session.userId),
      getInstitutionSettingsWithRedis(),
    ]);
    const trustDays = Number((settings as { student_trusted_device_days?: number } | null)?.student_trusted_device_days ?? 90);
    sendJson(res, 200, { ok: true, devices, trustDays });
    return true;
  }

  if (subPath === '/trusted-devices/revoke-all' && req.method === 'POST') {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: 'Invalid session or CSRF token.' }), true;
    }
    const [revokedCount] = await Promise.all([
      revokeTrustedDevicesForUser(session.userId, 'User revoked all trusted devices'),
      forgetCurrentTrustedDevice(req, res, session.userId, 'User revoked all trusted devices'),
      logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'ALL_TRUSTED_DEVICES_REVOKED',
        severity: 'warning',
        targetUserId: session.userId,
        ipHash,
        userAgent: ua,
      }),
    ]);
    sendJson(res, 200, { ok: true, revokedCount });
    return true;
  }

  if (subPath.startsWith('/trusted-devices/') && req.method === 'DELETE') {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: 'Invalid session or CSRF token.' }), true;
    }
    const deviceId = subPath.slice('/trusted-devices/'.length).trim();
    if (!deviceId || !/^[0-9a-f-]{36}$/i.test(deviceId)) {
      return sendJson(res, 400, { error: 'Valid device ID is required.' }), true;
    }
    const result = await revokeTrustedDeviceById(req, res, session.userId, deviceId, 'User removed trusted device');
    if (!result.revoked) {
      return sendJson(res, 404, { error: 'Trusted device not found or already revoked.' }), true;
    }
    await logSecurityEvent({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      eventType: 'TRUSTED_DEVICE_REVOKED',
      severity: 'info',
      targetUserId: session.userId,
      targetResource: deviceId,
      ipHash,
      userAgent: ua,
    });
    sendJson(res, 200, { ok: true, wasCurrent: result.wasCurrent });
    return true;
  }

  // 13. Native Android PKCE Authorization Code Flow (/api/auth/native/*)
  if (subPath === '/native/authorize' && req.method === 'POST') {
    const session = await getSessionFromRequest(req);
    if (!session || !verifyCsrfHeader(req, session)) {
      return sendJson(res, 403, { error: 'Authenticated web session and valid CSRF header required.' }), true;
    }
    if (session.authChannel === 'native_bearer') {
      return sendJson(res, 403, { error: 'Native authorization codes must originate from a verified browser session.' }), true;
    }
    const body = await readJsonBody(req);
    const authRes = await createNativeAuthorizationCode({
      req,
      session,
      clientId: String(body.clientId ?? '').trim(),
      redirectUri: String(body.redirectUri ?? '').trim(),
      codeChallenge: String(body.codeChallenge ?? '').trim(),
      codeChallengeMethod: String(body.codeChallengeMethod ?? 'S256').trim(),
      state: String(body.state ?? '').trim(),
    });
    if (!authRes.ok) {
      return sendJson(res, authRes.status, { error: authRes.error }), true;
    }
    sendJson(res, 200, { ok: true, redirectUrl: authRes.redirectUrl });
    return true;
  }

  if (subPath === '/native/token' && req.method === 'POST') {
    const rl = await consumeRateLimit(`native_tok:${ipHash}`, 60, 300, 120);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Too many mobile token requests. Please retry shortly.' }), true;
    }
    const body = await readJsonBody(req);
    const grantType = String(body.grantType ?? body.grant_type ?? '').trim();

    let tokenResult:
      | {
          ok: true;
          accessToken: string;
          refreshToken: string;
          csrfToken: string;
          expiresInSeconds: number;
          userId: string;
          aalLevel: 'aal1' | 'aal2';
        }
      | { ok: false; status: number; error: string };

    if (grantType === 'authorization_code') {
      tokenResult = await exchangeNativeAuthorizationCode({
        req,
        res,
        code: String(body.code ?? '').trim(),
        codeVerifier: String(body.codeVerifier ?? body.code_verifier ?? '').trim(),
        redirectUri: String(body.redirectUri ?? body.redirect_uri ?? '').trim(),
        clientId: String(body.clientId ?? body.client_id ?? '').trim(),
        keystoreKeyId: typeof body.keystoreKeyId === 'string' ? body.keystoreKeyId : undefined,
      });
    } else if (grantType === 'refresh_token') {
      tokenResult = await rotateNativeRefreshToken({
        req,
        res,
        refreshToken: String(body.refreshToken ?? body.refresh_token ?? '').trim(),
        keystoreKeyId: typeof body.keystoreKeyId === 'string' ? body.keystoreKeyId : undefined,
      });
    } else {
      return sendJson(res, 400, { error: 'Unsupported native grant_type.' }), true;
    }

    if (!tokenResult.ok) {
      return sendJson(res, tokenResult.status, { error: tokenResult.error }), true;
    }

    const [{ data: prof }, settings] = await Promise.all([
      db
        .from('profiles')
        .select('id, email, full_name, role, avatar_url, phone, status, notification_preferences, must_change_password, email_verified_at, password_set_at, login_email_verification_enabled, mfa_enrolled_at, created_at, mfa_totp_factors(verified_at)')
        .eq('id', tokenResult.userId)
        .maybeSingle(),
      getInstitutionSettingsWithRedis(),
    ]);

    if (!prof || prof.status !== 'active') {
      return sendJson(res, 403, { error: 'Account inactive or suspended.' }), true;
    }

    const roleContext = await fetchRoleContextForUser(db, prof.role, prof.id, prof.status, false);
    const profObj = prof as unknown as Record<string, unknown> & {
      mfa_totp_factors?: { verified_at?: string | null } | Array<{ verified_at?: string | null }> | null;
    };
    const { mfa_totp_factors: mfaNodes, ...cleanProfile } = profObj;
    const hasVerifiedMfa = Array.isArray(mfaNodes)
      ? mfaNodes.some((f) => Boolean(f?.verified_at))
      : Boolean(mfaNodes?.verified_at);

    sendJson(res, 200, {
      ok: true,
      accessToken: tokenResult.accessToken,
      refreshToken: tokenResult.refreshToken,
      csrfToken: tokenResult.csrfToken,
      expiresInSeconds: tokenResult.expiresInSeconds,
      aalLevel: tokenResult.aalLevel,
      hasVerifiedMfa,
      profile: cleanProfile,
      teacher: roleContext.teacher,
      student: roleContext.student,
      hodDepartments: roleContext.hodDepartments,
      parentLinks: roleContext.parentLinks,
      settings,
      application: roleContext.application,
    });
    return true;
  }

  if (subPath === '/native/revoke' && req.method === 'POST') {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    const body = await readJsonBody(req).catch(() => ({}));
    const refreshToken = typeof (body as { refreshToken?: unknown }).refreshToken === 'string'
      ? (body as { refreshToken: string }).refreshToken
      : undefined;
    if (session) {
      if (!verifyCsrfHeader(req, session)) {
        return sendJson(res, 403, { error: 'Invalid CSRF header.' }), true;
      }
      await revokeCurrentSession(req, res);
      await logSecurityEvent({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        eventType: 'NATIVE_LOGOUT',
        outcome: 'success',
        severity: 'info',
        targetUserId: session.userId,
        ipHash: getIpHash(req),
        userAgent: getUserAgentLabel(req),
        idempotencyKey: `native_logout:${session.sessionId}`,
      });
    }
    await revokeNativeRefreshToken({
      refreshToken,
      userId: session?.userId,
      reason: 'User signed out of mobile app',
    });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (subPath === '/logout' && req.method === 'POST') {
    const session = await getSessionFromRequest(req, { allowRestricted: true });
    const body = await readJsonBody(req).catch(() => ({}));
    const forgetDevice = Boolean((body as { forgetDevice?: unknown }).forgetDevice);
    const refreshToken = typeof (body as { refreshToken?: unknown }).refreshToken === 'string'
      ? (body as { refreshToken: string }).refreshToken
      : undefined;
    await revokeCurrentSession(req, res);
    if (session) {
      const ipHash = getIpHash(req);
      const ua = getUserAgentLabel(req);
      await Promise.all([
        logSecurityEvent({
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          eventType: 'USER_LOGOUT',
          outcome: 'success',
          severity: 'info',
          targetUserId: session.userId,
          ipHash,
          userAgent: ua,
          metadata: { forgotDevice: forgetDevice },
          idempotencyKey: `logout:${session.sessionId}`,
        }),
        db.from('login_history').insert({
          user_id: session.userId,
          role: session.role,
          event_type: 'logout',
          status: 'success',
          ip_hash: ipHash,
          user_agent: ua,
        }),
      ]);
    }
    if (refreshToken) {
      await revokeNativeRefreshToken({ refreshToken, reason: 'User signed out' });
    }
    if (forgetDevice) {
      await forgetCurrentTrustedDevice(req, res, undefined, 'User signed out and forgot device');
    }
    sendJson(res, 200, { ok: true, forgotDevice: forgetDevice });
    return true;
  }

  return false;
}
