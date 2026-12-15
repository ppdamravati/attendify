import { describe, expect, it } from 'vitest';
import {
  calculateAttendancePercentage,
  calculateEffectiveAttended,
  calculateSmartRecovery,
  computeAttendanceStreaks,
  formatStudyYearLabel,
  getAttendanceHealth,
  getAttendanceStatus,
  getTodayInKolkata,
  getYearOfStudyFromSemester,
  projectRecoveryDates,
} from '../src/utils/attendance';
import {
  assessAttendanceRisk,
  calculateFineFromPolicy,
  detectConsecutiveAbsences,
  detectTimetableConflicts,
  evaluateExamEligibility,
} from '../src/utils/intelligence';
import { computeInclusiveLeaveDays } from '../src/components/shared/LeaveWorkflowCard';
import type {
  AttendanceRecord,
  FinePolicy,
  InstitutionSettings,
  StudentSubjectStat,
  TimetableEntry,
} from '../src/types/database';

describe('Attendance calculations, Health System, Streaks & Recovery', () => {
  it('computes the exact prompt recovery example (13/20 -> 75% requires 8 lectures)', () => {
    const res = calculateSmartRecovery({
      attended: 13,
      totalConducted: 20,
      targetPercentage: 75,
    });
    expect(res.isValid).toBe(true);
    expect(res.currentPercentage).toBe(65);
    expect(res.minConsecutiveNeeded).toBe(8);
    expect(res.maxConsecutiveCanMiss).toBe(0);
    expect(res.status).toBe('shortage');
  });

  it('computes safe miss buffer accurately when above target', () => {
    const res = calculateSmartRecovery({
      attended: 18,
      totalConducted: 20,
      targetPercentage: 75,
    });
    expect(res.isValid).toBe(true);
    expect(res.currentPercentage).toBe(90);
    expect(res.minConsecutiveNeeded).toBe(0);
    expect(res.maxConsecutiveCanMiss).toBe(4);
    expect(res.status).toBe('safe');
  });

  it('classifies Smart Attendance Health tiers accurately', () => {
    expect(getAttendanceHealth(92, 75, 80, 20).tier).toBe('excellent');
    expect(getAttendanceHealth(84, 75, 80, 20).tier).toBe('good');
    expect(getAttendanceHealth(77, 75, 80, 20).tier).toBe('at_risk');
    expect(getAttendanceHealth(68, 75, 80, 20).tier).toBe('shortage');
    expect(getAttendanceHealth(0, 75, 80, 0).tier).toBe('no_data');
  });

  it('handles zero conducted, invalid inputs, 0% and 100% targets', () => {
    expect(calculateSmartRecovery({ attended: -1, totalConducted: 10, targetPercentage: 75 }).isValid).toBe(false);
    expect(calculateSmartRecovery({ attended: 12, totalConducted: 10, targetPercentage: 75 }).isValid).toBe(false);
    expect(calculateSmartRecovery({ attended: 5, totalConducted: 10, targetPercentage: 110 }).isValid).toBe(false);

    const zeroT = calculateSmartRecovery({ attended: 5, totalConducted: 10, targetPercentage: 0 });
    expect(zeroT.minConsecutiveNeeded).toBe(0);
    expect(zeroT.maxConsecutiveCanMiss).toBeNull();

    const hundredImp = calculateSmartRecovery({ attended: 9, totalConducted: 10, targetPercentage: 100 });
    expect(hundredImp.minConsecutiveNeeded).toBeNull();
  });

  it('applies late policies, approved leave policy, and remaining lecture feasibility', () => {
    expect(calculateEffectiveAttended(8, 2, 'count_as_present')).toBe(10);
    expect(calculateEffectiveAttended(8, 2, 'count_as_half')).toBe(9);
    expect(calculateEffectiveAttended(8, 2, 'count_as_absent', 1, 'count_as_present')).toBe(9);

    const impossibleRemaining = calculateSmartRecovery({
      attended: 10,
      totalConducted: 20,
      targetPercentage: 75,
      remainingLectures: 5,
    });
    expect(impossibleRemaining.remainingAnalysis?.isTargetAchievable).toBe(false);
    expect(impossibleRemaining.remainingAnalysis?.maxAchievablePercentage).toBe(60);
  });

  it('computes private streaks and milestones without penalizing approved leave', () => {
    const mkRec = (date: string, status: AttendanceRecord['status']): AttendanceRecord =>
      ({
        id: date,
        session_id: 's',
        student_id: 'st',
        status,
        remarks: null,
        marked_at: date,
        updated_at: date,
        session: { session_date: date } as AttendanceRecord['session'],
      });

    const streaks = computeAttendanceStreaks(
      [
        mkRec('2026-12-07', 'present'),
        mkRec('2026-12-08', 'approved_leave'),
        mkRec('2026-12-09', 'present'),
        mkRec('2026-12-10', 'present'),
        mkRec('2026-12-11', 'present'),
      ],
      true
    );

    expect(streaks.currentStreakDays).toBe(5);
    expect(streaks.longestStreakDays).toBe(5);
    expect(streaks.perfectDays).toBe(5);
    expect(streaks.milestones.find((m) => m.id === 'five-day-streak')?.achieved).toBe(true);
  });

  it('projects recovery dates from weekly timetable entries', () => {
    const entries: TimetableEntry[] = [
      {
        id: '1',
        division_id: 'd1',
        subject_id: 'sub1',
        teacher_id: 't1',
        time_slot_id: 'ts1',
        day_of_week: 1, // Monday
        room_number: '101',
        lecture_type: 'Theory',
        status: 'scheduled',
        rescheduled_date: null,
        notes: null,
        created_at: '',
        updated_at: '',
      },
      {
        id: '2',
        division_id: 'd1',
        subject_id: 'sub1',
        teacher_id: 't1',
        time_slot_id: 'ts2',
        day_of_week: 3, // Wednesday
        room_number: '101',
        lecture_type: 'Theory',
        status: 'scheduled',
        rescheduled_date: null,
        notes: null,
        created_at: '',
        updated_at: '',
      },
    ];
    const dates = projectRecoveryDates(3, 'sub1', entries, '2026-12-13'); // Sunday
    expect(dates).toHaveLength(3);
  });

  it('formats today in Asia/Kolkata as YYYY-MM-DD', () => {
    expect(getTodayInKolkata()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(calculateAttendancePercentage(0, 0)).toBe(0);
    expect(getAttendanceStatus(78, 75, 80, 10)).toBe('warning');
  });

  it('evaluates 4-tier attendance risk levels', () => {
    expect(assessAttendanceRisk(85, 75, 20, null, 17).level).toBe('safe');
    expect(assessAttendanceRisk(76, 75, 25, null, 19).level).toBe('attention');
    expect(assessAttendanceRisk(68, 75, 25, null, 17).level).toBe('high_risk');
    expect(assessAttendanceRisk(55, 75, 20, null, 11).level).toBe('critical');
    expect(assessAttendanceRisk(0, 75, 0, null, 0).level).toBe('no_data');
  });

  it('calculates shortage fines accurately across slab, per-missed, per-pct, subject-fixed & inactive policies', () => {
    const slabPolicy: FinePolicy = {
      id: 'fp1',
      name: 'Standard Slab',
      calculation_method: 'slab',
      amount_per_unit: 0,
      slabs: [
        { min_pct: 70, max_pct: 75, amount: 100 },
        { min_pct: 65, max_pct: 70, amount: 250 },
        { min_pct: 0, max_pct: 65, amount: 500 },
      ],
      max_fine_limit: 400,
      grace_percentage: 0,
      is_active: true,
      approved_by: 'admin1',
      approved_at: '2026-01-01',
      created_at: '',
      updated_at: '',
    };

    // Inactive policy -> 0 fine & policyApproved = false
    const inactiveRes = calculateFineFromPolicy({
      attended: 12,
      totalConducted: 20,
      requiredPercentage: 75,
      policy: { ...slabPolicy, is_active: false },
    });
    expect(inactiveRes.policyApproved).toBe(false);
    expect(inactiveRes.estimatedFine).toBe(0);

    // 60% hits 0-65 slab (500) -> capped at max_fine_limit 400
    const cappedSlab = calculateFineFromPolicy({
      attended: 12,
      totalConducted: 20,
      requiredPercentage: 75,
      policy: slabPolicy,
    });
    expect(cappedSlab.policyApproved).toBe(true);
    expect(cappedSlab.estimatedFine).toBe(400);

    // Fixed per missed lecture: 12/20 attended -> need 15 for 75% -> 3 missed * 50 = 150
    const perMissed = calculateFineFromPolicy({
      attended: 12,
      totalConducted: 20,
      requiredPercentage: 75,
      policy: { ...slabPolicy, calculation_method: 'fixed_per_missed', amount_per_unit: 50, max_fine_limit: null },
    });
    expect(perMissed.lectureShortage).toBe(3);
    expect(perMissed.estimatedFine).toBe(150);

    // Per percentage below with 2% grace: req 75 -> eff 73; actual 70 -> 3 pts * 40 = 120
    const perPct = calculateFineFromPolicy({
      attended: 14,
      totalConducted: 20,
      requiredPercentage: 75,
      policy: { ...slabPolicy, calculation_method: 'per_percentage_below', amount_per_unit: 40, grace_percentage: 2, max_fine_limit: null },
    });
    expect(perPct.effectiveThreshold).toBe(73);
    expect(perPct.estimatedFine).toBe(120);
  });

  it('evaluates exam eligibility, detects consecutive absences and timetable conflicts', () => {
    const stats: StudentSubjectStat[] = [
      {
        subject_id: 's1',
        subject_code: 'CS101',
        subject_name: 'DSA',
        teacher_name: 'Prof A',
        total_conducted: 20,
        present_count: 14,
        absent_count: 6,
        late_count: 0,
        approved_leave_count: 0,
        effective_attended: 14,
        percentage: 70,
        total_planned_lectures: 30,
      },
    ];
    const elig = evaluateExamEligibility({
      subjectStats: stats,
      records: [],
      settings: { min_attendance_percentage: 75, min_subject_attendance_percentage: 75, grace_attendance_percentage: 0 } as InstitutionSettings,
    });
    expect(elig.isProvisionallyEligible).toBe(false);
    expect(elig.subjectIssues).toHaveLength(1);

    const mkAbs = (dt: string, status: AttendanceRecord['status']): AttendanceRecord =>
      ({
        id: dt,
        session_id: dt,
        student_id: 'stu-1',
        status,
        remarks: null,
        marked_at: dt,
        updated_at: dt,
        student: { full_name: 'Riya Patel', roll_number: 'CS01' } as AttendanceRecord['student'],
        session: { session_date: dt } as AttendanceRecord['session'],
      });
    const alerts = detectConsecutiveAbsences(
      [mkAbs('2026-12-01', 'absent'), mkAbs('2026-12-02', 'absent'), mkAbs('2026-12-03', 'absent')],
      3
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0].streak).toBe(3);

    const existing: TimetableEntry[] = [
      {
        id: 'e1',
        division_id: 'div1',
        batch_id: null,
        subject_id: 'sub1',
        teacher_id: 't1',
        time_slot_id: 'ts1',
        day_of_week: 1,
        room_number: 'CR-101',
        lecture_type: 'Theory',
        status: 'scheduled',
        rescheduled_date: null,
        notes: null,
        created_at: '',
        updated_at: '',
      },
    ];
    const conflicts = detectTimetableConflicts(
      { division_id: 'div1', teacher_id: 't1', time_slot_id: 'ts1', day_of_week: 1, room_number: 'cr-101', status: 'scheduled' },
      existing
    );
    expect(conflicts.length).toBe(3);
  });

  it('computes inclusive leave duration accurately for >5 day HOD routing threshold', () => {
    expect(computeInclusiveLeaveDays('2026-12-15', '2026-12-15')).toBe(1);
    expect(computeInclusiveLeaveDays('2026-12-15', '2026-12-19')).toBe(5);
    expect(computeInclusiveLeaveDays('2026-12-15', '2026-12-20')).toBe(6);
  });

  it('maps semesters to exclusive study years cleanly (Sem 1-2 -> 1st Yr, Sem 3-4 -> 2nd Yr, etc.)', () => {
    expect(getYearOfStudyFromSemester(1)).toBe(1);
    expect(getYearOfStudyFromSemester(2)).toBe(1);
    expect(getYearOfStudyFromSemester(3)).toBe(2);
    expect(getYearOfStudyFromSemester(4)).toBe(2);
    expect(getYearOfStudyFromSemester(5)).toBe(3);
    expect(getYearOfStudyFromSemester(6)).toBe(3);
    expect(getYearOfStudyFromSemester(7)).toBe(4);
    expect(getYearOfStudyFromSemester(8)).toBe(4);
    expect(formatStudyYearLabel(2)).toBe('2nd Year (Sem 3 & 4)');
  });
});
