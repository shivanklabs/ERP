export const DEFAULT_FINE_RATE_PER_DAY = 5;

export type OverduePolicyInput = {
  ratePerDay?: number;
  graceDays?: number;
  holidayDates?: string[];
};

/**
 * Purpose: Format a UTC Date into YYYY-MM-DD for holiday comparisons.
 * Inputs: date Date object.
 * Outputs: ISO date string YYYY-MM-DD.
 * Side Effects: None.
 */
function toUtcDateKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Purpose: Compute overdue days and fine amount respecting grace days and department holiday dates.
 * Inputs: dueAt issue due date, referenceDate current or return date, policy ratePerDay/graceDays/holidayDates.
 * Outputs: Object with overdueDays, fineAmount, and isOverdue flag.
 * Side Effects: None.
 */
export function computeOverdueWithPolicy(
  dueAt: Date,
  referenceDate: Date = new Date(),
  policy: OverduePolicyInput = {},
): { overdueDays: number; fineAmount: number; isOverdue: boolean } {
  const ratePerDay = policy.ratePerDay ?? DEFAULT_FINE_RATE_PER_DAY;
  const graceDays = Math.max(0, policy.graceDays ?? 0);
  const holidays = new Set((policy.holidayDates ?? []).map((item) => item.trim()));

  const dueUtcDay = Date.UTC(dueAt.getUTCFullYear(), dueAt.getUTCMonth(), dueAt.getUTCDate());
  const refUtcDay = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  if (refUtcDay <= dueUtcDay) {
    return { overdueDays: 0, fineAmount: 0, isOverdue: false };
  }

  let nonHolidayDays = 0;
  const maxDays = Math.min(3650, Math.floor((refUtcDay - dueUtcDay) / 86_400_000));
  for (let offset = 1; offset <= maxDays; offset++) {
    const dayDate = new Date(dueUtcDay + offset * 86_400_000);
    if (!holidays.has(toUtcDateKey(dayDate))) {
      nonHolidayDays += 1;
    }
  }

  const overdueDays = Math.max(0, nonHolidayDays - graceDays);
  return {
    overdueDays,
    fineAmount: overdueDays * ratePerDay,
    isOverdue: overdueDays > 0,
  };
}

/**
 * Purpose: Parse CSV text (header + rows) safely with quote handling and row limit enforcement.
 * Inputs: csvText raw CSV string, maxRows maximum permitted data rows.
 * Outputs: Array of record objects keyed by normalized lowercase header names.
 * Side Effects: None.
 */
export function parseCsvRecords(csvText: string, maxRows: number = 200): Array<Record<string, string>> {
  const cleaned = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && next === '\n') i += 1;
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }
  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((header) => header.trim().toLowerCase().replace(/\s+/g, '_'));
  const dataRows = rows.slice(1, maxRows + 1);
  return dataRows.map((cells) => {
    const entry: Record<string, string> = {};
    headers.forEach((header, idx) => {
      if (header) {
        entry[header] = (cells[idx] ?? '').trim();
      }
    });
    return entry;
  });
}

/**
 * Purpose: Escape a value for CSV output while neutralizing spreadsheet formula injection.
 * Inputs: raw value to format.
 * Outputs: Safe quoted CSV cell string.
 * Side Effects: None.
 */
export function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${formulaSafe.replaceAll('"', '""')}"`;
}

/**
 * Purpose: Convert headers and matrix rows into a CSV string.
 * Inputs: headers column labels, rows cell matrix.
 * Outputs: Complete CSV string.
 * Side Effects: None.
 */
export function buildCsvDocument(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}
