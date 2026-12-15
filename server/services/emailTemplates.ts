export type EmailTemplateKey =
  | 'verification_otp'
  | 'registration_submitted'
  | 'account_approved'
  | 'account_rejected'
  | 'registration_info_requested'
  | 'login_verification_code'
  | 'new_device_login'
  | 'password_recovery_otp'
  | 'password_changed'
  | 'teacher_invited'
  | 'account_suspended'
  | 'account_reactivated'
  | 'attendance_correction_approved'
  | 'attendance_correction_rejected'
  | 'attendance_shortage'
  | 'academic_announcement'
  | 'email_change_verification'
  | 'email_change_confirmed'
  | 'security_incident_warning';

export type EmailCategory = 'security' | 'registration' | 'recovery' | 'approval' | 'notification';

export interface EmailTemplateDefinition {
  key: EmailTemplateKey;
  name: string;
  category: EmailCategory;
  priority: 1 | 2 | 3; // 1 = critical auth/security, 2 = onboarding/approval, 3 = routine
  description: string;
  sampleVariables: Record<string, string>;
}

export interface RenderedEmailOutput {
  subject: string;
  preheader: string;
  category: EmailCategory;
  priority: 1 | 2 | 3;
  htmlContent: string;
  textContent: string;
}

export const EMAIL_TEMPLATE_CATALOG: EmailTemplateDefinition[] = [
  {
    key: 'verification_otp',
    name: 'Email Verification OTP',
    category: 'registration',
    priority: 1,
    description: '6-digit verification code sent during Step 2 of Student Registration.',
    sampleVariables: { firstName: 'Aarav', otp: '482916' },
  },
  {
    key: 'registration_submitted',
    name: 'Registration Confirmation',
    category: 'registration',
    priority: 2,
    description: 'Confirms email verification and password setup while awaiting administrator approval.',
    sampleVariables: { firstName: 'Aarav', applicationRef: 'APP-94A21C08', submittedDate: '15 Dec 2026', prn: 'PRN2026001', rollNumber: 'CSE3A12' },
  },
  {
    key: 'account_approved',
    name: 'Account Approved & Activated',
    category: 'approval',
    priority: 2,
    description: 'Welcomes the student after administrator enrollment verification.',
    sampleVariables: { firstName: 'Aarav' },
  },
  {
    key: 'account_rejected',
    name: 'Application Requires Attention / Rejected',
    category: 'approval',
    priority: 2,
    description: 'Neutral explanation when registration could not be approved, with institutional guidance.',
    sampleVariables: { firstName: 'Aarav', guidance: 'Your submitted PRN did not match semester enrollment records. Please visit the Academic Office or submit updated details.' },
  },
  {
    key: 'registration_info_requested',
    name: 'Clarification Requested',
    category: 'approval',
    priority: 2,
    description: 'Asks the applicant to clarify registration fields.',
    sampleVariables: { firstName: 'Aarav', guidance: 'Please confirm your assigned division with the CSE department coordinator.' },
  },
  {
    key: 'login_verification_code',
    name: 'Login Sign-In Verification',
    category: 'security',
    priority: 1,
    description: '6-digit single-use challenge code sent for unrecognized devices or enforced login checks.',
    sampleVariables: { firstName: 'Aarav', otp: '739104', requestedAt: '15 Dec 2026, 04:15 PM IST', deviceInfo: 'Chrome 131 on Windows Desktop' },
  },
  {
    key: 'new_device_login',
    name: 'New Device Security Alert',
    category: 'security',
    priority: 1,
    description: 'Notifies user when a sign-in completes from a new browser or device.',
    sampleVariables: { firstName: 'Aarav', loginDate: '15 Dec 2026', loginTime: '04:15 PM IST', browser: 'Chrome Browser', deviceType: 'Desktop Workstation' },
  },
  {
    key: 'password_recovery_otp',
    name: 'Password Recovery OTP',
    category: 'recovery',
    priority: 1,
    description: 'Single-use OTP code to reset password safely.',
    sampleVariables: { firstName: 'Aarav', otp: '605218' },
  },
  {
    key: 'password_changed',
    name: 'Password Changed Confirmation',
    category: 'security',
    priority: 1,
    description: 'Security receipt confirming password update and session revocation.',
    sampleVariables: { firstName: 'Aarav', changedAt: '15 Dec 2026, 04:20 PM IST' },
  },
  {
    key: 'teacher_invited',
    name: 'Faculty Secure Invitation',
    category: 'approval',
    priority: 2,
    description: 'Short-lived invitation link for administrator-approved faculty onboarding.',
    sampleVariables: { firstName: 'Prof. Kulkarni', inviteUrl: 'https://attendify-olive-eta.vercel.app/invite/teacher?token=sample' },
  },
  {
    key: 'account_suspended',
    name: 'Account Suspension Notice',
    category: 'security',
    priority: 1,
    description: 'Notifies account holder when access is restricted.',
    sampleVariables: { firstName: 'Aarav', reason: 'Temporary administrative hold pending enrollment audit.' },
  },
  {
    key: 'account_reactivated',
    name: 'Account Reactivated Notice',
    category: 'security',
    priority: 2,
    description: 'Confirms restoration of active Attendify access.',
    sampleVariables: { firstName: 'Aarav' },
  },
  {
    key: 'attendance_correction_approved',
    name: 'Attendance Correction Approved',
    category: 'notification',
    priority: 3,
    description: 'Notifies student when a correction request is approved.',
    sampleVariables: { firstName: 'Aarav', subjectName: 'Data Structures' },
  },
  {
    key: 'attendance_correction_rejected',
    name: 'Attendance Correction Rejected',
    category: 'notification',
    priority: 3,
    description: 'Notifies student when a correction request is declined.',
    sampleVariables: { firstName: 'Aarav', subjectName: 'Data Structures', guidance: 'Session sheet reviewed with faculty attendance log.' },
  },
  {
    key: 'attendance_shortage',
    name: 'Attendance Shortage Alert',
    category: 'notification',
    priority: 3,
    description: 'Concise shortage warning directing student to Recovery Planner.',
    sampleVariables: { firstName: 'Aarav', minPercentage: '75' },
  },
  {
    key: 'academic_announcement',
    name: 'Institutional Academic Announcement',
    category: 'notification',
    priority: 3,
    description: 'Important institutional notice distributed to authorized members.',
    sampleVariables: { firstName: 'Student', title: 'End-Semester Attendance Review Schedule', message: 'Check your subject attendance eligibility before 22 Dec 2026.' },
  },
  {
    key: 'email_change_verification',
    name: 'Email Address Change Verification',
    category: 'security',
    priority: 1,
    description: 'Verifies ownership of a new institutional email address before updating account.',
    sampleVariables: { firstName: 'Aarav', otp: '194820', newEmail: 'aarav.new@college.edu' },
  },
  {
    key: 'email_change_confirmed',
    name: 'Email Address Changed Confirmation',
    category: 'security',
    priority: 1,
    description: 'Confirmation receipt after account email change.',
    sampleVariables: { firstName: 'Aarav', changedAt: '15 Dec 2026, 04:30 PM IST' },
  },
  {
    key: 'security_incident_warning',
    name: 'Suspicious Activity Warning',
    category: 'security',
    priority: 1,
    description: 'Alerts account owner after repeated failed sign-in or OTP attempts.',
    sampleVariables: { firstName: 'Aarav', detectedAt: '15 Dec 2026, 04:32 PM IST' },
  },
];

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getThemeColors(theme: 'navy' | 'amber' | 'emerald' | 'indigo' | 'purple' | 'neutral' | 'danger') {
  switch (theme) {
    case 'emerald':
      return { headerBg: '#064E3B', accent: '#059669', badgeBg: '#ECFDF5', badgeText: '#065F46' };
    case 'amber':
      return { headerBg: '#111827', accent: '#D97706', badgeBg: '#FFFBEB', badgeText: '#92400E' };
    case 'purple':
      return { headerBg: '#1E1B4B', accent: '#4F46E5', badgeBg: '#EEF2FF', badgeText: '#3730A3' };
    case 'danger':
      return { headerBg: '#111827', accent: '#DC2626', badgeBg: '#FEF2F2', badgeText: '#991B1B' };
    case 'neutral':
      return { headerBg: '#1E293B', accent: '#475569', badgeBg: '#F1F5F9', badgeText: '#334155' };
    case 'indigo':
    case 'navy':
    default:
      return { headerBg: '#111827', accent: '#4F46E5', badgeBg: '#EEF2FF', badgeText: '#4338CA' };
  }
}

function buildEmailShell(opts: {
  theme: 'navy' | 'amber' | 'emerald' | 'indigo' | 'purple' | 'neutral' | 'danger';
  preheader: string;
  label: string;
  headline: string;
  subheadline?: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  appUrl: string;
  securityNote?: string;
  showShield?: boolean;
}): string {
  const palette = getThemeColors(opts.theme);
  const safePreheader = escapeHtml(opts.preheader);
  const safeLabel = escapeHtml(opts.label);
  const safeHeadline = escapeHtml(opts.headline);
  const safeAppUrl = escapeHtml(opts.appUrl);

  // Table-based 600px responsive HTML layout with inline CSS & hidden preheader (no web fonts, JS, or tracking pixels)
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${safeHeadline}</title>
</head>
<body style="margin:0;padding:0;background-color:#EEF2F7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#EEF2F7;">${safePreheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#EEF2F7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;">
          <!-- Branded Header -->
          <tr>
            <td style="background-color:${palette.headerBg};padding:26px 32px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td style="width:36px;height:36px;border-radius:10px;background-color:#4F46E5;text-align:center;vertical-align:middle;font-size:18px;font-weight:800;color:#FFFFFF;line-height:36px;">
                          A
                        </td>
                        <td style="padding-left:12px;">
                          <div style="font-size:18px;font-weight:700;color:#FFFFFF;line-height:1.2;letter-spacing:-0.01em;">Attendify</div>
                          <div style="font-size:12px;color:#CBD5E1;margin-top:2px;">Your classroom. Connected.</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  ${
                    opts.showShield
                      ? `<td align="right" valign="middle">
                          <span style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.2);color:#E2E8F0;font-size:11px;font-weight:700;letter-spacing:0.06em;">SHIELD PROTECTED</span>
                        </td>`
                      : ''
                  }
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:32px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:14px;">
                <tr>
                  <td style="padding:4px 10px;border-radius:999px;background-color:${palette.badgeBg};color:${palette.badgeText};font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">
                    ${safeLabel}
                  </td>
                </tr>
              </table>

              <h1 style="margin:0 0 8px 0;font-size:24px;line-height:1.25;font-weight:700;color:#0F172A;letter-spacing:-0.02em;">
                ${safeHeadline}
              </h1>
              ${
                opts.subheadline
                  ? `<p style="margin:0 0 18px 0;font-size:14px;line-height:1.5;color:#64748B;">${escapeHtml(opts.subheadline)}</p>`
                  : ''
              }

              <div style="font-size:15px;line-height:1.65;color:#0F172A;margin-top:16px;">
                ${opts.bodyHtml}
              </div>

              ${
                opts.ctaLabel && opts.ctaUrl
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;margin-bottom:8px;">
                      <tr>
                        <td align="center" style="border-radius:10px;background-color:${palette.accent};">
                          <a href="${escapeHtml(opts.ctaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 24px;font-size:14px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:10px;">
                            ${escapeHtml(opts.ctaLabel)}
                          </a>
                        </td>
                      </tr>
                    </table>`
                  : ''
              }

              ${
                opts.securityNote
                  ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;">
                      <tr>
                        <td style="padding:14px 16px;font-size:13px;line-height:1.55;color:#475569;">
                          <strong style="color:#0F172A;">Security Notice:</strong> ${escapeHtml(opts.securityNote)}
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;font-size:12px;line-height:1.6;color:#64748B;">
              <div style="font-weight:600;color:#0F172A;">Best regards, Team Attendify</div>
              <div style="margin-top:4px;">
                Official Portal: <a href="${safeAppUrl}" style="color:#4F46E5;text-decoration:none;">${safeAppUrl}</a>
              </div>
              <div style="margin-top:6px;font-size:11px;color:#94A3B8;">
                This automated transactional message contains no tracking pixels and no passwords.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderOtpCodeBlock(otp: string, caption: string): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;background-color:#F8FAFC;border:1px dashed #6366F1;border-radius:12px;">
    <tr>
      <td align="center" style="padding:22px 16px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#64748B;text-transform:uppercase;margin-bottom:8px;">
          ${escapeHtml(caption)}
        </div>
        <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:0.28em;color:#4F46E5;padding-left:0.28em;">
          ${escapeHtml(otp)}
        </div>
        <div style="font-size:12px;color:#64748B;margin-top:10px;">
          Valid for 5 minutes. Single use only.
        </div>
      </td>
    </tr>
  </table>`;
}

export function renderAttendifyEmail(
  templateKey: EmailTemplateKey,
  vars: Record<string, unknown>,
  appUrl: string
): RenderedEmailOutput {
  const firstName = String(vars.firstName ?? vars.full_name ?? 'there').split(/\s+/)[0] || 'there';
  const safeFirstName = escapeHtml(firstName);
  const def = EMAIL_TEMPLATE_CATALOG.find((t) => t.key === templateKey);
  const category = def?.category ?? 'notification';
  const priority = def?.priority ?? 3;

  switch (templateKey) {
    case 'verification_otp': {
      const otp = String(vars.otp ?? '');
      const subject = 'Verify your Attendify account securely';
      const preheader = 'Use your secure verification code to continue creating your account.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'navy',
          preheader,
          label: 'SECURE ACCOUNT VERIFICATION',
          headline: 'One step closer to your smarter campus.',
          showShield: true,
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Thank you for choosing Attendify. To protect your account and ensure a secure registration experience, please verify your email address using the code below.</p>
            ${renderOtpCodeBlock(otp, 'YOUR VERIFICATION CODE')}
            <div style="font-size:13px;font-weight:700;color:#0F172A;margin:16px 0 8px 0;">Your next steps:</div>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;color:#334155;">
              <tr><td style="padding:4px 0;">1. Verify your email address</td></tr>
              <tr><td style="padding:4px 0;">2. Create your secure password</td></tr>
              <tr><td style="padding:4px 0;">3. Receive institutional approval</td></tr>
              <tr><td style="padding:4px 0;">4. Access your personal dashboard</td></tr>
            </table>
            <p style="margin:16px 0 0 0;font-size:13px;color:#64748B;">Didn&rsquo;t request this verification? You can safely ignore this email.</p>`,
          securityNote:
            'Never share this verification code with anyone. Attendify will never ask you to disclose your password or verification code.',
        }),
        textContent: `Hello, ${firstName},\n\nThank you for choosing Attendify. Verify your email address using this 6-digit code:\n\nYOUR VERIFICATION CODE: ${otp}\nValid for 5 minutes. Single use only.\n\nNext steps:\n- Verify your email address\n- Create your secure password\n- Receive institutional approval\n- Access your personal dashboard\n\nNever share this verification code with anyone.\nDidn't request this verification? You can safely ignore this email.\n\nBest regards,\nTeam Attendify`,
      };
    }

    case 'registration_submitted': {
      const ref = escapeHtml(vars.applicationRef ?? vars.application_ref ?? 'PENDING');
      const submittedDate = escapeHtml(vars.submittedDate ?? new Date().toLocaleDateString('en-IN'));
      const subject = 'Your Attendify application has been received';
      const preheader = 'Your email is verified and your application is awaiting administrator review.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'amber',
          preheader,
          label: 'APPLICATION SUBMITTED',
          headline: "You're one step away.",
          appUrl,
          ctaLabel: 'Check Application Status',
          ctaUrl: `${appUrl}/account/pending`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">Your email has been verified successfully, and your Attendify registration has been submitted for institutional review. Your institution&rsquo;s administrator will verify your academic details before activating your account.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;margin-bottom:16px;">
              <tr>
                <td style="padding:16px;font-size:13px;line-height:1.7;color:#78350F;">
                  <div><strong>Application Reference:</strong> <span style="font-family:monospace;">${ref}</span></div>
                  <div><strong>Submission Date:</strong> ${submittedDate}</div>
                </td>
              </tr>
            </table>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;font-size:13px;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong style="color:#059669;">[Done]</strong> Email verification: Completed</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong style="color:#059669;">[Done]</strong> Password setup: Completed</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong style="color:#D97706;">[Review]</strong> Institutional approval: Under review</td></tr>
              <tr><td style="padding:10px 16px;"><strong style="color:#64748B;">[Pending]</strong> Account activation: Pending</td></tr>
            </table>`,
        }),
        textContent: `Hello, ${firstName},\n\nYour email has been verified successfully, and your Attendify registration (${String(vars.applicationRef ?? '')}) has been submitted for institutional review on ${String(vars.submittedDate ?? '')}.\n\nProgress:\n- Email verification: Completed\n- Password setup: Completed\n- Institutional approval: Under review\n- Account activation: Pending\n\nCheck status: ${appUrl}/account/pending`,
      };
    }

    case 'account_approved': {
      const subject = 'Welcome to Attendify — Your account is approved!';
      const preheader = 'Your institutional enrollment is verified and your Attendify dashboard is ready.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'emerald',
          preheader,
          label: 'ACCOUNT ACTIVATED',
          headline: "You're officially in!",
          subheadline: 'Welcome to a smarter academic experience.',
          appUrl,
          ctaLabel: 'Access Your Dashboard',
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">Great news! Your registration has been reviewed and approved by your institution&rsquo;s administrator. Your Attendify account is now active, and your academic dashboard is ready.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:12px;margin-bottom:16px;font-size:13px;color:#065F46;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #A7F3D0;"><strong>Email verification:</strong> Verified</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #A7F3D0;"><strong>Institutional approval:</strong> Approved</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #A7F3D0;"><strong>Account status:</strong> Active</td></tr>
              <tr><td style="padding:10px 16px;"><strong>Dashboard access:</strong> Enabled</td></tr>
            </table>
            <div style="font-size:13px;font-weight:700;color:#0F172A;margin-bottom:6px;">Available for you today:</div>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;color:#334155;">
              <tr><td style="padding:3px 0;">&bull; Real-time attendance tracking</td></tr>
              <tr><td style="padding:3px 0;">&bull; Subject-wise attendance analytics</td></tr>
              <tr><td style="padding:3px 0;">&bull; Personalized attendance recovery planning</td></tr>
              <tr><td style="padding:3px 0;">&bull; Digital timetables &amp; academic notifications</td></tr>
            </table>`,
        }),
        textContent: `Hello, ${firstName},\n\nGreat news! Your Attendify account is approved and active.\nSign in: ${appUrl}/login`,
      };
    }

    case 'account_rejected': {
      const guidance = escapeHtml(
        vars.guidance ?? vars.reason ?? 'Please contact your academic office to confirm your PRN, Roll Number, and semester enrollment.'
      );
      const subject = 'Update regarding your Attendify application';
      const preheader = 'An administrator has reviewed your registration application.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'neutral',
          preheader,
          label: 'APPLICATION UPDATE',
          headline: 'Your application requires attention.',
          appUrl,
          ctaLabel: 'Contact Your Institution',
          ctaUrl: `${appUrl}/contact`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Your recent Attendify student registration could not be confirmed against active institutional enrollment records.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #CBD5E1;border-radius:12px;">
              <tr>
                <td style="padding:14px 16px;font-size:13px;color:#334155;">
                  <strong>Guidance:</strong> ${guidance}
                </td>
              </tr>
            </table>`,
        }),
        textContent: `Hello, ${firstName},\n\nYour Attendify registration requires attention.\nGuidance: ${String(vars.guidance ?? vars.reason ?? 'Please contact your academic office.')}\nSupport: ${appUrl}/contact`,
      };
    }

    case 'registration_info_requested': {
      const guidance = escapeHtml(vars.guidance ?? vars.reason ?? 'Please check your submitted enrollment details.');
      const subject = 'Action needed on your Attendify registration';
      const preheader = 'An administrator requested clarification before approving your account.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'amber',
          preheader,
          label: 'CLARIFICATION REQUESTED',
          headline: 'Quick update needed for your application.',
          appUrl,
          ctaLabel: 'Check Application Status',
          ctaUrl: `${appUrl}/account/pending`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Your institution&rsquo;s administrator reviewed your application and noted the following question:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;">
              <tr><td style="padding:14px 16px;font-size:13px;color:#92400E;">${guidance}</td></tr>
            </table>`,
        }),
        textContent: `Hello, ${firstName},\n\nAdministrator clarification request: ${String(vars.guidance ?? vars.reason ?? '')}`,
      };
    }

    case 'login_verification_code': {
      const otp = String(vars.otp ?? '');
      const deviceInfo = escapeHtml(vars.deviceInfo ?? 'Web Browser');
      const requestedAt = escapeHtml(vars.requestedAt ?? new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }));
      const subject = 'Verify your Attendify sign-in';
      const preheader = 'Enter your 6-digit single-use sign-in verification code.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'indigo',
          preheader,
          label: 'LOGIN VERIFICATION',
          headline: "Let's make sure it's you.",
          showShield: true,
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Enter this single-use verification code to finish signing in to Attendify:</p>
            ${renderOtpCodeBlock(otp, 'SIGN-IN VERIFICATION CODE')}
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;font-size:13px;color:#334155;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Request Time:</strong> ${requestedAt}</td></tr>
              <tr><td style="padding:10px 16px;"><strong>Device / Browser:</strong> ${deviceInfo}</td></tr>
            </table>`,
          securityNote: 'If you did not attempt to sign in, do not share this code. Review your account security on the official Attendify website.',
        }),
        textContent: `Hello, ${firstName},\n\nSign-In Verification Code: ${otp}\nValid for 5 minutes.\nTime: ${String(vars.requestedAt ?? '')}\nDevice: ${String(vars.deviceInfo ?? '')}`,
      };
    }

    case 'new_device_login': {
      const loginDate = escapeHtml(vars.loginDate ?? '');
      const loginTime = escapeHtml(vars.loginTime ?? '');
      const browser = escapeHtml(vars.browser ?? 'Web Browser');
      const deviceType = escapeHtml(vars.deviceType ?? 'Device');
      const subject = 'New sign-in to your Attendify account';
      const preheader = 'A new browser or device signed in to your Attendify account.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'navy',
          preheader,
          label: 'NEW DEVICE ALERT',
          headline: 'A new device accessed your account.',
          showShield: true,
          appUrl,
          ctaLabel: 'Review Account Security',
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">Your Attendify account was signed in from a newly recognized browser or device:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;font-size:13px;color:#334155;">
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Date:</strong> ${loginDate}</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Time:</strong> ${loginTime}</td></tr>
              <tr><td style="padding:10px 16px;border-bottom:1px solid #E2E8F0;"><strong>Browser:</strong> ${browser}</td></tr>
              <tr><td style="padding:10px 16px;"><strong>Device Type:</strong> ${deviceType}</td></tr>
            </table>`,
          securityNote: 'If this was not you, sign in immediately, change your password, and use Log Out All Other Devices in Account Settings.',
        }),
        textContent: `Hello, ${firstName},\n\nA new device signed in to Attendify on ${String(vars.loginDate ?? '')} at ${String(vars.loginTime ?? '')} (${String(vars.browser ?? '')} / ${String(vars.deviceType ?? '')}). Review Account Security if this wasn't you.`,
      };
    }

    case 'password_recovery_otp': {
      const otp = String(vars.otp ?? '');
      const subject = 'Reset your Attendify password securely';
      const preheader = 'Use this single-use recovery code to set a new Attendify password.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'purple',
          preheader,
          label: 'PASSWORD RECOVERY',
          headline: 'Recover access to your account.',
          showShield: true,
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">We received a password reset request for your Attendify account. Enter the recovery verification code below to choose a new password:</p>
            ${renderOtpCodeBlock(otp, 'PASSWORD RECOVERY CODE')}`,
          securityNote: 'Never share this recovery code. Resetting your password will revoke all other active sessions and will not bypass administrator approval or MFA.',
        }),
        textContent: `Hello, ${firstName},\n\nPassword recovery code: ${otp}\nValid for 5 minutes. Single use only.`,
      };
    }

    case 'password_changed': {
      const changedAt = escapeHtml(vars.changedAt ?? new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }));
      const subject = 'Your Attendify password has been updated';
      const preheader = 'Security confirmation: your password was changed and other devices were signed out.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'navy',
          preheader,
          label: 'SECURITY RECEIPT',
          headline: 'Password updated successfully.',
          showShield: true,
          appUrl,
          ctaLabel: 'Recover Account Access',
          ctaUrl: `${appUrl}/forgot-password`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Your Attendify password was updated on <strong>${changedAt}</strong>, and all other active sessions have been revoked automatically.</p>`,
          securityNote: 'If you did not authorize this change, reset your password immediately and alert your institution administrator.',
        }),
        textContent: `Hello, ${firstName},\n\nYour Attendify password was updated on ${String(vars.changedAt ?? '')} and other sessions were signed out.`,
      };
    }

    case 'teacher_invited': {
      const inviteUrl = String(vars.inviteUrl ?? vars.invite_url ?? `${appUrl}/invite/teacher`);
      const subject = "You're invited to join Attendify";
      const preheader = 'An administrator invited you to activate your Attendify faculty workspace.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'indigo',
          preheader,
          label: 'FACULTY INVITATION',
          headline: 'Welcome to a smarter classroom.',
          appUrl,
          ctaLabel: 'Accept Secure Invitation',
          ctaUrl: inviteUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 16px 0;">An authorized administrator has invited you to join your institution on Attendify:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;color:#334155;">
              <tr><td style="padding:3px 0;">&bull; Digital attendance recording in one tap</td></tr>
              <tr><td style="padding:3px 0;">&bull; Assigned subject &amp; division management</td></tr>
              <tr><td style="padding:3px 0;">&bull; Instant classroom defaulter &amp; compliance reports</td></tr>
              <tr><td style="padding:3px 0;">&bull; Mobile-first classroom experience</td></tr>
            </table>`,
          securityNote: 'This secure single-use invitation is bound strictly to your institutional email address.',
        }),
        textContent: `Hello, ${firstName},\n\nAccept your Attendify faculty invitation: ${inviteUrl}`,
      };
    }

    case 'account_suspended': {
      const reason = escapeHtml(vars.reason ?? 'Administrative suspension.');
      const subject = 'Important notice: Your Attendify account is suspended';
      const preheader = 'Your Attendify access has been suspended by an administrator.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'danger',
          preheader,
          label: 'ACCESS RESTRICTED',
          headline: 'Your account has been suspended.',
          appUrl,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">Access to your Attendify account has been suspended and active sessions have been signed out.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FEF2F2;border:1px solid #FECACA;border-radius:12px;">
              <tr><td style="padding:14px 16px;font-size:13px;color:#991B1B;"><strong>Documented reason:</strong> ${reason}</td></tr>
            </table>`,
        }),
        textContent: `Hello, ${firstName},\n\nYour Attendify account was suspended. Reason: ${String(vars.reason ?? '')}`,
      };
    }

    case 'account_reactivated': {
      const subject = 'Your Attendify account is active again';
      const preheader = 'Your institutional Attendify access has been restored.';
      return {
        subject,
        preheader,
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'emerald',
          preheader,
          label: 'ACCESS RESTORED',
          headline: 'Your account has been reactivated.',
          appUrl,
          ctaLabel: 'Sign In to Attendify',
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p style="margin:0 0 12px 0;">Hello, ${safeFirstName},</p>
            <p style="margin:0 0 12px 0;">An institution administrator has reactivated your Attendify account. You can sign in normally.</p>`,
        }),
        textContent: `Hello, ${firstName},\n\nYour Attendify account has been reactivated. Sign in at ${appUrl}/login`,
      };
    }

    case 'attendance_correction_approved': {
      const subName = escapeHtml(vars.subjectName ?? 'your subject');
      return {
        subject: `Attendify — Attendance correction approved for ${String(vars.subjectName ?? 'subject')}`,
        preheader: 'Your attendance correction request has been approved.',
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'emerald',
          preheader: 'Correction approved.',
          label: 'ATTENDANCE CORRECTION',
          headline: 'Attendance correction approved.',
          appUrl,
          ctaLabel: 'View Attendance History',
          ctaUrl: `${appUrl}/student/corrections`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Your attendance correction request for <strong>${subName}</strong> has been approved and updated in official records.</p>`,
        }),
        textContent: `Hello, ${firstName},\n\nYour attendance correction request for ${String(vars.subjectName ?? '')} was approved.`,
      };
    }

    case 'attendance_correction_rejected': {
      const subName = escapeHtml(vars.subjectName ?? 'your subject');
      const guidance = escapeHtml(vars.guidance ?? 'Reviewed against faculty lecture log.');
      return {
        subject: `Attendify — Attendance correction update for ${String(vars.subjectName ?? 'subject')}`,
        preheader: 'An update is available for your attendance correction request.',
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'neutral',
          preheader: 'Correction update.',
          label: 'ATTENDANCE CORRECTION',
          headline: 'Correction request not approved.',
          appUrl,
          ctaLabel: 'Review Corrections',
          ctaUrl: `${appUrl}/student/corrections`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Your correction request for <strong>${subName}</strong> could not be approved (${guidance}).</p>`,
        }),
        textContent: `Hello, ${firstName},\n\nYour correction request for ${String(vars.subjectName ?? '')} was not approved (${String(vars.guidance ?? '')}).`,
      };
    }

    case 'attendance_shortage': {
      const minPct = escapeHtml(vars.minPercentage ?? '75');
      return {
        subject: 'Attendify — Attendance threshold notice',
        preheader: 'One or more subjects are below the minimum attendance threshold.',
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'amber',
          preheader: 'Attendance threshold reminder.',
          label: 'ATTENDANCE ALERT',
          headline: 'Attendance recovery attention recommended.',
          appUrl,
          ctaLabel: 'Open Recovery Planner',
          ctaUrl: `${appUrl}/student/recovery`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>At least one subject is currently below the required <strong>${minPct}%</strong> institutional threshold. Open your private Attendance Recovery Planner on Attendify to review recommended lectures.</p>`,
        }),
        textContent: `Hello, ${firstName},\n\nOne or more subjects are below ${String(vars.minPercentage ?? '75')}%. Open ${appUrl}/student/recovery to review details.`,
      };
    }

    case 'academic_announcement': {
      const title = escapeHtml(vars.title ?? 'Institutional Announcement');
      const message = escapeHtml(vars.message ?? '');
      return {
        subject: `Attendify Notice: ${String(vars.title ?? 'Institutional Update')}`,
        preheader: String(vars.message ?? '').slice(0, 120),
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'indigo',
          preheader: title,
          label: 'ACADEMIC ANNOUNCEMENT',
          headline: String(vars.title ?? 'Institutional Announcement'),
          appUrl,
          ctaLabel: 'Open Attendify Portal',
          ctaUrl: appUrl,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>${message}</p>`,
        }),
        textContent: `Hello, ${firstName},\n\n${String(vars.title ?? '')}\n${String(vars.message ?? '')}`,
      };
    }

    case 'email_change_verification': {
      const otp = String(vars.otp ?? '');
      return {
        subject: 'Verify your new Attendify email address',
        preheader: 'Use this 6-digit code to confirm your email change request.',
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'indigo',
          preheader: 'Email change verification.',
          label: 'EMAIL CHANGE',
          headline: 'Confirm your new email address.',
          showShield: true,
          appUrl,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Enter this code to confirm updating your Attendify email address:</p>${renderOtpCodeBlock(otp, 'EMAIL CHANGE CODE')}`,
          securityNote: 'If you did not request an email change, sign in and update your password immediately.',
        }),
        textContent: `Hello, ${firstName},\n\nYour email change verification code is: ${otp}`,
      };
    }

    case 'email_change_confirmed': {
      const changedAt = escapeHtml(vars.changedAt ?? new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }));
      return {
        subject: 'Your Attendify email address has been changed',
        preheader: 'Your account email update completed.',
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'navy',
          preheader: 'Email updated.',
          label: 'ACCOUNT SECURITY',
          headline: 'Account email updated.',
          showShield: true,
          appUrl,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Your institutional Attendify email was updated on <strong>${changedAt}</strong>.</p>`,
          securityNote: 'Contact your institution administrator immediately if you did not authorize this update.',
        }),
        textContent: `Hello, ${firstName},\n\nYour Attendify email address was updated on ${String(vars.changedAt ?? '')}.`,
      };
    }

    case 'security_incident_warning': {
      const detectedAt = escapeHtml(vars.detectedAt ?? new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }));
      return {
        subject: 'Attendify Security Warning — Unusual Authentication Activity',
        preheader: 'Multiple failed authentication attempts were blocked.',
        category,
        priority,
        htmlContent: buildEmailShell({
          theme: 'danger',
          preheader: 'Security alert.',
          label: 'SECURITY ALERT',
          headline: 'Unusual authentication activity blocked.',
          showShield: true,
          appUrl,
          ctaLabel: 'Review Account Security',
          ctaUrl: `${appUrl}/login`,
          bodyHtml: `<p>Hello, ${safeFirstName},</p><p>Multiple failed sign-in or verification attempts were detected around <strong>${detectedAt}</strong> and automatically throttled by Attendify security controls.</p>`,
          securityNote: 'Enable authenticator-app Multi-Factor Authentication (TOTP) under Account Settings for maximum protection.',
        }),
        textContent: `Hello, ${firstName},\n\nMultiple failed authentication attempts were detected around ${String(vars.detectedAt ?? '')} and throttled automatically.`,
      };
    }
  }
}
