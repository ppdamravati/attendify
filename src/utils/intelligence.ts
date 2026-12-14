import type {
  AttendanceRecord,
  FinePolicy,
  InstitutionSettings,
  StudentSubjectStat,
  TimetableEntry,
} from '../types/database';
import { calculateAttendancePercentage, calculateSmartRecovery } from './attendance';

export type RiskLevel = 'safe' | 'attention' | 'high_risk' | 'critical' | 'no_data';

export interface RiskAssessment {
  level: RiskLevel;
  label: string;
  colorClass: string;
  suggestion: string;
}

export function assessAttendanceRisk(
  percentage: number,
  requiredPct = 75,
  totalConducted = 1,
  remainingLectures: number | null = null,
  attended = 0
): RiskAssessment {
  if (totalConducted <= 0) {
    return {
      level: 'no_data',
      label: 'No Lectures Yet',
      colorClass: 'bg-slate-100 text-[#64748B] border-slate-200',
      suggestion: 'Risk assessment will update as soon as lectures are conducted.',
    };
  }

  const calc = calculateSmartRecovery({
    attended,
    totalConducted,
    targetPercentage: requiredPct,
    remainingLectures,
  });

  if (percentage >= requiredPct + 5) {
    return {
      level: 'safe',
      label: 'Safe (Green)',
      colorClass: 'bg-emerald-50 text-[#059669] border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300',
      suggestion: `You can safely miss up to ${calc.maxConsecutiveCanMiss ?? 'unlimited'} lecture(s) while maintaining ${requiredPct}%.`,
    };
  }
  if (percentage >= requiredPct) {
    return {
      level: 'attention',
      label: 'Attention (Yellow)',
      colorClass: 'bg-yellow-50 text-yellow-800 border-yellow-300 dark:bg-yellow-950/40 dark:text-yellow-300',
      suggestion: `Close to the ${requiredPct}% threshold. Avoid missing upcoming lectures to keep your buffer.`,
    };
  }
  if (percentage >= requiredPct - 10) {
    return {
      level: 'high_risk',
      label: 'High Risk (Orange)',
      colorClass: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300',
      suggestion: `Attend the next ${calc.minConsecutiveNeeded ?? 'all remaining'} consecutive lecture(s) to recover to ${requiredPct}%.`,
    };
  }
  return {
    level: 'critical',
    label: 'Critical Shortage (Red)',
    colorClass: 'bg-red-50 text-[#DC2626] border-red-200 dark:bg-red-950/50 dark:text-red-300',
    suggestion:
      calc.remainingAnalysis && !calc.remainingAnalysis.isTargetAchievable
        ? `Even attending all ${calc.remainingAnalysis.remainingLectures} remaining lectures reaches ${calc.remainingAnalysis.maxAchievablePercentage}%. Apply for eligible medical/event leave if applicable.`
        : `Critical shortage: attend ${calc.minConsecutiveNeeded ?? 'all'} consecutive lectures and monitor eligibility closely.`,
  };
}

export interface FineCalculationOutput {
  policyApproved: boolean;
  policyName: string;
  requiredPercentage: number;
  effectiveThreshold: number;
  actualPercentage: number;
  attendanceShortagePct: number;
  lectureShortage: number;
  estimatedFine: number;
  breakdown: string;
}

export function calculateFineFromPolicy(params: {
  attended: number;
  totalConducted: number;
  requiredPercentage: number;
  policy: FinePolicy | null;
}): FineCalculationOutput {
  const { attended, totalConducted, requiredPercentage, policy } = params;
  const actualPercentage = calculateAttendancePercentage(attended, totalConducted);

  if (!policy || !policy.is_active) {
    return {
      policyApproved: false,
      policyName: policy?.name ?? 'No Active Institutional Policy',
      requiredPercentage,
      effectiveThreshold: requiredPercentage,
      actualPercentage,
      attendanceShortagePct: Math.max(0, Math.round((requiredPercentage - actualPercentage) * 100) / 100),
      lectureShortage: Math.max(0, Math.ceil((requiredPercentage / 100) * totalConducted - attended - 1e-9)),
      estimatedFine: 0,
      breakdown: 'No approved institutional fine policy is currently active.',
    };
  }

  const effectiveThreshold = Math.max(0, requiredPercentage - Number(policy.grace_percentage || 0));
  const shortagePct = Math.max(0, Math.round((effectiveThreshold - actualPercentage) * 100) / 100);
  const lectureShortage =
    totalConducted > 0
      ? Math.max(0, Math.ceil((effectiveThreshold / 100) * totalConducted - attended - 1e-9))
      : 0;

  if (totalConducted <= 0 || actualPercentage >= effectiveThreshold) {
    return {
      policyApproved: true,
      policyName: policy.name,
      requiredPercentage,
      effectiveThreshold,
      actualPercentage,
      attendanceShortagePct: 0,
      lectureShortage: 0,
      estimatedFine: 0,
      breakdown: `Attendance (${actualPercentage}%) meets effective threshold (${effectiveThreshold}%).`,
    };
  }

  let rawFine = 0;
  let breakdown = '';

  if (policy.calculation_method === 'fixed_per_missed') {
    rawFine = lectureShortage * Number(policy.amount_per_unit);
    breakdown = `${lectureShortage} shortage lecture(s) × ₹${policy.amount_per_unit}`;
  } else if (policy.calculation_method === 'per_percentage_below') {
    const pctPoints = Math.ceil(shortagePct);
    rawFine = pctPoints * Number(policy.amount_per_unit);
    breakdown = `${pctPoints} percentage point(s) below ${effectiveThreshold}% × ₹${policy.amount_per_unit}`;
  } else if (policy.calculation_method === 'subject_fixed') {
    rawFine = Number(policy.amount_per_unit);
    breakdown = `Flat subject shortage fine (₹${policy.amount_per_unit})`;
  } else {
    // slab method
    const slabs = [...(policy.slabs ?? [])].sort((a, b) => b.min_pct - a.min_pct);
    const matched = slabs.find((s) => actualPercentage >= s.min_pct && actualPercentage < s.max_pct);
    rawFine = matched ? Number(matched.amount) : 0;
    breakdown = matched
      ? `Slab [${matched.min_pct}% – <${matched.max_pct}%]: ₹${matched.amount}`
      : `No slab matched for ${actualPercentage}%`;
  }

  const cappedFine =
    policy.max_fine_limit !== null && policy.max_fine_limit !== undefined
      ? Math.min(rawFine, Number(policy.max_fine_limit))
      : rawFine;

  if (cappedFine < rawFine) {
    breakdown += ` (capped at max limit ₹${policy.max_fine_limit})`;
  }

  return {
    policyApproved: true,
    policyName: policy.name,
    requiredPercentage,
    effectiveThreshold,
    actualPercentage,
    attendanceShortagePct: shortagePct,
    lectureShortage,
    estimatedFine: Math.round(cappedFine * 100) / 100,
    breakdown,
  };
}

export interface EligibilityReport {
  isProvisionallyEligible: boolean;
  overallPct: number;
  theoryPct: number | null;
  practicalPct: number | null;
  reasons: string[];
  subjectIssues: Array<{
    subjectId: string;
    subjectCode: string;
    subjectName: string;
    actualPct: number;
    requiredPct: number;
    lecturesNeeded: number | null;
  }>;
}

export function evaluateExamEligibility(params: {
  subjectStats: StudentSubjectStat[];
  records: AttendanceRecord[];
  settings: InstitutionSettings | null;
}): EligibilityReport {
  const { subjectStats, records, settings } = params;
  const grace = Number(settings?.grace_attendance_percentage ?? 0);
  const reqOverall = Math.max(0, Number(settings?.min_attendance_percentage ?? 75) - grace);
  const reqSubject = Math.max(0, Number(settings?.min_subject_attendance_percentage ?? reqOverall) - grace);
  const reqTheory = Math.max(0, Number(settings?.min_theory_percentage ?? reqOverall) - grace);
  const reqPractical = Math.max(0, Number(settings?.min_practical_percentage ?? reqOverall) - grace);

  const totalConducted = subjectStats.reduce((s, r) => s + Number(r.total_conducted), 0);
  const totalEffective = subjectStats.reduce((s, r) => s + Number(r.effective_attended), 0);
  const overallPct = calculateAttendancePercentage(totalEffective, totalConducted);

  const theoryRecords = records.filter((r) => r.session?.lecture_type === 'Theory' || r.session?.lecture_type === 'Tutorial');
  const practicalRecords = records.filter((r) => r.session?.lecture_type === 'Practical');

  const calcRecPct = (list: AttendanceRecord[]) => {
    if (list.length === 0) return null;
    const att = list.filter((r) => r.status === 'present' || r.status === 'late' || r.status === 'approved_leave').length;
    return calculateAttendancePercentage(att, list.length);
  };

  const theoryPct = calcRecPct(theoryRecords);
  const practicalPct = calcRecPct(practicalRecords);
  const reasons: string[] = [];

  if (totalConducted > 0 && overallPct < reqOverall) {
    reasons.push(`Overall attendance (${overallPct}%) is below effective requirement (${reqOverall}%).`);
  }
  if (theoryPct !== null && theoryPct < reqTheory) {
    reasons.push(`Theory/Tutorial attendance (${theoryPct}%) is below ${reqTheory}%.`);
  }
  if (practicalPct !== null && practicalPct < reqPractical) {
    reasons.push(`Practical attendance (${practicalPct}%) is below ${reqPractical}%.`);
  }

  const subjectIssues = subjectStats
    .filter((s) => Number(s.total_conducted) > 0 && Number(s.percentage) < reqSubject)
    .map((s) => {
      const calc = calculateSmartRecovery({
        attended: Number(s.effective_attended),
        totalConducted: Number(s.total_conducted),
        targetPercentage: reqSubject,
      });
      reasons.push(`${s.subject_code} (${s.percentage}%) is below subject minimum (${reqSubject}%).`);
      return {
        subjectId: s.subject_id,
        subjectCode: s.subject_code,
        subjectName: s.subject_name,
        actualPct: Number(s.percentage),
        requiredPct: reqSubject,
        lecturesNeeded: calc.minConsecutiveNeeded,
      };
    });

  return {
    isProvisionallyEligible: reasons.length === 0,
    overallPct,
    theoryPct,
    practicalPct,
    reasons,
    subjectIssues,
  };
}

export function detectConsecutiveAbsences(
  records: AttendanceRecord[],
  minStreak = 3
): Array<{ studentId: string; studentName: string; rollNumber: string; streak: number; lastDate: string }> {
  const byStudent = new Map<string, AttendanceRecord[]>();
  records.forEach((r) => {
    if (!r.student_id) return;
    const arr = byStudent.get(r.student_id) ?? [];
    arr.push(r);
    byStudent.set(r.student_id, arr);
  });

  const alerts: Array<{ studentId: string; studentName: string; rollNumber: string; streak: number; lastDate: string }> = [];

  byStudent.forEach((list, studentId) => {
    const sorted = [...list].sort((a, b) =>
      (a.session?.session_date ?? a.marked_at).localeCompare(b.session?.session_date ?? b.marked_at)
    );
    let current = 0;
    let maxStreak = 0;
    let lastAbsDate = '';
    sorted.forEach((rec) => {
      if (rec.status === 'absent') {
        current += 1;
        lastAbsDate = rec.session?.session_date ?? '';
        if (current > maxStreak) maxStreak = current;
      } else {
        current = 0;
      }
    });
    if (maxStreak >= minStreak) {
      const st = sorted[0]?.student;
      alerts.push({
        studentId,
        studentName: st?.full_name ?? 'Student',
        rollNumber: st?.roll_number ?? '--',
        streak: maxStreak,
        lastDate: lastAbsDate,
      });
    }
  });

  return alerts.sort((a, b) => b.streak - a.streak);
}

export function detectTimetableConflicts(
  candidate: {
    id?: string;
    division_id: string;
    batch_id?: string | null;
    teacher_id: string;
    time_slot_id: string;
    day_of_week: number;
    room_number: string;
    status: string;
  },
  existing: TimetableEntry[]
): string[] {
  if (candidate.status === 'cancelled') return [];
  const conflicts: string[] = [];
  const sameSlot = existing.filter(
    (e) =>
      e.id !== candidate.id &&
      e.status !== 'cancelled' &&
      e.day_of_week === candidate.day_of_week &&
      e.time_slot_id === candidate.time_slot_id
  );

  for (const e of sameSlot) {
    if (e.teacher_id === candidate.teacher_id) {
      conflicts.push(`Faculty conflict: teacher is already assigned in ${e.division?.name ?? 'another class'} (Room ${e.room_number}).`);
    }
    if (e.room_number.trim().toLowerCase() === candidate.room_number.trim().toLowerCase()) {
      conflicts.push(`Classroom conflict: Room ${e.room_number} is already booked by ${e.subject?.code ?? 'another lecture'}.`);
    }
    if (
      e.division_id === candidate.division_id &&
      (!candidate.batch_id || !e.batch_id || candidate.batch_id === e.batch_id)
    ) {
      conflicts.push(`Class conflict: ${e.division?.name ?? 'this division'} already has ${e.subject?.code ?? 'a lecture'} in this slot.`);
    }
  }

  return [...new Set(conflicts)];
}
