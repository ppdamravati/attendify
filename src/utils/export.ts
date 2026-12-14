import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export function exportToCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const escapeCell = (value: string | number | null | undefined) => {
    const str = value === null || value === undefined ? '' : String(value);
    if (str.includes('"') || str.includes(',') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const csvLines = [headers.map(escapeCell).join(',')];
  for (const row of rows) {
    csvLines.push(row.map(escapeCell).join(','));
  }

  const blob = new Blob([csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportToExcel(
  sheetName: string,
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const esc = (v: string | number | null | undefined) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const headerXml = `<Row>${headers.map((h) => `<Cell><Data ss:Type="String">${esc(h)}</Data></Cell>`).join('')}</Row>`;
  const rowsXml = rows
    .map(
      (r) =>
        `<Row>${r
          .map((cell) => {
            const isNum = typeof cell === 'number' && !Number.isNaN(cell);
            return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${esc(cell)}</Data></Cell>`;
          })
          .join('')}</Row>`
    )
    .join('');

  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="${esc(sheetName.slice(0, 31) || 'Report')}">
    <Table>${headerXml}${rowsXml}</Table>
  </Worksheet>
</Workbook>`;

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.xls') ? filename : `${filename}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportToPdf(
  title: string,
  subtitle: string,
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait' });
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 14, 18);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(subtitle, 14, 25);

  autoTable(doc, {
    head: [headers],
    body: rows,
    startY: 32,
    styles: { fontSize: 8.5, cellPadding: 3 },
    headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

export interface CsvParseResult<T> {
  validRows: T[];
  errors: Array<{ rowNumber: number; message: string; raw: Record<string, string> }>;
  duplicates: Array<{ rowNumber: number; reason: string }>;
}

export function parseCsvText(text: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }

  const splitLine = (line: string): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  };

  const headers = splitLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < lines.length; i += 1) {
    const values = splitLine(lines[i]);
    const row: Record<string, string> = {};
    headers.forEach((header, idx) => {
      row[header] = values[idx] ?? '';
    });
    rows.push(row);
  }

  return { headers, rows };
}

export interface StudentCsvRow {
  full_name: string;
  email: string;
  roll_number: string;
  prn_number: string;
}

export function validateStudentCsvRows(
  rows: Array<Record<string, string>>,
  existingRolls: Set<string>,
  existingPrns: Set<string>,
  existingEmails: Set<string>
): CsvParseResult<StudentCsvRow> {
  const validRows: StudentCsvRow[] = [];
  const errors: Array<{ rowNumber: number; message: string; raw: Record<string, string> }> = [];
  const duplicates: Array<{ rowNumber: number; reason: string }> = [];

  const seenRolls = new Set<string>();
  const seenPrns = new Set<string>();
  const seenEmails = new Set<string>();

  rows.forEach((raw, idx) => {
    const rowNumber = idx + 2; // 1-based + header row
    const fullName = (raw.full_name || raw.name || '').trim();
    const email = (raw.email || raw.institutional_email || '').trim().toLowerCase();
    const rollNumber = (raw.roll_number || raw.roll_no || '').trim();
    const prnNumber = (raw.prn_number || raw.prn || '').trim();

    if (!fullName || !email || !rollNumber || !prnNumber) {
      errors.push({
        rowNumber,
        message: 'Missing required fields (full_name, email, roll_number, prn_number).',
        raw,
      });
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push({
        rowNumber,
        message: `Invalid email format: "${email}".`,
        raw,
      });
      return;
    }

    if (existingRolls.has(rollNumber.toLowerCase()) || seenRolls.has(rollNumber.toLowerCase())) {
      duplicates.push({ rowNumber, reason: `Duplicate Roll Number "${rollNumber}"` });
      return;
    }
    if (existingPrns.has(prnNumber.toLowerCase()) || seenPrns.has(prnNumber.toLowerCase())) {
      duplicates.push({ rowNumber, reason: `Duplicate PRN "${prnNumber}"` });
      return;
    }
    if (existingEmails.has(email) || seenEmails.has(email)) {
      duplicates.push({ rowNumber, reason: `Duplicate Email "${email}"` });
      return;
    }

    seenRolls.add(rollNumber.toLowerCase());
    seenPrns.add(prnNumber.toLowerCase());
    seenEmails.add(email);

    validRows.push({
      full_name: fullName,
      email,
      roll_number: rollNumber,
      prn_number: prnNumber,
    });
  });

  return { validRows, errors, duplicates };
}
