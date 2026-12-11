import type { LatePolicy } from '../types/database';

export interface SmartCalculatorInput {
  attended: number;
  totalConducted: number;
  targetPercentage: number;
  futureAttended?: number;
  futureMissed?: number;
  remainingLectures?: number | null;
  lateCount?: number;
  latePolicy?: LatePolicy;
  approvedLeaveCount?: number;
  includeApprovedLeave?: boolean;
}

export interface SmartCalculatorResult {
  isValid: boolean;
  validationError: string | null;
  currentPercentage: number;
  effectiveAttended: number;
  totalConducted: number;
  targetPercentage: number;
  minConsecutiveNeeded: number | null; // null represents impossible (e.g. 100% target when missed > 0)
  maxConsecutiveCanMiss: number | null; // null represents unlimited (0% target)
  projectedPercentage: number;
  projectedAttended: number;
  projectedTotal: number;
  status: 'safe' | 'warning' | 'shortage' | 'no-data';
  remainingAnalysis: {
    remainingLectures: number;
    minLecturesMustAttend: number;
    maxLecturesCanMiss: number;
    maxAchievablePercentage: number;
    isTargetAchievable: boolean;
  } | null;
  assumptions: string[];
}

export function getTodayInKolkata(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

export function getCurrentDayOfWeekInKolkata(): number {
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  }).format(new Date());
  const map: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return map[weekday] ?? 1;
}

export function getCurrentTimeHHMMInKolkata(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
  return parts;
}

export function formatTime12h(time24: string | null | undefined): string {
  if (!time24) return '--';
  const [hStr, mStr] = time24.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return time24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatDateDisplay(dateStr: string): string {
  if (!dateStr) return '--';
  const date = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00+05:30`);
  if (Number.isNaN(date.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function calculateEffectiveAttended(
  presentCount: number,
  lateCount: number,
  policy: LatePolicy
): number {
  const safePresent = Math.max(0, presentCount);
  const safeLate = Math.max(0, lateCount);
  if (policy === 'count_as_present') {
    return safePresent + safeLate;
  }
  if (policy === 'count_as_half') {
    return safePresent + safeLate * 0.5;
  }
  return safePresent;
}

export function calculateAttendancePercentage(attended: number, totalConducted: number): number {
  if (totalConducted <= 0 || attended <= 0) return 0;
  const pct = (attended / totalConducted) * 100;
  return Math.min(100, Math.round(pct * 100) / 100);
}

export function getAttendanceStatus(
  percentage: number,
  minThreshold = 75,
  warningThreshold = 80,
  totalConducted = 1
): 'safe' | 'warning' | 'shortage' | 'no-data' {
  if (totalConducted <= 0) return 'no-data';
  if (percentage < minThreshold) return 'shortage';
  if (percentage < warningThreshold) return 'warning';
  return 'safe';
}

export function calculateSmartRecovery(input: SmartCalculatorInput): SmartCalculatorResult {
  const {
    attended,
    totalConducted,
    targetPercentage,
    futureAttended = 0,
    futureMissed = 0,
    remainingLectures = null,
    lateCount = 0,
    latePolicy = 'count_as_present',
    approvedLeaveCount = 0,
    includeApprovedLeave = false,
  } = input;

  const assumptions: string[] = [];

  if (
    Number.isNaN(attended) ||
    Number.isNaN(totalConducted) ||
    Number.isNaN(targetPercentage) ||
    Number.isNaN(futureAttended) ||
    Number.isNaN(futureMissed)
  ) {
    return buildInvalidResult(targetPercentage, 'All numeric inputs must be valid numbers.');
  }

  if (attended < 0 || totalConducted < 0 || futureAttended < 0 || futureMissed < 0 || lateCount < 0 || approvedLeaveCount < 0) {
    return buildInvalidResult(targetPercentage, 'Counts cannot be negative.');
  }

  if (targetPercentage < 0 || targetPercentage > 100) {
    return buildInvalidResult(targetPercentage, 'Target attendance percentage must be between 0% and 100%.');
  }

  if (attended + lateCount > totalConducted && latePolicy !== 'count_as_present') {
    // Allow if caller already passed present-only vs combined, validate total below
  }

  let effectiveAttended = attended;
  if (latePolicy === 'count_as_present') {
    assumptions.push('Late marks count as 1.0 full lecture attended.');
  } else if (latePolicy === 'count_as_half') {
    effectiveAttended = Math.max(0, attended - lateCount * 0.5);
    assumptions.push('Late marks count as 0.5 lecture attended per institutional policy.');
  } else {
    effectiveAttended = Math.max(0, attended - lateCount);
    assumptions.push('Late marks count as 0 (absent) per institutional policy.');
  }

  if (includeApprovedLeave && approvedLeaveCount > 0) {
    effectiveAttended += approvedLeaveCount;
    assumptions.push(`Approved leave credit (+${approvedLeaveCount}) added to attended total.`);
  } else {
    assumptions.push('Approved leaves are not added unless explicitly enabled.');
  }

  if (effectiveAttended > totalConducted) {
    return buildInvalidResult(
      targetPercentage,
      'Effective attended lectures cannot exceed total conducted lectures (attendance cannot exceed 100%).'
    );
  }

  if (remainingLectures !== null && remainingLectures < 0) {
    return buildInvalidResult(targetPercentage, 'Remaining scheduled lectures cannot be negative.');
  }

  const R = targetPercentage / 100;
  const A = effectiveAttended;
  const T = totalConducted;

  const currentPercentage = calculateAttendancePercentage(A, T);
  const projectedAttended = A + futureAttended;
  const projectedTotal = T + futureAttended + futureMissed;
  const projectedPercentage = calculateAttendancePercentage(projectedAttended, projectedTotal);

  let minConsecutiveNeeded: number | null = 0;
  let maxConsecutiveCanMiss: number | null = 0;

  if (R === 0) {
    minConsecutiveNeeded = 0;
    maxConsecutiveCanMiss = null; // unlimited at 0% target
    assumptions.push('At 0% target, no lectures are required and unlimited lectures may be missed.');
  } else if (R === 1) {
    if (T === 0) {
      minConsecutiveNeeded = 0;
      maxConsecutiveCanMiss = 0;
    } else if (A < T) {
      minConsecutiveNeeded = null; // mathematically impossible to reach 100% after missing a lecture
      maxConsecutiveCanMiss = 0;
    } else {
      minConsecutiveNeeded = 0;
      maxConsecutiveCanMiss = 0;
    }
    assumptions.push('At 100% target, missing any conducted lecture makes 100% mathematically unachievable.');
  } else {
    if (T === 0) {
      minConsecutiveNeeded = 1;
      maxConsecutiveCanMiss = 0;
      assumptions.push('No lectures have been conducted yet; attending the first lecture establishes 100%.');
    } else {
      const neededRaw = (R * T - A) / (1 - R);
      minConsecutiveNeeded = Math.max(0, Math.ceil(neededRaw - 1e-9));

      const canMissRaw = A / R - T;
      maxConsecutiveCanMiss = Math.max(0, Math.floor(canMissRaw + 1e-9));
    }
  }

  let remainingAnalysis: SmartCalculatorResult['remainingAnalysis'] = null;
  if (remainingLectures !== null && remainingLectures !== undefined) {
    const finalTotal = T + remainingLectures;
    const maxAchievablePercentage = calculateAttendancePercentage(A + remainingLectures, finalTotal);
    let minLecturesMustAttend = 0;
    let isTargetAchievable = true;

    if (R === 0) {
      minLecturesMustAttend = 0;
      isTargetAchievable = true;
    } else if (R === 1) {
      if (A < T) {
        minLecturesMustAttend = remainingLectures + 1;
        isTargetAchievable = false;
      } else {
        minLecturesMustAttend = remainingLectures;
        isTargetAchievable = true;
      }
    } else {
      minLecturesMustAttend = Math.max(0, Math.ceil(R * finalTotal - A - 1e-9));
      isTargetAchievable = minLecturesMustAttend <= remainingLectures;
    }

    const maxLecturesCanMiss = isTargetAchievable
      ? Math.max(0, remainingLectures - minLecturesMustAttend)
      : 0;

    remainingAnalysis = {
      remainingLectures,
      minLecturesMustAttend,
      maxLecturesCanMiss,
      maxAchievablePercentage,
      isTargetAchievable,
    };
    assumptions.push(`Remaining scheduled lectures set to ${remainingLectures} based on configured course/calendar data.`);
  } else {
    assumptions.push('Total remaining scheduled lectures not configured; showing consecutive recovery/buffer predictions.');
  }

  const status = getAttendanceStatus(currentPercentage, targetPercentage, Math.min(100, targetPercentage + 5), T);

  return {
    isValid: true,
    validationError: null,
    currentPercentage,
    effectiveAttended: A,
    totalConducted: T,
    targetPercentage,
    minConsecutiveNeeded,
    maxConsecutiveCanMiss,
    projectedPercentage,
    projectedAttended,
    projectedTotal,
    status,
    remainingAnalysis,
    assumptions,
  };
}

function buildInvalidResult(targetPercentage: number, validationError: string): SmartCalculatorResult {
  return {
    isValid: false,
    validationError,
    currentPercentage: 0,
    effectiveAttended: 0,
    totalConducted: 0,
    targetPercentage: Number.isNaN(targetPercentage) ? 75 : targetPercentage,
    minConsecutiveNeeded: null,
    maxConsecutiveCanMiss: null,
    projectedPercentage: 0,
    projectedAttended: 0,
    projectedTotal: 0,
    status: 'no-data',
    remainingAnalysis: null,
    assumptions: [],
  };
}
