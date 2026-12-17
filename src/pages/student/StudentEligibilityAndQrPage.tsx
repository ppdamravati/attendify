import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Award, CheckCircle2, Info, QrCode, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { CardSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { PresenceGuardLiveCard } from '../../components/student/PresenceGuardLiveCard';
import { extractPresenceTokenClient } from '../../utils/presence';
import { evaluateExamEligibility } from '../../utils/intelligence';
import type { AttendanceRecord, StudentSubjectStat } from '../../types/database';

export function StudentEligibilityPage() {
  const { student, settings } = useAuth();
  const [subjectStats, setSubjectStats] = useState<StudentSubjectStat[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!student) return;
    Promise.all([
      supabase.rpc('get_student_subject_stats', { p_student_id: student.id }),
      supabase
        .from('attendance_records')
        .select('*, session:attendance_sessions(lecture_type)')
        .eq('student_id', student.id),
    ]).then(([stRes, recRes]) => {
      if (stRes.data) setSubjectStats(stRes.data as StudentSubjectStat[]);
      if (recRes.data) setRecords(recRes.data as AttendanceRecord[]);
      setLoading(false);
    });
  }, [student]);

  const report = useMemo(
    () => evaluateExamEligibility({ subjectStats, records, settings }),
    [subjectStats, records, settings]
  );

  if (loading) return <CardSkeleton count={4} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Award className="w-6 h-6 text-[#4F46E5]" />
            Examination Eligibility Checker
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Provisional assessment against overall, subject-wise, theory, and practical thresholds.
          </p>
        </div>
        <Link to="/student/recovery" className="btn-secondary">Recovery Planner</Link>
      </div>

      {/* Provisional Status Banner */}
      <div
        className={`card-surface p-6 border-l-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          report.isProvisionallyEligible ? 'border-l-[#059669]' : 'border-l-[#DC2626]'
        }`}
      >
        <div className="flex items-start gap-3">
          {report.isProvisionallyEligible ? (
            <CheckCircle2 className="w-7 h-7 text-[#059669] shrink-0" />
          ) : (
            <XCircle className="w-7 h-7 text-[#DC2626] shrink-0" />
          )}
          <div>
            <h2 className="text-lg font-bold">
              {report.isProvisionallyEligible
                ? 'Provisionally Eligible for Examinations'
                : 'Provisional Ineligibility Detected'}
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
              Final examination eligibility decisions always remain with authorized institutional authorities.
            </p>
          </div>
        </div>
      </div>

      {/* Breakdown Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-metrics">
        <div className="card-surface p-5">
          <p className="text-xs text-[#64748B]">Overall Attendance</p>
          <p className="mt-1 text-2xl font-bold">{report.overallPct}%</p>
          <p className="text-xs text-[#64748B]">Required: {settings?.min_attendance_percentage ?? 75}%</p>
        </div>
        <div className="card-surface p-5">
          <p className="text-xs text-[#64748B]">Theory / Tutorial Attendance</p>
          <p className="mt-1 text-2xl font-bold">{report.theoryPct !== null ? `${report.theoryPct}%` : 'N/A'}</p>
          <p className="text-xs text-[#64748B]">Required: {settings?.min_theory_percentage ?? 75}%</p>
        </div>
        <div className="card-surface p-5">
          <p className="text-xs text-[#64748B]">Practical Attendance</p>
          <p className="mt-1 text-2xl font-bold">{report.practicalPct !== null ? `${report.practicalPct}%` : 'N/A'}</p>
          <p className="text-xs text-[#64748B]">Required: {settings?.min_practical_percentage ?? 75}%</p>
        </div>
      </div>

      {report.reasons.length > 0 && (
        <div className="card-surface p-5 space-y-3">
          <h3 className="text-base font-semibold text-[#DC2626]">Action Required to Restore Eligibility</h3>
          <ul className="space-y-1.5 text-sm text-[#64748B] list-disc pl-5">
            {report.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
          {report.subjectIssues.length > 0 && (
            <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#3F3F46] space-y-2">
              {report.subjectIssues.map((s) => (
                <div key={s.subjectId} className="p-3 rounded-lg elevated-surface flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">{s.subjectCode} — {s.subjectName} ({s.actualPct}%)</span>
                  <span className="font-bold text-[#DC2626]">
                    Needs {s.lecturesNeeded ?? 'N/A'} consecutive lectures to reach {s.requiredPct}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="text-xs text-[#64748B] flex items-center gap-2">
        <Info className="w-4 h-4 shrink-0" />
        <span>Grace attendance configured by institution: {settings?.grace_attendance_percentage ?? 0}%.</span>
      </div>
    </div>
  );
}

function extractQrToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('token=')) {
    try {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://attendify.local/?${trimmed.split('?').pop()}`);
      const tok = parsed.searchParams.get('token');
      if (tok) return tok.trim();
    } catch {
      const match = trimmed.match(/[?&]?token=([^&#\s]+)/i);
      if (match?.[1]) return decodeURIComponent(match[1]).trim();
    }
  }
  return trimmed;
}

export function StudentQrCheckinPage() {
  const { student, settings } = useAuth();
  const { showToast } = useToast();
  const [params] = useSearchParams();
  const [code, setCode] = useState(() => extractQrToken(params.get('token') ?? ''));
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [checkedInInfo, setCheckedInInfo] = useState<{
    session_date: string;
    subject_code?: string | null;
    subject_name?: string | null;
  } | null>(null);
  const [recentCheckins, setRecentCheckins] = useState<
    Array<{
      id: string;
      checked_in_at: string;
      qr_token?: { session_date?: string; lecture_type?: string; subject?: { code?: string; name?: string } | null } | null;
    }>
  >([]);

  useEffect(() => {
    const tokenFromUrl = extractQrToken(params.get('token') ?? '');
    if (tokenFromUrl) {
      setCode(tokenFromUrl);
    }
  }, [params]);

  useEffect(() => {
    if (!student) return;
    void supabase
      .from('qr_checkins')
      .select('id, checked_in_at, qr_token:qr_attendance_tokens(session_date, lecture_type, subject:subjects(code, name))')
      .eq('student_id', student.id)
      .order('checked_in_at', { ascending: false })
      .limit(5)
      .then(({ data }) => {
        if (data) {
          setRecentCheckins(
            data as Array<{
              id: string;
              checked_in_at: string;
              qr_token?: { session_date?: string; lecture_type?: string; subject?: { code?: string; name?: string } | null } | null;
            }>
          );
        }
      });
  }, [student, checkedInInfo]);

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleaned = extractQrToken(code);
    if (!cleaned) {
      setErrorMsg('Please enter the 6-digit PIN or paste the QR check-in link.');
      return;
    }
    setSubmitting(true);
    const { data, error } = await supabase.rpc('student_qr_checkin', { p_token_or_pin: cleaned });
    setSubmitting(false);

    if (error) {
      const msg = error.message || 'Unable to verify QR check-in. Ask your teacher to check if the session is still active.';
      setErrorMsg(msg);
      showToast('Check-in failed', { message: msg, variant: 'error' });
      return;
    }

    setCheckedInInfo(
      data as { session_date: string; subject_code?: string | null; subject_name?: string | null }
    );
    showToast('QR Check-in recorded!', { variant: 'success' });
  };

  if (settings?.enable_qr_attendance === false) {
    return (
      <EmptyState
        title="QR Attendance Disabled"
        description="Your institution uses manual classroom attendance recording."
      />
    );
  }

  return (
    <div className="space-y-6 max-w-lg pb-20 lg:pb-6">
      <div>
        <h1 className="font-display text-2xl font-bold flex items-center gap-2">
          <QrCode className="w-6 h-6 text-[#4F46E5]" />
          QR Lecture Check-In
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
          Verify your registered device, campus presence, and live 5-second rotating classroom QR or 6-digit PIN.
        </p>
      </div>

      <PresenceGuardLiveCard
        showWhenIdle
        initialQrFromUrl={params.get('pg') ? extractPresenceTokenClient(params.get('pg')!) : undefined}
        onVerifiedSuccess={(info) => setCheckedInInfo(info)}
      />

      <div className="card-surface p-6 space-y-4">
        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-[#DC2626] dark:text-red-300"
          >
            {errorMsg}
          </div>
        )}

        {checkedInInfo ? (
          <div className="text-center space-y-3 py-4">
            <CheckCircle2 className="w-12 h-12 text-[#059669] mx-auto" />
            <h2 className="text-lg font-bold">Check-In Verified</h2>
            {checkedInInfo.subject_code && (
              <p className="text-sm font-medium text-[#0F172A] dark:text-[#FAFAFA]">
                {checkedInInfo.subject_code} &mdash; {checkedInInfo.subject_name}
              </p>
            )}
            <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
              Recorded for {checkedInInfo.session_date}. Your teacher will finalize the session roster shortly.
            </p>
            <button
              type="button"
              onClick={() => {
                setCheckedInInfo(null);
                setCode('');
                setErrorMsg(null);
              }}
              className="btn-secondary text-xs"
            >
              Check In to Another Lecture
            </button>
          </div>
        ) : (
          <form onSubmit={handleCheckIn} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Lecture QR Token or 6-Digit PIN</label>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter 6-digit PIN (e.g. 482910) or paste QR URL"
                className="input-field font-mono text-center text-base"
              />
            </div>
            <button type="submit" disabled={submitting} className="btn-primary w-full">
              {submitting ? 'Validating on server...' : 'Verify & Check In'}
            </button>
          </form>
        )}
      </div>

      {recentCheckins.length > 0 && (
        <div className="card-surface p-5 space-y-3">
          <h2 className="text-sm font-semibold">Recent QR Check-Ins</h2>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {recentCheckins.map((item) => (
              <div key={item.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-sm">
                    {item.qr_token?.subject?.code ?? 'Lecture'} &mdash; {item.qr_token?.subject?.name ?? 'Verified Session'}
                  </p>
                  <p className="text-[#64748B] dark:text-[#A1A1AA]">
                    {item.qr_token?.session_date ?? ''} &middot; {item.qr_token?.lecture_type ?? 'Session'}
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] font-semibold">
                  Checked In
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
