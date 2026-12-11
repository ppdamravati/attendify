import { describe, expect, it } from 'vitest';
import { parseCsvText, validateStudentCsvRows } from '../src/utils/export';

describe('CSV student import parser & validator', () => {
  it('parses valid rows, catches duplicates and invalid emails', () => {
    const csv = [
      'full_name,email,roll_number,prn_number',
      'Aarav Sharma,aarav@example.edu,CSE01,PRN001',
      'Duplicate Roll,other@example.edu,CSE01,PRN002',
      'Existing PRN,diya@example.edu,CSE02,PRN999',
      'Bad Email,not-an-email,CSE03,PRN003',
      'Missing Fields,,CSE04,PRN004',
      'Meera Nair,meera@example.edu,CSE05,PRN005',
    ].join('\n');

    const { rows } = parseCsvText(csv);
    const result = validateStudentCsvRows(
      rows,
      new Set(['cse99']),
      new Set(['prn999']),
      new Set(['existing@example.edu'])
    );

    expect(result.validRows).toHaveLength(2);
    expect(result.validRows.map((r) => r.roll_number)).toEqual(['CSE01', 'CSE05']);
    expect(result.duplicates).toHaveLength(2);
    expect(result.errors).toHaveLength(2);
  });
});
