import { describe, expect, it } from 'vitest';
import {
  calculateAttendancePercentage,
  calculateEffectiveAttended,
  calculateSmartRecovery,
  computeAttendanceStreaks,
  getAttendanceHealth,
  getAttendanceStatus,
  getTodayInKolkata,
  projectRecoveryDates,
} from '../src/utils/attendance';
import type { AttendanceRecord, TimetableEntry } from '../src/types/database';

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
});
