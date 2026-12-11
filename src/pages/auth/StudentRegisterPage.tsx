import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, GraduationCap } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { AcademicYear, Course, Division, Semester } from '../../types/database';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { ConnectivityBanner } from '../../components/ui/ConnectivityBanner';

export function StudentRegisterPage() {
  const { signUpStudent } = useAuth();
  const [courses, setCourses] = useState<Course[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);

  const [fullName, setFullName] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [prnNumber, setPrnNumber] = useState('');
  const [email, setEmail] = useState('');
  const [courseId, setCourseId] = useState('');
  const [academicYearId, setAcademicYearId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [divisionId, setDivisionId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState<{ emailVerify: boolean } | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    Promise.all([
      supabase.from('courses').select('*').order('name'),
      supabase.from('academic_years').select('*').order('label', { ascending: false }),
      supabase.from('semesters').select('*').order('semester_number'),
      supabase.from('divisions').select('*').order('name'),
    ]).then(([cRes, ayRes, sRes, dRes]) => {
      if (cRes.data) setCourses(cRes.data as Course[]);
      if (ayRes.data) setAcademicYears(ayRes.data as AcademicYear[]);
      if (sRes.data) setSemesters(sRes.data as Semester[]);
      if (dRes.data) setDivisions(dRes.data as Division[]);
    });
  }, []);

  const filteredSemesters = semesters.filter(
    (s) => (!courseId || s.course_id === courseId) && (!academicYearId || s.academic_year_id === academicYearId)
  );
  const filteredDivisions = divisions.filter((d) => !semesterId || d.semester_id === semesterId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!fullName.trim() || !rollNumber.trim() || !prnNumber.trim() || !email.trim() || !courseId || !academicYearId || !semesterId || !divisionId) {
      setErrorMsg('Please fill out all academic and personal fields.');
      return;
    }
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const { error, requiresEmailVerification } = await signUpStudent({
      fullName,
      rollNumber,
      prnNumber,
      email,
      courseId,
      academicYearId,
      semesterId,
      divisionId,
      password,
    });
    setSubmitting(false);

    if (error) {
      setErrorMsg(error);
      return;
    }

    setCompleted({ emailVerify: Boolean(requiresEmailVerification) });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-slate-950">
      <ConnectivityBanner />
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-xl space-y-6">
          <div className="flex items-center justify-between">
            <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-[#64748B] hover:text-[#0F172A] dark:hover:text-white">
              <ArrowLeft className="w-4 h-4" />
              Back to Home
            </Link>
            <BrandLogo />
          </div>

          <div className="card-surface p-7 sm:p-8 shadow-card">
            {completed ? (
              <div className="text-center space-y-4 py-4">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 text-[#10B981] flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h1 className="text-xl font-bold">Student Account Registered</h1>
                <p className="text-sm text-[#64748B] dark:text-slate-400">
                  {completed.emailVerify
                    ? 'Check your institutional email to confirm your address. Your PRN and roll number will link to your verified enrollment record.'
                    : 'Your account is linked to your academic enrollment record. If verification is pending, your administrator will confirm it shortly.'}
                </p>
                <Link to="/login/student" className="btn-primary inline-flex">
                  Go to Student Login
                </Link>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 mb-6">
                  <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center">
                    <GraduationCap className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold">Student Registration</h1>
                    <p className="text-xs text-[#64748B] dark:text-slate-400">
                      Linked directly to your verified institutional enrollment record.
                    </p>
                  </div>
                </div>

                {errorMsg && (
                  <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                    {errorMsg}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="s-name" className="block text-xs font-semibold mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="s-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="input-field"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="s-roll" className="block text-xs font-semibold mb-1.5">
                        Roll Number
                      </label>
                      <input
                        id="s-roll"
                        type="text"
                        required
                        value={rollNumber}
                        onChange={(e) => setRollNumber(e.target.value)}
                        placeholder="CSE5A01"
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label htmlFor="s-prn" className="block text-xs font-semibold mb-1.5">
                        PRN Number
                      </label>
                      <input
                        id="s-prn"
                        type="text"
                        required
                        value={prnNumber}
                        onChange={(e) => setPrnNumber(e.target.value)}
                        placeholder="PRN2024001"
                        className="input-field"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="s-email" className="block text-xs font-semibold mb-1.5">
                      Institutional Email
                    </label>
                    <input
                      id="s-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="student@institution.edu"
                      className="input-field"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="s-course" className="block text-xs font-semibold mb-1.5">
                        Course
                      </label>
                      <select
                        id="s-course"
                        required
                        value={courseId}
                        onChange={(e) => {
                          setCourseId(e.target.value);
                          setSemesterId('');
                          setDivisionId('');
                        }}
                        className="input-field"
                      >
                        <option value="">Select Course</option>
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="s-year" className="block text-xs font-semibold mb-1.5">
                        Academic Year
                      </label>
                      <select
                        id="s-year"
                        required
                        value={academicYearId}
                        onChange={(e) => {
                          setAcademicYearId(e.target.value);
                          setSemesterId('');
                          setDivisionId('');
                        }}
                        className="input-field"
                      >
                        <option value="">Select Academic Year</option>
                        {academicYears.map((ay) => (
                          <option key={ay.id} value={ay.id}>
                            {ay.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="s-sem" className="block text-xs font-semibold mb-1.5">
                        Semester
                      </label>
                      <select
                        id="s-sem"
                        required
                        value={semesterId}
                        onChange={(e) => {
                          setSemesterId(e.target.value);
                          setDivisionId('');
                        }}
                        disabled={!courseId || !academicYearId}
                        className="input-field"
                      >
                        <option value="">Select Semester</option>
                        {filteredSemesters.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="s-div" className="block text-xs font-semibold mb-1.5">
                        Division
                      </label>
                      <select
                        id="s-div"
                        required
                        value={divisionId}
                        onChange={(e) => setDivisionId(e.target.value)}
                        disabled={!semesterId}
                        className="input-field"
                      >
                        <option value="">Select Division</option>
                        {filteredDivisions.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="s-pass" className="block text-xs font-semibold mb-1.5">
                        Password
                      </label>
                      <input
                        id="s-pass"
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 8 characters"
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label htmlFor="s-confirm" className="block text-xs font-semibold mb-1.5">
                        Confirm Password
                      </label>
                      <input
                        id="s-confirm"
                        type="password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="input-field"
                      />
                    </div>
                  </div>

                  <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
                    {submitting ? 'Creating Student Account...' : 'Create Student Account'}
                  </button>
                </form>

                <p className="mt-5 text-center text-xs text-[#64748B] dark:text-slate-400">
                  Already registered?{' '}
                  <Link to="/login/student" className="font-semibold text-[#4F46E5] hover:underline">
                    Student Sign In
                  </Link>{' '}
                  &middot;{' '}
                  <Link to="/register/teacher" className="font-semibold text-[#4F46E5] hover:underline">
                    Teacher Signup
                  </Link>
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
