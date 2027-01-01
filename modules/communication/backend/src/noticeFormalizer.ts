import type { BroadcastCategory, NoticeFormatMode } from '../../database/models/CommBroadcast.js';

export type FormattedNoticePayload = {
  header: string;
  subject: string;
  body: string;
  issuedByName: string;
  issuedByDesignation: string;
  issuedAt: string;
  refNumber: string;
  dateLabel: string;
  formatMode: NoticeFormatMode;
  renderedText: string;
};

export type ExtractedNoticeEntities = {
  semesters: number[];
  sections: string[];
  programTokens: string[];
  courseCodes: string[];
  rollNumbers: string[];
  rollRanges: Array<{ startPrefix: string; startNum: number; endNum: number; padLen: number }>;
  timeHints: { dayOffset: 0 | 1 | null; hour24: number | null; rawLabel: string };
  intentKeywords: string[];
  mentionsLowAttendance: boolean;
  mentionsFeeDue: boolean;
  mentionsExam: boolean;
};

const ROMAN_SEM_MAP: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10,
};

const CATEGORY_LABELS: Record<BroadcastCategory, string> = {
  DATESHEET: 'Examination Datesheet',
  EXAM_NOTICE: 'Examination Notice',
  LOW_ATTENDANCE: 'Attendance Advisory',
  FINE_ALERT: 'Fee / Fine Notice',
  GENERAL_NOTICE: 'Official Notice',
  URGENT_CIRCULAR: 'Urgent Circular',
};

/**
 * Purpose: Generate a sequential institutional circular reference number (`CAMPUS/<DEPT_OR_CELL>/<YEAR>/<SEQ>`).
 * Inputs: Department or cell code, 1-based sequence integer, and optional year.
 * Outputs: Normalized uppercase reference string.
 * Side Effects: None (pure function).
 */
export function buildCircularRefNumber(deptOrCell: string, sequence: number, year = new Date().getFullYear()): string {
  const cleanCell = deptOrCell.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) || 'GEN';
  const seqStr = String(Math.max(1, Math.floor(sequence))).padStart(3, '0');
  return `CAMPUS/${cleanCell}/${year}/${seqStr}`;
}

/**
 * Purpose: Normalize rough teacher prose into clean sentences with proper spacing and capitalization.
 * Inputs: Raw text string.
 * Outputs: Cleaned prose string.
 * Side Effects: None.
 */
function normalizeProse(raw: string): string {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  return lines
    .map((line) => {
      const capped = line.charAt(0).toUpperCase() + line.slice(1);
      return /[.!?:;]$/.test(capped) ? capped : `${capped}.`;
    })
    .join('\n\n');
}

/**
 * Purpose: Deterministically format rough faculty notes into either an official college circular (`FORMAL`)
 * or a crisp scannable class update card (`INFORMAL`).
 * Inputs: Notice title, rough body text, category, formatMode, refNumber, sender identity, and timestamp.
 * Outputs: Structured FormattedNoticePayload ready for preview editing and storage.
 * Side Effects: None (pure function).
 */
export function formatSmartNotice(input: {
  title: string;
  rawBody: string;
  category: BroadcastCategory;
  formatMode: NoticeFormatMode;
  refNumber: string;
  issuedByName: string;
  issuedByDesignation: string;
  departmentName?: string;
  issuedAt?: Date;
}): FormattedNoticePayload {
  const issuedAtDate = input.issuedAt ?? new Date();
  const dateLabel = issuedAtDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const catLabel = CATEGORY_LABELS[input.category] ?? 'Official Notice';
  const cleanTitle = input.title.replace(/[ \t]+/g, ' ').trim();
  const subject = cleanTitle
    ? cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1)
    : catLabel;
  const cleanedBody = normalizeProse(input.rawBody);

  if (input.formatMode === 'INFORMAL') {
    const header = `${catLabel}${input.departmentName ? ` · ${input.departmentName}` : ''}`;
    const body = cleanedBody;
    const renderedText = `${header}\n${subject}\n\n${body}\n\n— ${input.issuedByName} (${dateLabel})`;
    return {
      header,
      subject,
      body,
      issuedByName: input.issuedByName,
      issuedByDesignation: input.issuedByDesignation,
      issuedAt: issuedAtDate.toISOString(),
      refNumber: '',
      dateLabel,
      formatMode: 'INFORMAL',
      renderedText,
    };
  }

  const header = `CAMPUSOS COLLEGE ERP${input.departmentName ? ` — ${input.departmentName.toUpperCase()}` : ''} · ${catLabel.toUpperCase()}`;
  const salutation = input.category === 'LOW_ATTENDANCE'
    ? 'Dear Students,'
    : input.category === 'FINE_ALERT'
      ? 'Dear Students & Guardians,'
      : 'All concerned students and faculty are hereby informed that:';
  const closing = 'Please treat this circular as official and take necessary action accordingly.';
  const body = `${salutation}\n\n${cleanedBody}\n\n${closing}`;
  const renderedText = [
    header,
    `Ref: ${input.refNumber}   |   Date: ${dateLabel}`,
    `Subject: ${subject}`,
    '',
    body,
    '',
    `Issued By: ${input.issuedByName}`,
    input.issuedByDesignation,
  ].join('\n');

  return {
    header,
    subject,
    body,
    issuedByName: input.issuedByName,
    issuedByDesignation: input.issuedByDesignation,
    issuedAt: issuedAtDate.toISOString(),
    refNumber: input.refNumber,
    dateLabel,
    formatMode: 'FORMAL',
    renderedText,
  };
}

/**
 * Purpose: Extract deterministic audience signals (semesters, sections, programs, course codes, roll numbers/ranges,
 * Hindi/English time hints like "kal 10 baje", and intent keywords) from free-form notice text.
 * Inputs: Combined title + body text.
 * Outputs: ExtractedNoticeEntities object.
 * Side Effects: None (pure function).
 */
export function extractEntitiesFromText(text: string): ExtractedNoticeEntities {
  const upper = text.toUpperCase();
  const lower = text.toLowerCase();

  // Semesters: "Sem 4", "4th sem", "Semester IV", "SEM-3"
  const semSet = new Set<number>();
  for (const m of upper.matchAll(/\bSEM(?:ESTER)?[\s:-]*(\d{1,2})\b/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 12) semSet.add(n);
  }
  for (const m of upper.matchAll(/\b(\d{1,2})(?:ST|ND|RD|TH)\s*SEM(?:ESTER)?\b/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 12) semSet.add(n);
  }
  for (const m of upper.matchAll(/\bSEM(?:ESTER)?[\s:-]*(I{1,3}|IV|VI{0,3}|IX|X)\b/g)) {
    const n = ROMAN_SEM_MAP[m[1]];
    if (n) semSet.add(n);
  }

  // Sections: "Sec A", "Section B", "4A"
  const secSet = new Set<string>();
  for (const m of upper.matchAll(/\bSEC(?:TION)?[\s:-]*([A-Z])\b/g)) {
    secSet.add(m[1]);
  }
  for (const m of upper.matchAll(/\bSEM[\s:-]*\d{1,2}[\s-]*([A-Z])\b/g)) {
    secSet.add(m[1]);
  }

  // Roll number ranges: e.g. 24BCA001-24BCA020 or 24BCA001 to 24BCA020
  const rollRanges: ExtractedNoticeEntities['rollRanges'] = [];
  const rollSet = new Set<string>();
  for (const m of upper.matchAll(/\b([A-Z0-9]*[A-Z])(\d{2,5})\s*(?:-|TO)\s*(?:\1)?(\d{2,5})\b/g)) {
    const startPrefix = m[1];
    const startNum = Number(m[2]);
    const endNum = Number(m[3]);
    if (endNum >= startNum && endNum - startNum <= 300 && /\d/.test(startPrefix) && /[A-Z]/.test(startPrefix)) {
      rollRanges.push({ startPrefix, startNum, endNum, padLen: m[2].length });
    }
  }
  for (const m of upper.matchAll(/\b(\d{2}[A-Z]{2,6}\d{2,5})\b/g)) {
    rollSet.add(m[1]);
  }

  // Course codes: e.g. CS301, BCA-401, IT204
  const courseSet = new Set<string>();
  for (const m of upper.matchAll(/\b([A-Z]{2,5}-?\d{3})\b/g)) {
    courseSet.add(m[1].replace('-', ''));
  }

  // Common program/department keywords
  const knownTokens = ['BCA', 'MCA', 'BTECH', 'B.TECH', 'MTECH', 'M.TECH', 'CSE', 'ECE', 'ME', 'CE', 'EE', 'IT', 'BBA', 'MBA', 'BSC', 'MSC'];
  const programTokens = knownTokens.filter((tok) => {
    const esc = tok.replace('.', '\\.');
    return new RegExp(`\\b${esc}\\b`).test(upper);
  });

  // Time hints (English + Hinglish: "kal 10 baje", "aaj 2 pm", "tomorrow 11:00")
  let dayOffset: 0 | 1 | null = null;
  if (/\b(kal|tomorrow)\b/i.test(lower)) dayOffset = 1;
  else if (/\b(aaj|today)\b/i.test(lower)) dayOffset = 0;

  let hour24: number | null = null;
  let rawLabel = '';
  const timeMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(baje|am|pm)\b/);
  if (timeMatch) {
    let h = Number(timeMatch[1]);
    const suffix = timeMatch[3];
    if (suffix === 'pm' && h < 12) h += 12;
    else if (suffix === 'am' && h === 12) h = 0;
    else if (suffix === 'baje' && h >= 1 && h <= 6) h += 12; // Typical college afternoon slot
    if (h >= 0 && h <= 23) {
      hour24 = h;
      rawLabel = timeMatch[0];
    }
  }

  // Intent keywords
  const intentKeywords: string[] = [];
  const mentionsLowAttendance = /short attendance|low attendance|75\s*%|attendance warning|detain/i.test(lower);
  const mentionsFeeDue = /fee due|fees due|overdue|fine|pending fee|tuition/i.test(lower);
  const mentionsExam = /exam|datesheet|date sheet|viva|mid-?sem|end-?sem|internal test|admit card/i.test(lower);
  if (mentionsLowAttendance) intentKeywords.push('LOW_ATTENDANCE');
  if (mentionsFeeDue) intentKeywords.push('FEE_DUE');
  if (mentionsExam) intentKeywords.push('EXAM');
  if (dayOffset !== null) intentKeywords.push(dayOffset === 1 ? 'TOMORROW' : 'TODAY');
  if (rawLabel) intentKeywords.push(`TIME:${rawLabel}`);

  return {
    semesters: [...semSet],
    sections: [...secSet],
    programTokens,
    courseCodes: [...courseSet],
    rollNumbers: [...rollSet],
    rollRanges,
    timeHints: { dayOffset, hour24, rawLabel },
    intentKeywords,
    mentionsLowAttendance,
    mentionsFeeDue,
    mentionsExam,
  };
}
