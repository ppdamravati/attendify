import { describe, expect, it } from 'vitest';
import {
  calculateAttendancePercentage,
  calculateEffectiveAttended,
  calculateSmartRecovery,
  getAttendanceStatus,
  getTodayInKolkata,
} from '../src/utils/attendance';

describe('Attendance calculations & Smart Calculator', () => {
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
    expect(res.maxConsecutiveCanMiss).toBe(4); // 18/24 = 75%
    expect(res.status).toBe('safe');
  });

  it('computes projected attendance with future attended & missed lectures', () => {
    const res = calculateSmartRecovery({
      attended: 13,
      totalConducted: 20,
      targetPercentage: 75,
      futureAttended: 8,
      futureMissed: 0,
    });
    expect(res.projectedPercentage).toBe(75);
    expect(res.projectedAttended).toBe(21);
    expect(res.projectedTotal).toBe(28);
  });

  it('handles zero conducted lectures safely', () => {
    const res = calculateSmartRecovery({
      attended: 0,
      totalConducted: 0,
      targetPercentage: 75,
    });
    expect(res.isValid).toBe(true);
    expect(res.currentPercentage).toBe(0);
    expect(res.status).toBe('no-data');
    expect(res.minConsecutiveNeeded).toBe(1);
  });

  it('rejects negative values and attendance above 100%', () => {
    const neg = calculateSmartRecovery({ attended: -1, totalConducted: 10, targetPercentage: 75 });
    expect(neg.isValid).toBe(false);

    const over = calculateSmartRecovery({ attended: 12, totalConducted: 10, targetPercentage: 75 });
    expect(over.isValid).toBe(false);

    const badTarget = calculateSmartRecovery({ attended: 5, totalConducted: 10, targetPercentage: 110 });
    expect(badTarget.isValid).toBe(false);
  });

  it('handles 0% and 100% targets cleanly', () => {
    const zeroTarget = calculateSmartRecovery({ attended: 5, totalConducted: 10, targetPercentage: 0 });
    expect(zeroTarget.isValid).toBe(true);
    expect(zeroTarget.minConsecutiveNeeded).toBe(0);
    expect(zeroTarget.maxConsecutiveCanMiss).toBeNull();

    const hundredImpossible = calculateSmartRecovery({ attended: 9, totalConducted: 10, targetPercentage: 100 });
    expect(hundredImpossible.isValid).toBe(true);
    expect(hundredImpossible.minConsecutiveNeeded).toBeNull();

    const hundredPerfect = calculateSmartRecovery({ attended: 10, totalConducted: 10, targetPercentage: 100 });
    expect(hundredPerfect.isValid).toBe(true);
    expect(hundredPerfect.minConsecutiveNeeded).toBe(0);
    expect(hundredPerfect.maxConsecutiveCanMiss).toBe(0);
  });

  it('applies late policies and remaining lecture feasibility checks', () => {
    expect(calculateEffectiveAttended(8, 2, 'count_as_present')).toBe(10);
    expect(calculateEffectiveAttended(8, 2, 'count_as_half')).toBe(9);
    expect(calculateEffectiveAttended(8, 2, 'count_as_absent')).toBe(8);

    const impossibleRemaining = calculateSmartRecovery({
      attended: 10,
      totalConducted: 20,
      targetPercentage: 75,
      remainingLectures: 5, // max 15/25 = 60% < 75%
    });
    expect(impossibleRemaining.remainingAnalysis?.isTargetAchievable).toBe(false);
    expect(impossibleRemaining.remainingAnalysis?.maxAchievablePercentage).toBe(60);

    const achievableRemaining = calculateSmartRecovery({
      attended: 13,
      totalConducted: 20,
      targetPercentage: 75,
      remainingLectures: 12, // total 32, need 24 => must attend 11, can miss 1
    });
    expect(achievableRemaining.remainingAnalysis?.isTargetAchievable).toBe(true);
    expect(achievableRemaining.remainingAnalysis?.minLecturesMustAttend).toBe(11);
    expect(achievableRemaining.remainingAnalysis?.maxLecturesCanMiss).toBe(1);
  });

  it('formats today in Asia/Kolkata as YYYY-MM-DD', () => {
    expect(getTodayInKolkata()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(calculateAttendancePercentage(0, 0)).toBe(0);
    expect(getAttendanceStatus(78, 75, 80, 10)).toBe('warning');
  });
});
