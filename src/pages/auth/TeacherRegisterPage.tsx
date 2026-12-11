import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, UserCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { Department } from '../../types/database';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { ConnectivityBanner } from '../../components/ui/ConnectivityBanner';

export function TeacherRegisterPage() {
  const { signUpTeacher } = useAuth();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [fullName, setFullName] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [email, setEmail] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState<{ emailVerify: boolean } | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase
      .from('departments')
      .select('*')
      .order('name')
      .then(({ data }) => {
        if (data) setDepartments(data as Department[]);
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!fullName.trim() || !facultyId.trim() || !email.trim() || !departmentId) {
      setErrorMsg('Please complete all required fields.');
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
    const { error, requiresEmailVerification } = await signUpTeacher({
      fullName,
      facultyId,
      email,
      departmentId,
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
        <div className="w-full max-w-lg space-y-6">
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
                <h1 className="text-xl font-bold">Teacher Registration Submitted</h1>
                <p className="text-sm text-[#64748B] dark:text-slate-400">
                  {completed.emailVerify
                    ? 'Please check your institutional email to verify your address. Your account also requires administrator approval before you can take attendance.'
                    : 'Your account has been created and is pending administrator approval. You will gain dashboard access once approved.'}
                </p>
                <Link to="/login/teacher" className="btn-primary inline-flex">
                  Go to Teacher Login
                </Link>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 mb-6">
                  <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold">Teacher Registration</h1>
                    <p className="text-xs text-[#64748B] dark:text-slate-400">
                      Requires administrator approval before classroom access is enabled.
                    </p>
                  </div>
                </div>

                {errorMsg && (
                  <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                    {errorMsg}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="t-name" className="block text-xs font-semibold mb-1.5">
                        Full Name
                      </label>
                      <input
                        id="t-name"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Prof. Ananya Rao"
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label htmlFor="t-faculty-id" className="block text-xs font-semibold mb-1.5">
                        Faculty ID
                      </label>
                      <input
                        id="t-faculty-id"
                        type="text"
                        required
                        value={facultyId}
                        onChange={(e) => setFacultyId(e.target.value)}
                        placeholder="FAC-CSE-104"
                        className="input-field"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="t-email" className="block text-xs font-semibold mb-1.5">
                      Institutional Email
                    </label>
                    <input
                      id="t-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="faculty@institution.edu"
                      className="input-field"
                    />
                  </div>

                  <div>
                    <label htmlFor="t-dept" className="block text-xs font-semibold mb-1.5">
                      Department
                    </label>
                    <select
                      id="t-dept"
                      required
                      value={departmentId}
                      onChange={(e) => setDepartmentId(e.target.value)}
                      className="input-field"
                    >
                      <option value="">Select Department</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="t-pass" className="block text-xs font-semibold mb-1.5">
                        Password
                      </label>
                      <input
                        id="t-pass"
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
                      <label htmlFor="t-confirm" className="block text-xs font-semibold mb-1.5">
                        Confirm Password
                      </label>
                      <input
                        id="t-confirm"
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
                    {submitting ? 'Creating Faculty Account...' : 'Create Teacher Account'}
                  </button>
                </form>

                <p className="mt-5 text-center text-xs text-[#64748B] dark:text-slate-400">
                  Already registered?{' '}
                  <Link to="/login/teacher" className="font-semibold text-[#4F46E5] hover:underline">
                    Teacher Sign In
                  </Link>{' '}
                  &middot;{' '}
                  <Link to="/register/student" className="font-semibold text-[#4F46E5] hover:underline">
                    Student Signup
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
