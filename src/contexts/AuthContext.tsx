import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { clearPrivateQueryCache, invalidateAttendanceQueries } from '../lib/queryClient';
import { registerFcmDeviceToken, subscribeForegroundFcmMessages, unregisterFcmDeviceToken } from '../lib/fcmClient';
import {
  clearActiveNativeFcmToken,
  clearNativeRefreshVault,
  consumeMatchingNativePkceCallback,
  getActiveNativeFcmToken,
  getNativeDeviceKeyInfo,
  isNativeAndroid,
  loadNativeRefreshVault,
  NATIVE_REDIRECT_URI,
  startNativePkceBrowserFlow,
  storeNativeRefreshVault,
} from '../lib/native';
import {
  apiRequest,
  invalidateInflightGetRequests,
  setCsrfToken,
  setNativeAccessToken,
  setNativeRefreshHandler,
} from '../utils/apiClient';
import {
  CHUNK_RELOAD_GUARD_KEY,
  clearApplicationRuntimeCaches,
  clearSensitiveBrowserState,
  evaluatePasswordStrength,
  getDeviceFingerprint,
  maskEmailAddress,
  PERSIST_SESSION_STORAGE_KEY,
  TAB_SESSION_STORAGE_KEY,
} from '../utils/security';

export function hasCompleteRoleContext(payload: {
  profile?: Profile | null;
  student?: Student | null;
  teacher?: Teacher | null;
}): boolean {
  const prof = payload.profile;
  if (!prof) return false;
  if (prof.status !== 'active') return true;
  if (prof.role === 'student') return Boolean(payload.student);
  if (prof.role === 'teacher') return Boolean(payload.teacher);
  return true;
}

const TAB_LIFECYCLE_CHANNEL = 'attendify-tab-lifecycle';
const LOGOUT_SYNC_STORAGE_KEY = 'attendify-logout-broadcast';
const TAB_INSTANCE_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab_${Math.random().toString(36).slice(2)}`;

function markCurrentTabSessionActive(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, '1');
  } catch {
    // Ignore storage restrictions
  }
}

async function detectAllPreviousTabsClosed(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (sessionStorage.getItem(TAB_SESSION_STORAGE_KEY) === '1') {
      return false; // Same tab reload (F5 / SPA refresh)
    }
    if (localStorage.getItem(PERSIST_SESSION_STORAGE_KEY) === '1') {
      return false; // User explicitly opted into keeping session across browser restarts
    }
  } catch {
    return false;
  }

  // Ask any already-open Attendify tabs if the application is still open in another tab
  if (typeof BroadcastChannel === 'undefined') {
    return false;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(TAB_LIFECYCLE_CHANNEL);
      channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
        if (!settled && event.data?.type === 'pong') {
          settled = true;
          if (timer) clearTimeout(timer);
          channel?.close();
          resolve(false);
        }
      };
      channel.postMessage({ type: 'ping' });
      timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          channel?.close();
          resolve(true);
        }
      }, 65);
    } catch {
      if (timer) clearTimeout(timer);
      channel?.close();
      resolve(false);
    }
  });
}
import type {
  HodDepartmentLink,
  InstitutionSettings,
  ParentStudentLink,
  Profile,
  Student,
  StudentRegistrationApplication,
  Teacher,
  UserRole,
} from '../types/database';

export interface StudentInfoPayload {
  fullName: string;
  rollNumber: string;
  prnNumber: string;
  email: string;
  courseId: string;
  academicYearId: string;
  semesterId: string;
  divisionId: string;
}

export interface StudentSignupPayload extends StudentInfoPayload {
  password: string;
}

export interface TeacherInviteSignupPayload {
  token: string;
  email: string;
  fullName: string;
  password: string;
}

export interface EmailChallengeState {
  challengeId: string;
  maskedEmail: string;
}

interface SessionPayload {
  authenticated: boolean;
  restricted?: boolean;
  pendingChallengeId?: string | null;
  accessToken?: string;
  refreshToken?: string;
  csrfToken?: string;
  aalLevel?: 'aal1' | 'aal2';
  hasVerifiedMfa?: boolean;
  profile?: Profile | null;
  teacher?: Teacher | null;
  student?: Student | null;
  hodDepartments?: HodDepartmentLink[];
  parentLinks?: ParentStudentLink[];
  settings?: InstitutionSettings | null;
  application?: Partial<StudentRegistrationApplication> & { application_ref?: string } | null;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  teacher: Teacher | null;
  student: Student | null;
  application: (Partial<StudentRegistrationApplication> & { application_ref?: string }) | null;
  hodDepartments: HodDepartmentLink[];
  parentLinks: ParentStudentLink[];
  settings: InstitutionSettings | null;
  loading: boolean;
  restricted: boolean;
  authError: string | null;
  sessionExpired: boolean;
  mfaFactorIdRequired: string | null;
  emailChallengeRequired: EmailChallengeState | null;
  aalLevel: 'aal1' | 'aal2';
  hasVerifiedMfa: boolean;
  loginCaptchaRequired: boolean;
  signIn: (
    email: string,
    password: string,
    rememberMe?: boolean,
    turnstileToken?: string
  ) => Promise<{
    error: string | null;
    role?: UserRole;
    accountStatus?: string;
    mfaRequired?: boolean;
    emailChallengeRequired?: EmailChallengeState;
    captchaRequired?: boolean;
  }>;
  verifyMfaLogin: (code: string) => Promise<{
    error: string | null;
    role?: UserRole;
    emailChallengeRequired?: EmailChallengeState;
  }>;
  verifyLoginEmailOtp: (code: string) => Promise<{ error: string | null; role?: UserRole }>;
  signInWithNativeBrowser: () => Promise<{ error: string | null }>;
  completeNativeBrowserLogin: (callbackUrl: string) => Promise<{ error: string | null; role?: UserRole }>;
  nativeKeystoreKeyId: string | null;
  startStudentOtpSignup: (
    payload: StudentInfoPayload,
    turnstileToken?: string
  ) => Promise<{
    error: string | null;
    challengeId?: string;
    maskedEmail?: string;
    expiresInSeconds?: number;
    resendCooldownSeconds?: number;
  }>;
  verifyStudentSignupOtp: (
    challengeId: string,
    email: string,
    code: string
  ) => Promise<{ error: string | null; registrationToken?: string; statusCode?: number; code?: string; attemptsRemaining?: number }>;
  completeStudentSignupPassword: (
    registrationToken: string,
    password: string,
    info: StudentInfoPayload
  ) => Promise<{ error: string | null; applicationRef?: string }>;
  resendStudentOtp: (
    email: string,
    firstName: string,
    turnstileToken?: string
  ) => Promise<{ error: string | null; challengeId?: string; maskedEmail?: string }>;
  signUpStudent: (payload: StudentSignupPayload) => Promise<{ error: string | null; requiresEmailVerification?: boolean }>;
  acceptTeacherInvite: (payload: TeacherInviteSignupPayload) => Promise<{ error: string | null; requiresEmailVerification?: boolean }>;
  signOut: (options?: { forgetDevice?: boolean }) => Promise<void>;
  revokeOtherSessions: () => Promise<{ error: string | null }>;
  sendPasswordReset: (email: string, turnstileToken?: string) => Promise<{ error: string | null; challengeId?: string; maskedEmail?: string }>;
  verifyRecoveryOtp: (challengeId: string, email: string, otp: string) => Promise<{ error: string | null; recoveryToken?: string }>;
  completeRecoveryReset: (email: string, recoveryToken: string, newPassword: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
  setupMfaFactor: () => Promise<{ error: string | null; otpauthUri?: string; secretManual?: string }>;
  confirmMfaFactor: (code: string) => Promise<{ error: string | null; recoveryCodes?: string[] }>;
  refreshAuthData: () => Promise<void>;
  clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

// Single-flight mutex prevents concurrent 401 responses on Android from sending
// duplicate refresh tokens and triggering reuse-revocation on /api/auth/native/token.
let inflightNativeRefreshPromise: Promise<boolean> | null = null;

function syntheticUserFromProfile(profile: Profile): User {
  return {
    id: profile.id,
    email: profile.email,
    email_confirmed_at: profile.email_verified_at ?? undefined,
    app_metadata: { role: profile.role },
    user_metadata: { full_name: profile.full_name },
    aud: 'authenticated',
    created_at: profile.created_at,
  } as User;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [student, setStudent] = useState<Student | null>(null);
  const [application, setApplication] = useState<(Partial<StudentRegistrationApplication> & { application_ref?: string }) | null>(null);
  const [hodDepartments, setHodDepartments] = useState<HodDepartmentLink[]>([]);
  const [parentLinks, setParentLinks] = useState<ParentStudentLink[]>([]);
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [restricted, setRestricted] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [mfaFactorIdRequired, setMfaFactorIdRequired] = useState<string | null>(null);
  const [emailChallengeRequired, setEmailChallengeRequired] = useState<EmailChallengeState | null>(null);
  const [aalLevel, setAalLevel] = useState<'aal1' | 'aal2'>('aal1');
  const [hasVerifiedMfa, setHasVerifiedMfa] = useState<boolean>(false);
  const [loginCaptchaRequired, setLoginCaptchaRequired] = useState<boolean>(false);
  const [nativeKeystoreKeyId, setNativeKeystoreKeyId] = useState<string | null>(null);

  const clearLocalAuthState = useCallback(() => {
    invalidateInflightGetRequests();
    setNativeAccessToken(null);
    setCsrfToken(null);
    void clearNativeRefreshVault();
    clearSensitiveBrowserState();
    clearPrivateQueryCache();
    clearApplicationRuntimeCaches();
    setSession(null);
    setUser(null);
    setProfile(null);
    setTeacher(null);
    setStudent(null);
    setApplication(null);
    setHodDepartments([]);
    setParentLinks([]);
    setMfaFactorIdRequired(null);
    setEmailChallengeRequired(null);
    setRestricted(false);
    setAalLevel('aal1');
    setHasVerifiedMfa(false);
  }, []);

  const applyServerSession = useCallback((payload: SessionPayload | null) => {
    if (!payload || !payload.profile) {
      return false;
    }
    markCurrentTabSessionActive();
    if (payload.accessToken) {
      setNativeAccessToken(payload.accessToken);
    }
    if (payload.csrfToken) {
      setCsrfToken(payload.csrfToken);
    }
    if (payload.settings) {
      setSettings(payload.settings);
    }

    const prof = payload.profile;
    const isRestricted = Boolean(payload.restricted) || payload.authenticated === false;
    setRestricted(isRestricted);
    setProfile(prof);
    setUser(syntheticUserFromProfile(prof));
    setTeacher(payload.teacher ?? null);
    setStudent(payload.student ?? null);
    setApplication(payload.application ?? null);
    setHodDepartments(payload.hodDepartments ?? []);
    setParentLinks(payload.parentLinks ?? []);
    setAalLevel(payload.aalLevel ?? 'aal1');
    setHasVerifiedMfa(Boolean(payload.hasVerifiedMfa));
    if (isRestricted) {
      if (payload.pendingChallengeId) {
        setEmailChallengeRequired({
          challengeId: payload.pendingChallengeId,
          maskedEmail: maskEmailAddress(prof.email),
        });
      } else if (prof.role === 'admin' && payload.hasVerifiedMfa && payload.aalLevel !== 'aal2') {
        setMfaFactorIdRequired('totp-server');
      }
    } else {
      setEmailChallengeRequired(null);
      setMfaFactorIdRequired(null);
    }
    return true;
  }, []);

  const loadLegacySupabaseContext = useCallback(async (currentUser: User | null) => {
    if (!isSupabaseConfigured) {
      return;
    }

    const { data: settingsData } = await supabase.from('institution_settings').select('*').limit(1).maybeSingle();
    if (settingsData) setSettings(settingsData as InstitutionSettings);

    if (!currentUser) {
      setProfile(null);
      setTeacher(null);
      setStudent(null);
      setHodDepartments([]);
      setParentLinks([]);
      return;
    }

    const [{ data: aalData }, { data: factorsData }, { data: profileData }] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors(),
      supabase.from('profiles').select('*').eq('id', currentUser.id).maybeSingle(),
    ]);

    setAalLevel(aalData?.currentLevel === 'aal2' ? 'aal2' : 'aal1');
    setHasVerifiedMfa(Boolean(factorsData?.totp?.some((f) => f.status === 'verified')));

    const typedProfile = (profileData as Profile | null) ?? null;
    setProfile(typedProfile);

    if (typedProfile?.status === 'active') {
      if (typedProfile.role === 'teacher') {
        const { data } = await supabase.from('teachers').select('*, department:departments(*)').eq('profile_id', currentUser.id).maybeSingle();
        setTeacher((data as Teacher | null) ?? null);
      } else if (typedProfile.role === 'student') {
        const { data } = await supabase
          .from('students')
          .select('*, course:courses(*), academic_year:academic_years(*), semester:semesters(*), division:divisions(*), batch:batches(*)')
          .eq('profile_id', currentUser.id)
          .maybeSingle();
        setStudent((data as Student | null) ?? null);
      }
    }
  }, []);

  const rotateNativeSessionFromVault = useCallback(async (): Promise<boolean> => {
    if (!isNativeAndroid()) return false;
    if (inflightNativeRefreshPromise) {
      return inflightNativeRefreshPromise;
    }
    const run = (async (): Promise<boolean> => {
      const stored = await loadNativeRefreshVault();
      if (!stored?.refreshToken) return false;
      const keyInfo = await getNativeDeviceKeyInfo();
      if (keyInfo?.keystoreKeyId) {
        setNativeKeystoreKeyId(keyInfo.keystoreKeyId);
      }
      const res = await apiRequest<SessionPayload>('/api/auth/native/token', {
        method: 'POST',
        body: {
          grantType: 'refresh_token',
          refreshToken: stored.refreshToken,
          keystoreKeyId: keyInfo?.keystoreKeyId ?? stored.keystoreKeyId ?? undefined,
        },
      });
      if (!res.ok || !res.data?.accessToken || !res.data?.profile) {
        if (res.status === 401 || res.status === 403) {
          await clearNativeRefreshVault();
          setNativeAccessToken(null);
          setCsrfToken(null);
          setSessionExpired(true);
        }
        return false;
      }
      if (res.data.refreshToken) {
        await storeNativeRefreshVault({
          refreshToken: res.data.refreshToken,
          userId: res.data.profile.id,
          keystoreKeyId: keyInfo?.keystoreKeyId ?? stored.keystoreKeyId ?? null,
        });
      }
      applyServerSession({ ...res.data, authenticated: true });
      return true;
    })().finally(() => {
      inflightNativeRefreshPromise = null;
    });
    inflightNativeRefreshPromise = run;
    return run;
  }, [applyServerSession]);

  const refreshAuthData = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      if (isNativeAndroid()) {
        const keyInfo = await getNativeDeviceKeyInfo();
        if (keyInfo?.keystoreKeyId) {
          setNativeKeystoreKeyId(keyInfo.keystoreKeyId);
        }
        const refreshed = await rotateNativeSessionFromVault();
        if (refreshed) {
          setLoading(false);
          return;
        }
        setUser(null);
        setProfile(null);
        setTeacher(null);
        setStudent(null);
        setApplication(null);
        setLoading(false);
        return;
      }

      // 1. Primary Attendify 5.0 Independent HttpOnly Cookie Session (Web / PWA)
      const res = await apiRequest<SessionPayload>('/api/auth/session', { method: 'GET' });
      if (!res.ok) {
        setAuthError(res.error ?? 'Unable to verify your session.');
      }
      if (res.ok && res.data?.settings) {
        setSettings(res.data.settings);
      }
      if (res.ok && res.data && (res.data.authenticated || res.data.restricted) && res.data.profile) {
        const closedPreviously = await detectAllPreviousTabsClosed();
        if (closedPreviously) {
          setCsrfToken(res.data.csrfToken ?? null);
          await apiRequest('/api/auth/logout', { method: 'POST', body: {} }).catch(() => undefined);
          if (isSupabaseConfigured) {
            await supabase.auth.signOut().catch(() => undefined);
          }
          setCsrfToken(null);
          clearSensitiveBrowserState();
          clearPrivateQueryCache();
          setSession(null);
          setUser(null);
          setProfile(null);
          setTeacher(null);
          setStudent(null);
          setApplication(null);
          setHodDepartments([]);
          setParentLinks([]);
          setLoading(false);
          return;
        }
        applyServerSession(res.data);
        setLoading(false);
        return;
      }

      // 2. Fallback preservation bridge for pre-existing Supabase Auth sessions (until final cutover)
      if (isSupabaseConfigured) {
        const { data: sessData } = await supabase.auth.getSession();
        if (sessData.session?.user) {
          setSession(sessData.session);
          setUser(sessData.session.user);
          await loadLegacySupabaseContext(sessData.session.user);
          setLoading(false);
          return;
        }
      }

      // Unauthenticated: only fetch settings if server didn't already include them
      if (isSupabaseConfigured && !res.data?.settings) {
        const { data: sData } = await supabase.from('institution_settings').select('*').limit(1).maybeSingle();
        if (sData) setSettings(sData as InstitutionSettings);
      }
      setUser(null);
      setProfile(null);
      setTeacher(null);
      setStudent(null);
      setApplication(null);
      setRestricted(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to reach Attendify authentication service.');
    } finally {
      setLoading(false);
    }
  }, [applyServerSession, loadLegacySupabaseContext, rotateNativeSessionFromVault]);

  const completeNativeBrowserLogin = useCallback(
    async (callbackUrl: string): Promise<{ error: string | null; role?: UserRole }> => {
      const parsed = await consumeMatchingNativePkceCallback(callbackUrl);
      if (!parsed.ok) {
        if (parsed.ignored) return { error: null };
        const msg = parsed.error ?? 'Mobile authorization failed.';
        setAuthError(msg);
        return { error: msg };
      }

      const keyInfo = await getNativeDeviceKeyInfo();
      if (keyInfo?.keystoreKeyId) {
        setNativeKeystoreKeyId(keyInfo.keystoreKeyId);
      }

      const res = await apiRequest<SessionPayload>('/api/auth/native/token', {
        method: 'POST',
        body: {
          grantType: 'authorization_code',
          code: parsed.code,
          codeVerifier: parsed.codeVerifier,
          redirectUri: parsed.redirectUri,
          clientId: parsed.clientId,
          keystoreKeyId: keyInfo?.keystoreKeyId,
        },
      });

      if (!res.ok || !res.data?.accessToken || !res.data?.profile) {
        const msg = res.error ?? 'Unable to complete native authorization exchange.';
        setAuthError(msg);
        return { error: msg };
      }

      if (res.data.refreshToken) {
        await storeNativeRefreshVault({
          refreshToken: res.data.refreshToken,
          userId: res.data.profile.id,
          keystoreKeyId: keyInfo?.keystoreKeyId ?? null,
        });
      }

      clearPrivateQueryCache();
      setAuthError(null);
      setSessionExpired(false);
      applyServerSession({ ...res.data, authenticated: true });
      return { error: null, role: res.data.profile.role };
    },
    [applyServerSession]
  );

  const signInWithNativeBrowser = useCallback(async (): Promise<{ error: string | null }> => {
    try {
      await startNativePkceBrowserFlow('/auth/native-bridge');
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Unable to launch secure browser login.' };
    }
  }, []);

  useEffect(() => {
    if (!isNativeAndroid()) {
      setNativeRefreshHandler(null);
      return;
    }
    setNativeRefreshHandler(rotateNativeSessionFromVault);
    let removed = false;
    let urlHandle: { remove: () => Promise<void> } | null = null;
    void import('@capacitor/app')
      .then(async ({ App }) => {
        if (removed) return;
        const launch = await App.getLaunchUrl().catch(() => null);
        if (!removed && launch?.url?.startsWith(NATIVE_REDIRECT_URI)) {
          void completeNativeBrowserLogin(launch.url);
        }
        const handle = await App.addListener('appUrlOpen', ({ url }) => {
          if (!removed && url?.startsWith(NATIVE_REDIRECT_URI)) {
            void completeNativeBrowserLogin(url);
          }
        });
        if (removed) {
          void handle.remove();
        } else {
          urlHandle = handle;
        }
      })
      .catch(() => undefined);

    return () => {
      removed = true;
      setNativeRefreshHandler(null);
      if (urlHandle) void urlHandle.remove().catch(() => undefined);
    };
  }, [completeNativeBrowserLogin, rotateNativeSessionFromVault]);

  useEffect(() => {
    void refreshAuthData();
    if (typeof window === 'undefined') return;
    // Clear one-time chunk-reload guard after stable mount so future deployments recover cleanly once
    const guardTimer = window.setTimeout(() => {
      try {
        sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
      } catch {
        // Ignore storage errors
      }
    }, 5000);
    return () => window.clearTimeout(guardTimer);
  }, [refreshAuthData]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(TAB_LIFECYCLE_CHANNEL);
        channel.onmessage = (event: MessageEvent<{ type?: string; senderId?: string }>) => {
          if (event.data?.senderId === TAB_INSTANCE_ID) return;
          if (event.data?.type === 'ping') {
            channel?.postMessage({ type: 'pong', senderId: TAB_INSTANCE_ID });
          } else if (event.data?.type === 'logout') {
            clearLocalAuthState();
          }
        };
      } catch {
        channel = null;
      }
    }

    const handleStorageSync = (event: StorageEvent) => {
      if (event.key === LOGOUT_SYNC_STORAGE_KEY && event.newValue) {
        clearLocalAuthState();
      }
    };

    // Automatically purge in-memory & runtime browser caches when the page closes or unloads,
    // preserving only the in-tab sessionStorage flag so normal F5 refreshes stay signed in.
    const handleUnloadCleanup = () => {
      clearPrivateQueryCache();
      clearApplicationRuntimeCaches();
      clearSensitiveBrowserState({ preserveTabFlag: true });
    };

    window.addEventListener('storage', handleStorageSync);
    window.addEventListener('pagehide', handleUnloadCleanup);
    window.addEventListener('beforeunload', handleUnloadCleanup);

    return () => {
      window.removeEventListener('storage', handleStorageSync);
      window.removeEventListener('pagehide', handleUnloadCleanup);
      window.removeEventListener('beforeunload', handleUnloadCleanup);
      channel?.close();
    };
  }, [clearLocalAuthState]);

  // Keep Firebase Cloud Messaging push registration lazily out of initial login/render critical path
  useEffect(() => {
    if (!profile || profile.status !== 'active') return;
    if (profile.notification_preferences?.browser_push === false) return;

    let unsubscribe: () => void = () => undefined;
    let fallbackTimer: number | undefined;
    let idleHandle: number | undefined;
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const startFcm = () => {
      void registerFcmDeviceToken(profile.id);
      void subscribeForegroundFcmMessages(() => {
        // Refresh cached unread/dashboard queries smoothly without unmounting the dashboard behind a global auth loader
        invalidateAttendanceQueries();
      }).then((fn) => {
        unsubscribe = fn;
      });
    };

    if (typeof w.requestIdleCallback === 'function') {
      idleHandle = w.requestIdleCallback(startFcm, { timeout: 3500 });
    } else {
      fallbackTimer = window.setTimeout(startFcm, 2500);
    }

    return () => {
      if (idleHandle !== undefined && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleHandle);
      }
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
      }
      unsubscribe();
    };
  }, [profile, refreshAuthData]);

  const signIn = async (
    email: string,
    password: string,
    rememberMe = false,
    turnstileToken?: string
  ) => {
    setSessionExpired(false);
    setMfaFactorIdRequired(null);
    setEmailChallengeRequired(null);
    invalidateInflightGetRequests();
    clearPrivateQueryCache();

    const { fingerprint } = getDeviceFingerprint();
    const res = await apiRequest<
      SessionPayload & {
        ok?: boolean;
        role?: UserRole;
        accountStatus?: string;
        mfaRequired?: boolean;
        emailChallengeRequired?: boolean;
        challengeId?: string;
        maskedEmail?: string;
        captchaRequired?: boolean;
        redirectStatus?: string;
      }
    >('/api/auth/login', {
      method: 'POST',
      body: {
        email: email.trim().toLowerCase(),
        password,
        rememberMe,
        turnstileToken,
        deviceFingerprint: fingerprint,
      },
    });

    if (res.data?.captchaRequired) {
      setLoginCaptchaRequired(true);
    }

    if (!res.ok) {
      return {
        error: res.error ?? 'Incorrect email or password.',
        captchaRequired: Boolean(res.data?.captchaRequired),
        accountStatus: res.data?.redirectStatus,
      };
    }

    setLoginCaptchaRequired(false);

    try {
      if (rememberMe) {
        localStorage.setItem(PERSIST_SESSION_STORAGE_KEY, '1');
      } else {
        localStorage.removeItem(PERSIST_SESSION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage restriction
    }
    markCurrentTabSessionActive();

    if (res.data?.mfaRequired) {
      if (res.data.csrfToken) setCsrfToken(res.data.csrfToken);
      setRestricted(true);
      setMfaFactorIdRequired('totp-server');
      return { error: null, mfaRequired: true };
    }

    if (res.data?.emailChallengeRequired && res.data.challengeId) {
      if (res.data.csrfToken) setCsrfToken(res.data.csrfToken);
      setRestricted(true);
      const ch = {
        challengeId: res.data.challengeId,
        maskedEmail: res.data.maskedEmail ?? 'your email',
      };
      setEmailChallengeRequired(ch);
      return { error: null, emailChallengeRequired: ch };
    }

    // Hydrate directly in 0ms ONLY when server returns complete profile + verified role entity
    if (res.data?.profile && hasCompleteRoleContext(res.data)) {
      clearPrivateQueryCache();
      setAuthError(null);
      applyServerSession({
        ...res.data,
        authenticated: res.data.profile.status === 'active',
      });
    } else {
      clearPrivateQueryCache();
      await refreshAuthData();
    }
    return {
      error: null,
      role: res.data?.role,
      accountStatus: res.data?.accountStatus,
    };
  };

  const verifyMfaLogin = async (code: string) => {
    const res = await apiRequest<SessionPayload & { role?: UserRole; error?: string }>('/api/auth/mfa/verify', {
      method: 'POST',
      body: { code: code.trim() },
    });
    if (!res.ok) {
      return { error: res.error ?? 'Invalid verification code.' };
    }
    setMfaFactorIdRequired(null);
    markCurrentTabSessionActive();
    invalidateInflightGetRequests();
    if (res.data?.profile && hasCompleteRoleContext(res.data)) {
      clearPrivateQueryCache();
      setAuthError(null);
      applyServerSession({ ...res.data, authenticated: true });
    } else {
      clearPrivateQueryCache();
      await refreshAuthData();
    }
    return { error: null, role: res.data?.role };
  };

  const verifyLoginEmailOtp = async (code: string) => {
    const res = await apiRequest<SessionPayload & { role?: UserRole }>('/api/auth/login-email-verify', {
      method: 'POST',
      body: { otp: code.trim() },
    });
    if (!res.ok) {
      return { error: res.error ?? 'Invalid or expired login code.' };
    }
    setEmailChallengeRequired(null);
    markCurrentTabSessionActive();
    invalidateInflightGetRequests();
    if (res.data?.profile && hasCompleteRoleContext(res.data)) {
      clearPrivateQueryCache();
      setAuthError(null);
      applyServerSession({ ...res.data, authenticated: true });
    } else {
      clearPrivateQueryCache();
      await refreshAuthData();
    }
    return { error: null, role: res.data?.role };
  };

  const startStudentOtpSignup = async (payload: StudentInfoPayload, turnstileToken?: string) => {
    const res = await apiRequest<{
      challengeId: string;
      maskedEmail: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }>('/api/auth/register/start', {
      method: 'POST',
      body: { ...payload, turnstileToken },
    });
    if (!res.ok) {
      return { error: res.error ?? 'Unable to start student registration.' };
    }
    return {
      error: null,
      challengeId: res.data?.challengeId,
      maskedEmail: res.data?.maskedEmail,
      expiresInSeconds: res.data?.expiresInSeconds,
      resendCooldownSeconds: res.data?.resendCooldownSeconds,
    };
  };

  const verifyStudentSignupOtp = async (challengeId: string, email: string, code: string) => {
    const res = await apiRequest<{
      registrationToken?: string;
      code?: string;
      attemptsRemaining?: number;
    }>('/api/auth/register/verify-otp', {
      method: 'POST',
      body: { challengeId, email: email.trim().toLowerCase(), otp: code.trim() },
    });
    if (!res.ok) {
      return {
        error: res.error ?? 'Verification failed.',
        statusCode: res.status,
        code: res.data?.code,
        attemptsRemaining: res.data?.attemptsRemaining,
      };
    }
    return { error: null, registrationToken: res.data?.registrationToken };
  };

  const completeStudentSignupPassword = async (
    registrationToken: string,
    password: string,
    info: StudentInfoPayload
  ) => {
    const strength = evaluatePasswordStrength(password, settings?.password_min_length ?? 12);
    if (!strength.valid) {
      return { error: strength.feedback };
    }
    const res = await apiRequest<SessionPayload & { applicationRef?: string }>('/api/auth/register/complete', {
      method: 'POST',
      body: { registrationToken, password, ...info },
    });
    if (!res.ok) {
      return { error: res.error ?? 'Unable to complete student registration.' };
    }
    if (res.data?.profile) {
      applyServerSession({ ...res.data, authenticated: false, restricted: false });
    } else {
      await refreshAuthData();
    }
    return { error: null, applicationRef: res.data?.applicationRef };
  };

  const resendStudentOtp = async (email: string, firstName: string, turnstileToken?: string) => {
    const res = await apiRequest<{ challengeId: string; maskedEmail: string }>('/api/auth/register/resend', {
      method: 'POST',
      body: { email: email.trim().toLowerCase(), firstName, turnstileToken },
    });
    if (!res.ok) {
      return { error: res.error ?? 'Failed to resend verification code.' };
    }
    return { error: null, challengeId: res.data?.challengeId, maskedEmail: res.data?.maskedEmail };
  };

  const signUpStudent = async (payload: StudentSignupPayload) => {
    const startRes = await startStudentOtpSignup(payload);
    return { error: startRes.error, requiresEmailVerification: true };
  };

  const acceptTeacherInvite = async (payload: TeacherInviteSignupPayload) => {
    if (!isSupabaseConfigured) return { error: 'Supabase is not configured.' };
    const strength = evaluatePasswordStrength(payload.password, settings?.password_min_length ?? 12);
    if (!strength.valid) return { error: strength.feedback };

    const { data, error } = await supabase.auth.signUp({
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
      options: {
        emailRedirectTo: `${window.location.origin}/invite/teacher?token=${encodeURIComponent(payload.token)}`,
        data: { full_name: payload.fullName.trim(), requested_role: 'teacher' },
      },
    });
    if (error) return { error: error.message };
    if (data.user && data.session) {
      const { error: rpcErr } = await supabase.rpc('accept_teacher_invitation', { p_token: payload.token });
      if (rpcErr) return { error: rpcErr.message };
      await refreshAuthData();
      return { error: null, requiresEmailVerification: false };
    }
    return { error: null, requiresEmailVerification: true };
  };

  const signOut = async (options?: { forgetDevice?: boolean }) => {
    invalidateInflightGetRequests();
    clearPrivateQueryCache();
    localStorage.setItem('attendify-manual-signout', '1');

    // Revoke server credentials and push registrations BEFORE clearing in-memory tokens,
    // Keystore vault, or broadcasting logout to tabs (prevents self-clearing mid-request).
    await unregisterFcmDeviceToken();
    const nativeFcmToken = isNativeAndroid() ? getActiveNativeFcmToken() : null;
    if (nativeFcmToken) {
      await apiRequest('/api/notifications/devices/unregister', {
        method: 'POST',
        body: { token: nativeFcmToken },
      }).catch(() => undefined);
      clearActiveNativeFcmToken();
    }
    const vaultRecord = isNativeAndroid() ? await loadNativeRefreshVault() : null;
    if (isNativeAndroid()) {
      await apiRequest('/api/auth/native/revoke', {
        method: 'POST',
        body: { refreshToken: vaultRecord?.refreshToken },
      }).catch(() => undefined);
      await clearNativeRefreshVault();
    } else {
      await apiRequest('/api/auth/logout', {
        method: 'POST',
        body: { forgetDevice: Boolean(options?.forgetDevice) },
      });
    }
    if (isSupabaseConfigured) {
      await supabase.auth.signOut().catch(() => undefined);
    }

    clearLocalAuthState();
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel(TAB_LIFECYCLE_CHANNEL);
        ch.postMessage({ type: 'logout', ts: Date.now(), senderId: TAB_INSTANCE_ID });
        ch.close();
      }
      localStorage.setItem(LOGOUT_SYNC_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage or channel errors during sign-out broadcast
    }
  };

  const revokeOtherSessions = async () => {
    const res = await apiRequest('/api/auth/revoke-others', { method: 'POST', body: {} });
    if (!res.ok) return { error: res.error ?? 'Failed to revoke sessions.' };
    return { error: null };
  };

  const sendPasswordReset = async (email: string, turnstileToken?: string) => {
    const res = await apiRequest<{ challengeId?: string; maskedEmail?: string }>('/api/auth/recovery/start', {
      method: 'POST',
      body: { email: email.trim().toLowerCase(), turnstileToken },
    });
    if (!res.ok) return { error: res.error ?? 'Unable to send recovery code.' };
    return { error: null, challengeId: res.data?.challengeId, maskedEmail: res.data?.maskedEmail };
  };

  const verifyRecoveryOtp = async (challengeId: string, email: string, otp: string) => {
    const res = await apiRequest<{ recoveryToken?: string }>('/api/auth/recovery/verify-otp', {
      method: 'POST',
      body: { challengeId, email: email.trim().toLowerCase(), otp: otp.trim() },
    });
    if (!res.ok) return { error: res.error ?? 'Invalid recovery code.' };
    return { error: null, recoveryToken: res.data?.recoveryToken };
  };

  const completeRecoveryReset = async (email: string, recoveryToken: string, newPassword: string) => {
    const res = await apiRequest('/api/auth/recovery/reset', {
      method: 'POST',
      body: { email: email.trim().toLowerCase(), recoveryToken, newPassword },
    });
    if (!res.ok) return { error: res.error ?? 'Unable to update password.' };
    return { error: null };
  };

  const updatePassword = async (newPassword: string) => {
    const res = await apiRequest('/api/auth/password/change', {
      method: 'POST',
      body: { newPassword },
    });
    if (!res.ok) return { error: res.error ?? 'Unable to update password.' };
    await refreshAuthData();
    return { error: null };
  };

  const setupMfaFactor = async () => {
    const res = await apiRequest<{ otpauthUri?: string; secretManual?: string }>('/api/auth/mfa/setup', {
      method: 'POST',
      body: {},
    });
    if (!res.ok) return { error: res.error ?? 'Unable to initialize authenticator setup.' };
    return { error: null, otpauthUri: res.data?.otpauthUri, secretManual: res.data?.secretManual };
  };

  const confirmMfaFactor = async (code: string) => {
    const res = await apiRequest<{ recoveryCodes?: string[] }>('/api/auth/mfa/confirm-enroll', {
      method: 'POST',
      body: { code: code.trim() },
    });
    if (!res.ok) return { error: res.error ?? 'Invalid authenticator verification code.' };
    await refreshAuthData();
    return { error: null, recoveryCodes: res.data?.recoveryCodes };
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        teacher,
        student,
        application,
        hodDepartments,
        parentLinks,
        settings,
        loading,
        restricted,
        authError,
        sessionExpired,
        mfaFactorIdRequired,
        emailChallengeRequired,
        aalLevel,
        hasVerifiedMfa,
        loginCaptchaRequired,
        signIn,
        verifyMfaLogin,
        verifyLoginEmailOtp,
        signInWithNativeBrowser,
        completeNativeBrowserLogin,
        nativeKeystoreKeyId,
        startStudentOtpSignup,
        verifyStudentSignupOtp,
        completeStudentSignupPassword,
        resendStudentOtp,
        signUpStudent,
        acceptTeacherInvite,
        signOut,
        revokeOtherSessions,
        sendPasswordReset,
        verifyRecoveryOtp,
        completeRecoveryReset,
        updatePassword,
        setupMfaFactor,
        confirmMfaFactor,
        refreshAuthData,
        clearSessionExpired: () => setSessionExpired(false),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
