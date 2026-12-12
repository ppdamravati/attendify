import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { InstitutionSettings, Profile, Student, Teacher, UserRole } from '../types/database';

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
  settings: InstitutionSettings | null;
  loading: boolean;
  sessionExpired: boolean;
  signIn: (email: string, password: string, rememberMe?: boolean) => Promise<{ error: string | null; role?: UserRole }>;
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
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);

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
      } else if (typedProfile?.role === 'student') {
        const { data: studentData } = await supabase
          .from('students')
          .select('*, course:courses(*), academic_year:academic_years(*), semester:semesters(*), division:divisions(*)')
          .eq('profile_id', currentUser.id)
          .maybeSingle();
        setStudent((studentData as Student | null) ?? null);
        setTeacher(null);
      } else {
        setTeacher(null);
        setStudent(null);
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

  const signIn = async (
    email: string,
    password: string,
    rememberMe = true
  ): Promise<{ error: string | null; role?: UserRole }> => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.' };
    }

    setSessionExpired(false);
    localStorage.setItem('attendify-remember-me', rememberMe ? '1' : '0');

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });

    if (error) {
      return { error: mapFriendlyAuthError(error.message) };
    }

    if (data.user) {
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

      await loadUserContext(data.user);
      return { error: null, role: profileData.role as UserRole };
    }

    return { error: null };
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
      await supabase.auth.signOut();
    }
    setSession(null);
    setUser(null);
    setProfile(null);
    setTeacher(null);
    setStudent(null);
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
        settings,
        loading,
        sessionExpired,
        signIn,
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
