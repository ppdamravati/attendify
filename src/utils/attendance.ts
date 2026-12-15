import type {
  ApprovedLeavePolicy,
  AttendanceRecord,
  LatePolicy,
  TimetableEntry,
} from '../types/database';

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
  approvedLeavePolicy?: ApprovedLeavePolicy;
}

export interface SmartCalculatorResult {
  isValid: boolean;
  validationError: string | null;
  currentPercentage: number;
  effectiveAttended: number;
  totalConducted: number;
  targetPercentage: number;
  minConsecutiveNeeded: number | null;
  maxConsecutiveCanMiss: number | null;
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

export type AttendanceHealthTier = 'excellent' | 'good' | 'at_risk' | 'shortage' | 'no_data';

export interface AttendanceHealthInfo {
  tier: AttendanceHealthTier;
  label: string;
  description: string;
  differenceFromTarget: number;
}

export interface AttendanceStreakStats {
  currentStreakDays: number;
  longestStreakDays: number;
  perfectDays: number;
  perfectWeeks: number;
  milestones: Array<{ id: string; title: string; achieved: boolean; description: string }>;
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

export function getGreetingInKolkata(): string {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  const hour = Number(hourStr);
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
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
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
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
  policy: LatePolicy,
  approvedLeaveCount = 0,
  leavePolicy: ApprovedLeavePolicy = 'count_as_present'
): number {
  const safePresent = Math.max(0, presentCount);
  const safeLate = Math.max(0, lateCount);
  const safeLeave = leavePolicy === 'count_as_present' ? Math.max(0, approvedLeaveCount) : 0;

  if (policy === 'count_as_present') {
    return safePresent + safeLate + safeLeave;
  }
  if (policy === 'count_as_half') {
    return safePresent + safeLate * 0.5 + safeLeave;
  }
  return safePresent + safeLeave;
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

export function getAttendanceHealth(
  percentage: number,
  minThreshold = 75,
  warningThreshold = 80,
  totalConducted = 1
): AttendanceHealthInfo {
  if (totalConducted <= 0) {
    return {
      tier: 'no_data',
      label: 'No Lectures Yet',
      description: 'Attendance status will calculate once sessions are recorded.',
      differenceFromTarget: 0,
    };
  }
  const diff = Math.round((percentage - minThreshold) * 100) / 100;
  if (percentage < minThreshold) {
    return {
      tier: 'shortage',
      label: 'Shortage',
      description: `Below ${minThreshold}% institutional requirement by ${Math.abs(diff)}%.`,
      differenceFromTarget: diff,
    };
  }
  if (percentage < Math.max(minThreshold, warningThreshold)) {
    return {
      tier: 'at_risk',
      label: 'At Risk',
      description: `Above ${minThreshold}%, but within ${Math.max(0, warningThreshold - minThreshold)}% of shortage.`,
      differenceFromTarget: diff,
    };
  }
  if (percentage >= 90) {
    return {
      tier: 'excellent',
      label: 'Excellent',
      description: `Consistently strong participation (${diff >= 0 ? '+' : ''}${diff}% vs requirement).`,
      differenceFromTarget: diff,
    };
  }
  return {
    tier: 'good',
    label: 'Good',
    description: `Comfortably meeting the ${minThreshold}% institutional requirement.`,
    differenceFromTarget: diff,
  };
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

  if (
    attended < 0 ||
    totalConducted < 0 ||
    futureAttended < 0 ||
    futureMissed < 0 ||
    lateCount < 0 ||
    approvedLeaveCount < 0
  ) {
    return buildInvalidResult(targetPercentage, 'Counts cannot be negative.');
  }

  if (targetPercentage < 0 || targetPercentage > 100) {
    return buildInvalidResult(targetPercentage, 'Target attendance percentage must be between 0% and 100%.');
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
    assumptions.push('Approved leaves are excluded unless explicitly enabled.');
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
    maxConsecutiveCanMiss = null;
    assumptions.push('At 0% target, no lectures are required and unlimited lectures may be missed.');
  } else if (R === 1) {
    if (T === 0) {
      minConsecutiveNeeded = 0;
      maxConsecutiveCanMiss = 0;
    } else if (A < T) {
      minConsecutiveNeeded = null;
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
    assumptions.push('Remaining scheduled lectures are unknown; recovery projections are hypothetical assuming consecutive lectures.');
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

export function projectRecoveryDates(
  neededLectures: number,
  subjectId: string,
  timetableEntries: TimetableEntry[],
  fromDate = getTodayInKolkata()
): string[] {
  if (neededLectures <= 0) return [];
  const activeDays = new Set(
    timetableEntries
      .filter((e) => e.subject_id === subjectId && e.status !== 'cancelled')
      .map((e) => e.day_of_week)
  );
  if (activeDays.size === 0) return [];

  const dates: string[] = [];
  const cursor = new Date(`${fromDate}T00:00:00+05:30`);
  for (let i = 0; i < 120 && dates.length < neededLectures; i += 1) {
    cursor.setDate(cursor.getDate() + 1);
    const jsDay = cursor.getDay(); // 0=Sun..6=Sat
    const dow = jsDay === 0 ? 7 : jsDay;
    const countOnDay = timetableEntries.filter(
      (e) => e.subject_id === subjectId && e.status !== 'cancelled' && e.day_of_week === dow
    ).length;
    for (let k = 0; k < countOnDay && dates.length < neededLectures; k += 1) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
  }
  return dates;
}

export function computeAttendanceStreaks(
  records: AttendanceRecord[],
  overallMeetsTarget: boolean
): AttendanceStreakStats {
  const byDay = new Map<string, { attended: number; missed: number; total: number }>();

  records.forEach((r) => {
    const d = r.session?.session_date;
    if (!d) return;
    const cur = byDay.get(d) ?? { attended: 0, missed: 0, total: 0 };
    cur.total += 1;
    if (r.status === 'present' || r.status === 'late' || r.status === 'approved_leave') {
      cur.attended += 1;
    } else {
      cur.missed += 1;
    }
    byDay.set(d, cur);
  });

  const sortedDays = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));

  let perfectDays = 0;
  let running = 0;
  let longest = 0;

  sortedDays.forEach(([, summary]) => {
    const isPerfect = summary.total > 0 && summary.missed === 0;
    if (isPerfect) {
      perfectDays += 1;
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 0;
    }
  });

  const currentStreakDays = running;

  // Weekly perfect tally
  const byWeek = new Map<string, { total: number; missed: number }>();
  sortedDays.forEach(([dateStr, s]) => {
    const dt = new Date(`${dateStr}T00:00:00`);
    const day = dt.getDay();
    const diff = dt.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(dt.setDate(diff)).toISOString().slice(0, 10);
    const w = byWeek.get(monday) ?? { total: 0, missed: 0 };
    w.total += s.total;
    w.missed += s.missed;
    byWeek.set(monday, w);
  });
  const perfectWeeks = [...byWeek.values()].filter((w) => w.total > 0 && w.missed === 0).length;

  const milestones = [
    {
      id: 'first-week',
      title: 'First Week Completed',
      achieved: sortedDays.length >= 5,
      description: 'Attended lectures across at least 5 recorded academic days.',
    },
    {
      id: 'five-day-streak',
      title: 'Five-Day Attendance Streak',
      achieved: longest >= 5,
      description: 'Completed 5 consecutive academic days with zero unexcused absences.',
    },
    {
      id: 'target-achieved',
      title: 'Attendance Target Achieved',
      achieved: records.length > 0 && overallMeetsTarget,
      description: 'Overall attendance meets or exceeds the institutional minimum.',
    },
    {
      id: 'perfect-week',
      title: 'Perfect Attendance Week',
      achieved: perfectWeeks >= 1,
      description: 'Maintained 100% attendance across a full academic week.',
    },
    {
      id: 'recovery',
      title: 'Consistent Recovery',
      achieved: currentStreakDays >= 3 && overallMeetsTarget,
      description: 'Sustained a 3+ day attendance streak while keeping target eligibility.',
    },
  ];

  return {
    currentStreakDays,
    longestStreakDays: longest,
    perfectDays,
    perfectWeeks,
    milestones,
  };
}

export function exportTimetableToIcs(entries: TimetableEntry[], institutionName = 'Attendify'): void {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Attendify//Academic Timetable//EN',
    `X-WR-CALNAME:${institutionName} Timetable`,
  ];

  const today = new Date();
  const mondayOffset = (today.getDay() + 6) % 7;
  const monday = new Date(today);
  monday.setDate(today.getDate() - mondayOffset);

  entries
    .filter((e) => e.status !== 'cancelled')
    .forEach((entry) => {
      const eventDate = new Date(monday);
      eventDate.setDate(monday.getDate() + (entry.day_of_week - 1));
      const ymd = eventDate.toISOString().slice(0, 10).replace(/-/g, '');
      const st = (entry.time_slot?.start_time ?? '09:00:00').replace(/:/g, '').slice(0, 6).padEnd(6, '0');
      const et = (entry.time_slot?.end_time ?? '10:00:00').replace(/:/g, '').slice(0, 6).padEnd(6, '0');
      lines.push(
        'BEGIN:VEVENT',
        `UID:${entry.id}@attendify.local`,
        `DTSTART;TZID=Asia/Kolkata:${ymd}T${st}`,
        `DTEND;TZID=Asia/Kolkata:${ymd}T${et}`,
        `SUMMARY:${entry.subject?.code ?? ''} ${entry.subject?.name ?? ''} (${entry.lecture_type})`,
        `LOCATION:Room ${entry.room_number}`,
        `RRULE:FREQ=WEEKLY;COUNT=12`,
        'END:VEVENT'
      );
    });

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'attendify-timetable.ics';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function getYearOfStudyFromSemester(semesterNumber: number | null | undefined): number {
  if (!semesterNumber || semesterNumber < 1) return 1;
  return Math.ceil(semesterNumber / 2);
}

export function formatStudyYearLabel(year: number | null | undefined): string {
  if (!year || year < 1) return '--';
  const suffix = year === 1 ? '1st' : year === 2 ? '2nd' : year === 3 ? '3rd' : `${year}th`;
  const semA = (year - 1) * 2 + 1;
  const semB = year * 2;
  return `${suffix} Year (Sem ${semA} & ${semB})`;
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
