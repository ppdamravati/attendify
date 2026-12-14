import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  HodDepartmentLink,
  InstitutionSettings,
  ParentStudentLink,
  Profile,
  Student,
  Teacher,
  UserRole,
} from '../types/database';

export interface StudentSignupPayload {
  fullName: string;
  rollNumber: string;
  prnNumber: string;
  email: string;
  courseId: string;
  academicYearId: string;
  semesterId: string;
  divisionId: string;
  password: string;
}

export interface TeacherInviteSignupPayload {
  token: string;
  email: string;
  fullName: string;
  password: string;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  teacher: Teacher | null;
  student: Student | null;
  hodDepartments: HodDepartmentLink[];
  parentLinks: ParentStudentLink[];
  settings: InstitutionSettings | null;
  loading: boolean;
  sessionExpired: boolean;
  mfaFactorIdRequired: string | null;
  signIn: (
    email: string,
    password: string,
    rememberMe?: boolean
  ) => Promise<{ error: string | null; role?: UserRole; mfaRequired?: boolean }>;
  verifyMfaLogin: (code: string) => Promise<{ error: string | null; role?: UserRole }>;
  signUpStudent: (payload: StudentSignupPayload) => Promise<{ error: string | null; requiresEmailVerification?: boolean }>;
  acceptTeacherInvite: (payload: TeacherInviteSignupPayload) => Promise<{ error: string | null; requiresEmailVerification?: boolean }>;
  signOut: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
  refreshAuthData: () => Promise<void>;
  clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function mapFriendlyAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please verify your email address using the link sent to your institutional inbox before signing in.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many sign-in attempts. Please wait a moment before trying again.';
  }
  return message;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [student, setStudent] = useState<Student | null>(null);
  const [hodDepartments, setHodDepartments] = useState<HodDepartmentLink[]>([]);
  const [parentLinks, setParentLinks] = useState<ParentStudentLink[]>([]);
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [mfaFactorIdRequired, setMfaFactorIdRequired] = useState<string | null>(null);

  const loadUserContext = useCallback(async (currentUser: User | null) => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    try {
      const { data: settingsData } = await supabase
        .from('institution_settings')
        .select('*')
        .limit(1)
        .maybeSingle();

      if (settingsData) {
        setSettings(settingsData as InstitutionSettings);
      }

      if (!currentUser) {
        setProfile(null);
        setTeacher(null);
        setStudent(null);
        setHodDepartments([]);
        setParentLinks([]);
        return;
      }

      const { data: profileData } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', currentUser.id)
        .maybeSingle();

      const typedProfile = (profileData as Profile | null) ?? null;
      setProfile(typedProfile);

      if (typedProfile?.role === 'teacher') {
        const { data: teacherData } = await supabase
          .from('teachers')
          .select('*, department:departments(*)')
          .eq('profile_id', currentUser.id)
          .maybeSingle();
        setTeacher((teacherData as Teacher | null) ?? null);
        setStudent(null);
        setHodDepartments([]);
        setParentLinks([]);
      } else if (typedProfile?.role === 'student') {
        const { data: studentData } = await supabase
          .from('students')
          .select('*, course:courses(*), academic_year:academic_years(*), semester:semesters(*), division:divisions(*), batch:batches(*)')
          .eq('profile_id', currentUser.id)
          .maybeSingle();
        setStudent((studentData as Student | null) ?? null);
        setTeacher(null);
        setHodDepartments([]);
        setParentLinks([]);
      } else if (typedProfile?.role === 'hod') {
        const { data: hodData } = await supabase
          .from('hod_departments')
          .select('*, department:departments(*)')
          .eq('profile_id', currentUser.id);
        setHodDepartments((hodData as HodDepartmentLink[] | null) ?? []);
        setTeacher(null);
        setStudent(null);
        setParentLinks([]);
      } else if (typedProfile?.role === 'parent') {
        const { data: pData } = await supabase
          .from('parent_student_links')
          .select('*, student:students(*, course:courses(*), semester:semesters(*), division:divisions(*))')
          .eq('parent_profile_id', currentUser.id)
          .eq('verification_status', 'verified');
        setParentLinks((pData as ParentStudentLink[] | null) ?? []);
        setTeacher(null);
        setStudent(null);
        setHodDepartments([]);
      } else {
        setTeacher(null);
        setStudent(null);
        setHodDepartments([]);
        setParentLinks([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    let isMounted = true;
    let hadSession = false;

    supabase.auth.getSession().then(({ data }) => {
      if (!isMounted) return;
      hadSession = Boolean(data.session);
      setSession(data.session);
      setUser(data.session?.user ?? null);
      void loadUserContext(data.session?.user ?? null);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;
      if (event === 'SIGNED_OUT' && hadSession && !localStorage.getItem('attendify-manual-signout')) {
        setSessionExpired(true);
      }
      localStorage.removeItem('attendify-manual-signout');
      hadSession = Boolean(nextSession);
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      void loadUserContext(nextSession?.user ?? null);
    });

    return () => {
      isMounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [loadUserContext]);

  const refreshAuthData = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.auth.getUser();
    setUser(data.user ?? null);
    await loadUserContext(data.user ?? null);
  }, [loadUserContext]);

  const recordLoginEvent = async (
    userId: string,
    email: string,
    eventType: 'login' | 'logout' | 'password_reset' | 'mfa_verified'
  ) => {
    try {
      await supabase.from('login_history').insert({
        user_id: userId,
        email: email.toLowerCase(),
        event_type: eventType,
        user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 220) : null,
      });
      if (eventType === 'login' || eventType === 'mfa_verified') {
        await supabase.from('profiles').update({ last_login_at: new Date().toISOString() }).eq('id', userId);
      }
    } catch {
      // Non-fatal if migration 005 has not been applied yet
    }
  };

  const signIn = async (
    email: string,
    password: string,
    rememberMe = true
  ): Promise<{ error: string | null; role?: UserRole; mfaRequired?: boolean }> => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.' };
    }

    setSessionExpired(false);
    setMfaFactorIdRequired(null);
    localStorage.setItem('attendify-remember-me', rememberMe ? '1' : '0');

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });

    if (error) {
      return { error: mapFriendlyAuthError(error.message) };
    }

    if (data.user) {
      // Check if MFA (TOTP) is enrolled & required
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        const { data: factors } = await supabase.auth.mfa.listFactors();
        const verifiedTotp = factors?.totp?.find((f) => f.status === 'verified');
        if (verifiedTotp) {
          setMfaFactorIdRequired(verifiedTotp.id);
          return { error: null, mfaRequired: true };
        }
      }

      const { data: profileData, error: profErr } = await supabase
        .from('profiles')
        .select('role, status')
        .eq('id', data.user.id)
        .maybeSingle();

      if (profErr || !profileData) {
        await supabase.auth.signOut();
        return { error: 'Unable to verify your institutional profile. Please contact your administrator.' };
      }

      if (profileData.status === 'suspended' || profileData.status === 'inactive') {
        localStorage.setItem('attendify-manual-signout', '1');
        await supabase.auth.signOut();
        return { error: 'Your account has been disabled by your administrator.' };
      }

      await recordLoginEvent(data.user.id, data.user.email ?? email, 'login');
      await loadUserContext(data.user);
      return { error: null, role: profileData.role as UserRole };
    }

    return { error: null };
  };

  const verifyMfaLogin = async (code: string): Promise<{ error: string | null; role?: UserRole }> => {
    if (!mfaFactorIdRequired) return { error: 'No MFA challenge active.' };
    const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId: mfaFactorIdRequired });
    if (chErr || !challenge) return { error: chErr?.message ?? 'MFA challenge failed.' };

    const { error: verErr } = await supabase.auth.mfa.verify({
      factorId: mfaFactorIdRequired,
      challengeId: challenge.id,
      code: code.trim(),
    });
    if (verErr) return { error: verErr.message };

    setMfaFactorIdRequired(null);
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return { error: 'Session verification failed.' };

    const { data: profileData } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', userData.user.id)
      .maybeSingle();

    await recordLoginEvent(userData.user.id, userData.user.email ?? '', 'mfa_verified');
    await loadUserContext(userData.user);
    return { error: null, role: profileData?.role as UserRole | undefined };
  };

  const signUpStudent = async (payload: StudentSignupPayload) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Configure .env before registering.' };
    }

    const redirectTo = `${window.location.origin}/login`;
    const { data, error } = await supabase.auth.signUp({
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
      options: {
        emailRedirectTo: redirectTo,
        data: {
          full_name: payload.fullName.trim(),
          requested_role: 'student',
          roll_number: payload.rollNumber.trim(),
          prn_number: payload.prnNumber.trim(),
          course_id: payload.courseId,
          academic_year_id: payload.academicYearId,
          semester_id: payload.semesterId,
          division_id: payload.divisionId,
        },
      },
    });

    if (error) {
      return { error: mapFriendlyAuthError(error.message) };
    }

    if (data.user && data.session) {
      const { error: rpcError } = await supabase.rpc('register_student_profile', {
        p_full_name: payload.fullName.trim(),
        p_roll_number: payload.rollNumber.trim(),
        p_prn_number: payload.prnNumber.trim(),
        p_course_id: payload.courseId,
        p_academic_year_id: payload.academicYearId,
        p_semester_id: payload.semesterId,
        p_division_id: payload.divisionId,
      });
      if (rpcError) {
        return { error: rpcError.message };
      }
      await loadUserContext(data.user);
      return { error: null, requiresEmailVerification: false };
    }

    return { error: null, requiresEmailVerification: true };
  };

  const acceptTeacherInvite = async (payload: TeacherInviteSignupPayload) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured.' };
    }

    const { data, error } = await supabase.auth.signUp({
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
      options: {
        emailRedirectTo: `${window.location.origin}/invite/teacher?token=${encodeURIComponent(payload.token)}`,
        data: {
          full_name: payload.fullName.trim(),
          requested_role: 'teacher',
        },
      },
    });

    if (error) {
      return { error: mapFriendlyAuthError(error.message) };
    }

    if (data.user && data.session) {
      const { error: rpcErr } = await supabase.rpc('accept_teacher_invitation', { p_token: payload.token });
      if (rpcErr) return { error: rpcErr.message };
      await loadUserContext(data.user);
      return { error: null, requiresEmailVerification: false };
    }

    return { error: null, requiresEmailVerification: true };
  };

  const signOut = async () => {
    localStorage.setItem('attendify-manual-signout', '1');
    if (isSupabaseConfigured) {
      if (user) {
        await recordLoginEvent(user.id, user.email ?? '', 'logout');
      }
      await supabase.auth.signOut();
    }
    setSession(null);
    setUser(null);
    setProfile(null);
    setTeacher(null);
    setStudent(null);
    setHodDepartments([]);
    setParentLinks([]);
    setMfaFactorIdRequired(null);
  };

  const sendPasswordReset = async (email: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured.' };
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error: error ? mapFriendlyAuthError(error.message) : null };
  };

  const updatePassword = async (newPassword: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured.' };
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (!error && user) {
      await supabase.from('profiles').update({ must_change_password: false }).eq('id', user.id);
      await recordLoginEvent(user.id, user.email ?? '', 'password_reset');
      await loadUserContext(user);
    }
    return { error: error ? mapFriendlyAuthError(error.message) : null };
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        teacher,
        student,
        hodDepartments,
        parentLinks,
        settings,
        loading,
        sessionExpired,
        mfaFactorIdRequired,
        signIn,
        verifyMfaLogin,
        signUpStudent,
        acceptTeacherInvite,
        signOut,
        sendPasswordReset,
        updatePassword,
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
