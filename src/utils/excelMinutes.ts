import readXlsxFile, { type CellValue, type Row } from 'read-excel-file/browser';
import writeXlsxFile, { type Sheet as WriteSheet, type CellObject } from 'write-excel-file/browser';
import {
  AttendanceStatus,
  Committee,
  CommitteeMember,
  MeetingInvitation,
  MonthlyMinute,
  TopicCategory,
  TopicItem,
} from '../types/minutes';
import {
  ARABIC_MONTHS,
  createEmptyMinute,
  deduplicateTopicList,
  generateId,
} from './months';
import { buildDefaultCommitteeSettings } from './storage';

export interface ParsedMinuteDraft {
  key: string;
  committeeName: string;
  matchedCommitteeId: string | null;
  monthKey: string;
  invitation: Partial<MeetingInvitation>;
  members: CommitteeMember[];
  accomplishedTopics: TopicItem[];
  notAccomplishedTopics: TopicItem[];
  currentTopics: TopicItem[];
  monthlyRecommendations: string[];
}

export interface ExcelImportPreview {
  fileName: string;
  sheetsRead: string[];
  entries: ParsedMinuteDraft[];
  warnings: string[];
}

export type ExcelImportMergeMode = 'merge' | 'replace';

export interface ApplyExcelImportResult {
  nextCommittees: Committee[];
  nextMinutes: MonthlyMinute[];
  affectedCommittees: Committee[];
  affectedMinutes: MonthlyMinute[];
  createdCommitteesCount: number;
  createdMinutesCount: number;
  updatedMinutesCount: number;
  focusCommitteeId: string;
  focusMonthKey: string;
}

const ARABIC_DIGITS_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

function toLatinDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS_MAP[d] ?? d);
}

function normalizeArabicText(input: string): string {
  return toLatinDigits(input)
    .replace(/\u0640/g, '') // strip tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function cellToString(val: CellValue | null | undefined): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).trim();
}

function parseMonthKeyFromCell(val: CellValue | null | undefined): string | null {
  if (val === null || val === undefined) return null;

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    if (y >= 2000 && y <= 2100) return `${y}-${m}`;
  }

  const raw = toLatinDigits(String(val).trim());
  if (!raw) return null;

  // YYYY-MM or YYYY/MM or YYYY-MM-DD
  const ymd = raw.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12) {
      return `${y}-${String(m).padStart(2, '0')}`;
    }
  }

  // MM/YYYY or MM-YYYY
  const my = raw.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (my) {
    const m = Number(my[1]);
    const y = Number(my[2]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12) {
      return `${y}-${String(m).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12) {
      return `${y}-${String(m).padStart(2, '0')}`;
    }
  }

  // Arabic month name + 4-digit year (e.g., "أكتوبر 2026" or "شهر ديسمبر 2026")
  const norm = normalizeArabicText(raw);
  const yearMatch = norm.match(/\b(20\d{2})\b/);
  if (yearMatch) {
    const year = yearMatch[1];
    for (const m of ARABIC_MONTHS) {
      const mNorm = normalizeArabicText(m.label);
      if (norm.includes(mNorm)) {
        return `${year}-${m.value}`;
      }
    }
  }

  return null;
}

function parseIsoDateFromCell(val: CellValue | null | undefined): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const raw = toLatinDigits(String(val).trim());
  if (!raw) return '';

  const ymd = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (ymd) {
    return `${ymd[1]}-${String(Number(ymd[2])).padStart(2, '0')}-${String(Number(ymd[3])).padStart(2, '0')}`;
  }

  const dmy = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
  }

  return '';
}

function parseTopicCategory(raw: string): { category: TopicCategory; matched: boolean } {
  const norm = normalizeArabicText(raw);
  if (!norm) return { category: 'current', matched: false };

  // Must check NOT accomplished BEFORE accomplished!
  if (
    norm.includes('لم يتم') ||
    norm.includes('غير منجز') ||
    norm.includes('غير مكتمل') ||
    norm.includes('مؤجل') ||
    norm.includes('متاخر') ||
    norm.includes('not_accomplished') ||
    norm.includes('not accomplished')
  ) {
    return { category: 'not_accomplished', matched: true };
  }

  if (
    norm.includes('تم انجاز') ||
    norm.includes('منجز') ||
    norm.includes('مكتمل') ||
    norm.includes('accomplished')
  ) {
    return { category: 'accomplished', matched: true };
  }

  if (
    norm.includes('موضوعات الشهر') ||
    norm.includes('موضوعات الاجتماع') ||
    norm.includes('الشهر الحالي') ||
    norm.includes('الحالي') ||
    norm.includes('جديد') ||
    norm.includes('جاري') ||
    norm.includes('current')
  ) {
    return { category: 'current', matched: true };
  }

  return { category: 'current', matched: false };
}

function parseAttendanceStatus(raw: string): AttendanceStatus {
  const norm = normalizeArabicText(raw);
  if (norm.includes('غائب') || norm.includes('غياب') || norm === 'absent') {
    return 'absent';
  }
  if (
    norm.includes('معتذر') ||
    norm.includes('اعتذار') ||
    norm === 'apologized' ||
    norm === 'excused'
  ) {
    return 'apologized';
  }
  return 'present';
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalizedHeaders = headers.map((h) => normalizeArabicText(h));
  // 1. Exact match first
  for (const alias of aliases) {
    const target = normalizeArabicText(alias);
    const exactIdx = normalizedHeaders.findIndex((h) => h === target);
    if (exactIdx !== -1) return exactIdx;
  }
  // 2. Partial contains match
  for (const alias of aliases) {
    const target = normalizeArabicText(alias);
    const partialIdx = normalizedHeaders.findIndex((h) => h.includes(target));
    if (partialIdx !== -1) return partialIdx;
  }
  return -1;
}

function isRowEmpty(row: Row): boolean {
  return row.every((cell) => cell === null || cell === undefined || String(cell).trim() === '');
}

type DetectedSheetKind = 'meetings' | 'members' | 'topics' | 'recommendations' | 'unknown';

function detectSheetKind(sheetName: string, headers: string[]): DetectedSheetKind {
  const nameNorm = normalizeArabicText(sheetName);
  const headerStr = headers.map(normalizeArabicText).join(' | ');

  if (
    nameNorm.includes('موضوع') ||
    nameNorm.includes('بنود') ||
    nameNorm.includes('topics')
  ) {
    return 'topics';
  }
  if (
    nameNorm.includes('اعضاء') ||
    nameNorm.includes('عضو') ||
    nameNorm.includes('حضور') ||
    nameNorm.includes('members')
  ) {
    return 'members';
  }
  if (
    nameNorm.includes('توصيات') ||
    nameNorm.includes('recommendations')
  ) {
    return 'recommendations';
  }
  if (
    nameNorm.includes('محاضر') ||
    nameNorm.includes('دعوه') ||
    nameNorm.includes('بيانات') ||
    nameNorm.includes('meetings')
  ) {
    return 'meetings';
  }

  // Fallback: detect by column headers
  if (
    headerStr.includes('الموضوع') &&
    (headerStr.includes('القسم') ||
      headerStr.includes('التصنيف') ||
      headerStr.includes('الاجراءات') ||
      headerStr.includes('المعوقات'))
  ) {
    return 'topics';
  }
  if (headerStr.includes('اسم العضو')) {
    return 'members';
  }
  if (headerStr.includes('التوصيه') && !headerStr.includes('الموضوع')) {
    return 'recommendations';
  }
  if (
    headerStr.includes('رقم الاجتماع') ||
    headerStr.includes('تاريخ الاجتماع') ||
    headerStr.includes('المكان')
  ) {
    return 'meetings';
  }

  return 'unknown';
}

function headerCell(value: string): CellObject {
  return {
    value,
    fontWeight: 'bold',
    textColor: '#FFFFFF',
    backgroundColor: '#0F766E',
    align: 'center',
    alignVertical: 'center',
    wrap: true,
    borderColor: '#0D9488',
  };
}

function sampleCell(value: string, align: 'right' | 'center' = 'right'): CellObject {
  return {
    value,
    textColor: '#0F172A',
    backgroundColor: '#F0FDFA',
    align,
    alignVertical: 'center',
    wrap: true,
    borderColor: '#CBD5E1',
  };
}

export async function downloadMinutesExcelTemplate(
  activeCommitteeName = 'لجنة الجودة والتطوير المؤسسي',
): Promise<void> {
  const sheets: WriteSheet<Blob>[] = [
    {
      sheet: 'بيانات_المحاضر',
      rightToLeft: true,
      columns: [
        { width: 28 },
        { width: 18 },
        { width: 22 },
        { width: 16 },
        { width: 22 },
        { width: 24 },
        { width: 22 },
        { width: 22 },
        { width: 22 },
        { width: 36 },
      ],
      data: [
        [
          headerCell('اسم اللجنة'),
          headerCell('الشهر (YYYY-MM)'),
          headerCell('رقم الاجتماع'),
          headerCell('تاريخ الاجتماع'),
          headerCell('الوقت'),
          headerCell('المكان'),
          headerCell('رئيس اللجنة'),
          headerCell('مقرر اللجنة'),
          headerCell('جهة الاعتماد'),
          headerCell('البنود الإضافية (مفصولة بـ |)'),
        ],
        [
          sampleCell(activeCommitteeName),
          sampleCell('2026-10', 'center'),
          sampleCell('رقم ١٠ لعام ٢٠٢٦', 'center'),
          sampleCell('2026-10-15', 'center'),
          sampleCell('الساعة العاشرة صباحاً', 'center'),
          sampleCell('قاعة الاجتماعات الرئيسية'),
          sampleCell('أ. خالد بن عبدالله المنصور'),
          sampleCell('أ. سارة فهد العتيبي'),
          sampleCell('مدير عام المستشفى'),
          sampleCell('مناقشة مؤشرات الأداء | مناقشة التقرير الشهري | ما يستجد من أعمال'),
        ],
      ],
    },
    {
      sheet: 'الأعضاء',
      rightToLeft: true,
      columns: [
        { width: 28 },
        { width: 20 },
        { width: 24 },
        { width: 26 },
        { width: 18 },
        { width: 14 },
        { width: 22 },
      ],
      data: [
        [
          headerCell('اسم اللجنة'),
          headerCell('الشهر (YYYY-MM)'),
          headerCell('اسم العضو'),
          headerCell('الوظيفة / القسم'),
          headerCell('الصفة'),
          headerCell('الحضور'),
          headerCell('التوقيع / ملاحظات'),
        ],
        [
          sampleCell(activeCommitteeName),
          sampleCell('2026-10', 'center'),
          sampleCell('أ. خالد بن عبدالله المنصور'),
          sampleCell('مدير إدارة الجودة'),
          sampleCell('رئيس اللجنة', 'center'),
          sampleCell('حاضر', 'center'),
          sampleCell(''),
        ],
        [
          sampleCell(activeCommitteeName),
          sampleCell('2026-10', 'center'),
          sampleCell('أ. سارة فهد العتيبي'),
          sampleCell('منسق الجودة وسلامة المرضى'),
          sampleCell('مقرر اللجنة', 'center'),
          sampleCell('حاضر', 'center'),
          sampleCell(''),
        ],
      ],
    },
    {
      sheet: 'الموضوعات',
      rightToLeft: true,
      columns: [
        { width: 28 },
        { width: 18 },
        { width: 22 },
        { width: 34 },
        { width: 36 },
        { width: 22 },
        { width: 22 },
        { width: 16 },
        { width: 24 },
      ],
      data: [
        [
          headerCell('اسم اللجنة'),
          headerCell('الشهر (YYYY-MM)'),
          headerCell('القسم'),
          headerCell('الموضوع'),
          headerCell('الإجراءات / التوصيات'),
          headerCell('المسؤول عن التنفيذ'),
          headerCell('مسؤول متابعة التنفيذ'),
          headerCell('الإطار الزمني'),
          headerCell('المعوقات'),
        ],
        [
          sampleCell(activeCommitteeName),
          sampleCell('2026-10', 'center'),
          sampleCell('ما تم إنجازه', 'center'),
          sampleCell('تحديث سياسات سلامة المرضى'),
          sampleCell('تم اعتماد النسخة المحدثة وتعميمها على جميع الأقسام'),
          sampleCell('إدارة الجودة'),
          sampleCell('مقرر اللجنة'),
          sampleCell('منجز', 'center'),
          sampleCell('لا يوجد'),
        ],
        [
          sampleCell(activeCommitteeName),
          sampleCell('2026-10', 'center'),
          sampleCell('ما لم يتم إنجازه', 'center'),
          sampleCell('استكمال تدريب الطاقم التمريضي الجديد'),
          sampleCell('جدولة دورتين إضافيتين خلال الشهر القادم'),
          sampleCell('إدارة التمريض'),
          sampleCell('وحدة التدريب'),
          sampleCell('أسبوعان', 'center'),
          sampleCell('تعارض المناوبات'),
        ],
        [
          sampleCell(activeCommitteeName),
          sampleCell('2026-10', 'center'),
          sampleCell('موضوعات الشهر', 'center'),
          sampleCell('مراجعة مؤشرات الأداء للربع الرابع'),
          sampleCell('رفع تقرير تحليلي مفصل ومقارنته بالمستهدفات'),
          sampleCell('وحدة المؤشرات'),
          sampleCell('رئيس اللجنة'),
          sampleCell('مستمر', 'center'),
          sampleCell(''),
        ],
      ],
    },
    {
      sheet: 'التوصيات_الختامية',
      rightToLeft: true,
      columns: [{ width: 28 }, { width: 18 }, { width: 58 }],
      data: [
        [
          headerCell('اسم اللجنة'),
          headerCell('الشهر (YYYY-MM)'),
          headerCell('التوصية'),
        ],
        [
          sampleCell(activeCommitteeName),
          sampleCell('2026-10', 'center'),
          sampleCell('اعتماد خطة التدريب الشهري ومتابعة نسب الالتزام أسبوعياً.'),
        ],
      ],
    },
  ];

  await writeXlsxFile(sheets, {
    fontFamily: 'Calibri',
    fontSize: 11,
  }).toFile('قالب_استيراد_محاضر_اللجان.xlsx');
}

export async function parseMinutesExcelFile(
  file: File,
  existingCommittees: Committee[],
  defaultCommitteeId: string,
): Promise<ExcelImportPreview> {
  const sheets = await readXlsxFile(file);
  const defaultCommittee =
    existingCommittees.find((c) => c.id === defaultCommitteeId) ?? existingCommittees[0];
  const defaultCommitteeName = defaultCommittee?.name ?? 'اللجنة النشطة';

  const findCommitteeMatch = (rawName: string): { name: string; id: string | null } => {
    const cleaned = rawName.trim();
    if (!cleaned) {
      return { name: defaultCommitteeName, id: defaultCommittee?.id ?? null };
    }
    const norm = normalizeArabicText(cleaned);
    const exact = existingCommittees.find(
      (c) => normalizeArabicText(c.name) === norm,
    );
    if (exact) return { name: exact.name, id: exact.id };
    return { name: cleaned, id: null };
  };

  const draftsMap = new Map<string, ParsedMinuteDraft>();
  const globalMembersByCommittee = new Map<string, CommitteeMember[]>();
  const warnings: string[] = [];
  const sheetsRead: string[] = [];

  const getOrCreateDraft = (committeeRaw: string, monthKey: string): ParsedMinuteDraft => {
    const normalizedMonth = monthKey.trim();
    const match = findCommitteeMatch(committeeRaw);
    const commKey = match.id ? `id:${match.id}` : `name:${normalizeArabicText(match.name)}`;
    const draftKey = `${commKey}::${normalizedMonth}`;

    const existing = draftsMap.get(draftKey);
    if (existing) return existing;

    const fresh: ParsedMinuteDraft = {
      key: draftKey,
      committeeName: match.name,
      matchedCommitteeId: match.id,
      monthKey: normalizedMonth,
      invitation: {},
      members: [],
      accomplishedTopics: [],
      notAccomplishedTopics: [],
      currentTopics: [],
      monthlyRecommendations: [],
    };
    draftsMap.set(draftKey, fresh);
    return fresh;
  };

  for (const sheet of sheets) {
    const nonEmptyRows = sheet.data.filter((r) => !isRowEmpty(r));
    if (nonEmptyRows.length < 2) continue;

    const headerRow = nonEmptyRows[0].map(cellToString);
    const kind = detectSheetKind(sheet.sheet, headerRow);
    if (kind === 'unknown') {
      warnings.push(
        `تم تخطي الورقة «${sheet.sheet}» لعدم تطابق أعمدتها مع هيكل القالب.`,
      );
      continue;
    }

    sheetsRead.push(sheet.sheet);

    const colCommittee = findColumnIndex(headerRow, ['اسم اللجنة', 'اللجنة', 'committee']);
    const colMonth = findColumnIndex(headerRow, [
      'الشهر (YYYY-MM)',
      'الشهر',
      'month',
      'monthKey',
    ]);

    if (kind === 'meetings') {
      const colMeetingNum = findColumnIndex(headerRow, ['رقم الاجتماع', 'رقم المحضر']);
      const colDate = findColumnIndex(headerRow, ['تاريخ الاجتماع', 'التاريخ', 'date']);
      const colTime = findColumnIndex(headerRow, ['الوقت', 'الساعة', 'time']);
      const colLocation = findColumnIndex(headerRow, ['المكان', 'القاعة', 'location']);
      const colChair = findColumnIndex(headerRow, ['رئيس اللجنة', 'الرئيس']);
      const colSecretary = findColumnIndex(headerRow, ['مقرر اللجنة', 'المقرر']);
      const colApprover = findColumnIndex(headerRow, ['جهة الاعتماد', 'المعتمد']);
      const colExtra = findColumnIndex(headerRow, ['البنود الإضافية', 'بنود اضافية']);

      for (let i = 1; i < nonEmptyRows.length; i++) {
        const row = nonEmptyRows[i];
        const commRaw = colCommittee >= 0 ? cellToString(row[colCommittee]) : '';
        const dateIso = colDate >= 0 ? parseIsoDateFromCell(row[colDate]) : '';
        const monthFromCell = colMonth >= 0 ? parseMonthKeyFromCell(row[colMonth]) : null;
        const monthKey = monthFromCell ?? (dateIso ? dateIso.slice(0, 7) : null);

        if (!monthKey) {
          warnings.push(
            `ورقة «${sheet.sheet}» صف ${i + 1}: لم يتم التعرف على الشهر (مثال: 2026-10) — تم تخطي الصف.`,
          );
          continue;
        }

        const draft = getOrCreateDraft(commRaw, monthKey);
        if (colMeetingNum >= 0 && cellToString(row[colMeetingNum])) {
          draft.invitation.meetingNumber = cellToString(row[colMeetingNum]);
        }
        if (dateIso) {
          draft.invitation.date = dateIso;
        }
        if (colTime >= 0 && cellToString(row[colTime])) {
          draft.invitation.timeText = cellToString(row[colTime]);
        }
        if (colLocation >= 0 && cellToString(row[colLocation])) {
          draft.invitation.location = cellToString(row[colLocation]);
        }
        if (colChair >= 0 && cellToString(row[colChair])) {
          draft.invitation.chairperson = cellToString(row[colChair]);
        }
        if (colSecretary >= 0 && cellToString(row[colSecretary])) {
          draft.invitation.secretary = cellToString(row[colSecretary]);
        }
        if (colApprover >= 0 && cellToString(row[colApprover])) {
          draft.invitation.approverTitle = cellToString(row[colApprover]);
        }
        if (colExtra >= 0 && cellToString(row[colExtra])) {
          const splitItems = cellToString(row[colExtra])
            .split(/[|\n؛;]/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (splitItems.length > 0) {
            draft.invitation.extraAgendaItems = splitItems;
          }
        }
      }
    } else if (kind === 'members') {
      const colName = findColumnIndex(headerRow, ['اسم العضو', 'الاسم', 'العضو', 'name']);
      const colDept = findColumnIndex(headerRow, ['الوظيفة / القسم', 'الوظيفة', 'القسم', 'الإدارة']);
      const colRole = findColumnIndex(headerRow, ['الصفة', 'الدور', 'role']);
      const colAttendance = findColumnIndex(headerRow, ['الحضور', 'حالة الحضور', 'attendance']);
      const colNotes = findColumnIndex(headerRow, ['التوقيع / ملاحظات', 'التوقيع', 'ملاحظات']);

      for (let i = 1; i < nonEmptyRows.length; i++) {
        const row = nonEmptyRows[i];
        const memberName = colName >= 0 ? cellToString(row[colName]) : '';
        if (!memberName) continue;

        const commRaw = colCommittee >= 0 ? cellToString(row[colCommittee]) : '';
        const monthKey = colMonth >= 0 ? parseMonthKeyFromCell(row[colMonth]) : null;
        const memberObj: CommitteeMember = {
          id: generateId('mem'),
          name: memberName,
          department: colDept >= 0 ? cellToString(row[colDept]) : '',
          role: colRole >= 0 && cellToString(row[colRole]) ? cellToString(row[colRole]) : 'عضو',
          attendance:
            colAttendance >= 0
              ? parseAttendanceStatus(cellToString(row[colAttendance]))
              : 'present',
          notes: colNotes >= 0 ? cellToString(row[colNotes]) : '',
        };

        if (monthKey) {
          const draft = getOrCreateDraft(commRaw, monthKey);
          draft.members.push(memberObj);
        } else {
          // If month is left blank in Members sheet, apply these members to all imported months of this committee
          const match = findCommitteeMatch(commRaw);
          const commKey = match.id ? `id:${match.id}` : `name:${normalizeArabicText(match.name)}`;
          const list = globalMembersByCommittee.get(commKey) ?? [];
          list.push(memberObj);
          globalMembersByCommittee.set(commKey, list);
        }
      }
    } else if (kind === 'topics') {
      const colCategory = findColumnIndex(headerRow, ['القسم', 'التصنيف', 'الحالة', 'النوع', 'category']);
      const colTopic = findColumnIndex(headerRow, ['الموضوع', 'البند', 'عنوان الموضوع', 'topic']);
      const colActions = findColumnIndex(headerRow, [
        'الإجراءات / التوصيات',
        'الإجراءات',
        'التوصيات',
        'القرار',
      ]);
      const colExec = findColumnIndex(headerRow, ['المسؤول عن التنفيذ', 'مسؤول التنفيذ', 'جهة التنفيذ']);
      const colFollow = findColumnIndex(headerRow, ['مسؤول متابعة التنفيذ', 'المتابعة', 'مسؤول المتابعة']);
      const colTimeframe = findColumnIndex(headerRow, ['الإطار الزمني', 'المدة', 'الوقت المحدد']);
      const colObstacles = findColumnIndex(headerRow, ['المعوقات', 'التحديات', 'ملاحظات']);

      for (let i = 1; i < nonEmptyRows.length; i++) {
        const row = nonEmptyRows[i];
        const topicText = colTopic >= 0 ? cellToString(row[colTopic]) : '';
        if (!topicText) continue;

        const commRaw = colCommittee >= 0 ? cellToString(row[colCommittee]) : '';
        const monthKey = colMonth >= 0 ? parseMonthKeyFromCell(row[colMonth]) : null;
        if (!monthKey) {
          warnings.push(
            `ورقة «${sheet.sheet}» صف ${i + 1}: لم يتم تحديد الشهر للموضوع «${topicText.slice(0, 30)}» — تم تخطيه.`,
          );
          continue;
        }

        const rawCat = colCategory >= 0 ? cellToString(row[colCategory]) : '';
        const { category, matched } = parseTopicCategory(rawCat);
        if (rawCat && !matched) {
          warnings.push(
            `ورقة «${sheet.sheet}» صف ${i + 1}: قسم غير معروف «${rawCat}» — تم إدراجه ضمن «موضوعات الشهر».`,
          );
        }

        const item: TopicItem = {
          id: generateId('top'),
          topic: topicText,
          recommendations:
            colActions >= 0 && cellToString(row[colActions])
              ? cellToString(row[colActions])
              : '—',
          executionOwner:
            colExec >= 0 && cellToString(row[colExec]) ? cellToString(row[colExec]) : '—',
          followupOwner:
            colFollow >= 0 && cellToString(row[colFollow])
              ? cellToString(row[colFollow])
              : '—',
          timeframe:
            colTimeframe >= 0 && cellToString(row[colTimeframe])
              ? cellToString(row[colTimeframe])
              : 'مستمر',
          obstacles: colObstacles >= 0 ? cellToString(row[colObstacles]) : '',
        };

        const draft = getOrCreateDraft(commRaw, monthKey);
        if (category === 'accomplished') {
          draft.accomplishedTopics.push(item);
        } else if (category === 'not_accomplished') {
          draft.notAccomplishedTopics.push(item);
        } else {
          draft.currentTopics.push(item);
        }
      }
    } else if (kind === 'recommendations') {
      const colRec = findColumnIndex(headerRow, ['التوصية', 'التوصيات', 'نص التوصية', 'recommendation']);
      for (let i = 1; i < nonEmptyRows.length; i++) {
        const row = nonEmptyRows[i];
        const recText = colRec >= 0 ? cellToString(row[colRec]) : '';
        if (!recText) continue;

        const commRaw = colCommittee >= 0 ? cellToString(row[colCommittee]) : '';
        const monthKey = colMonth >= 0 ? parseMonthKeyFromCell(row[colMonth]) : null;
        if (!monthKey) {
          warnings.push(
            `ورقة «${sheet.sheet}» صف ${i + 1}: لم يتم تحديد الشهر للتوصية — تم تخطي الصف.`,
          );
          continue;
        }

        const draft = getOrCreateDraft(commRaw, monthKey);
        draft.monthlyRecommendations.push(recText);
      }
    }
  }

  // Attach committee-wide members (rows where Month was left blank) to drafts that have no month-specific members
  // and deduplicate topics within each draft so duplicate Excel rows never create duplicate minute items.
  for (const draft of draftsMap.values()) {
    const commKey = draft.matchedCommitteeId
      ? `id:${draft.matchedCommitteeId}`
      : `name:${normalizeArabicText(draft.committeeName)}`;
    const sharedMembers = globalMembersByCommittee.get(commKey);
    if (sharedMembers && sharedMembers.length > 0 && draft.members.length === 0) {
      draft.members = sharedMembers.map((m) => ({ ...m, id: generateId('mem') }));
    }
    draft.accomplishedTopics = deduplicateTopicList(draft.accomplishedTopics).unique;
    draft.notAccomplishedTopics = deduplicateTopicList(draft.notAccomplishedTopics).unique;
    draft.currentTopics = deduplicateTopicList(draft.currentTopics).unique;
  }

  const entries = Array.from(draftsMap.values()).sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey),
  );

  return {
    fileName: file.name,
    sheetsRead,
    entries,
    warnings,
  };
}

function mergeUniqueTopics(existing: TopicItem[], incoming: TopicItem[]): TopicItem[] {
  const seen = new Set(existing.map((t) => normalizeArabicText(t.topic)));
  const result = [...existing];
  for (const item of incoming) {
    const key = normalizeArabicText(item.topic);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(item);
    }
  }
  return result;
}

function mergeUniqueMembers(
  existing: CommitteeMember[],
  incoming: CommitteeMember[],
): CommitteeMember[] {
  const seen = new Set(existing.map((m) => normalizeArabicText(m.name)));
  const result = [...existing];
  for (const m of incoming) {
    const key = normalizeArabicText(m.name);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(m);
    }
  }
  return result;
}

function mergeUniqueRecommendations(existing: string[], incoming: string[]): string[] {
  const seen = new Set(existing.map((r) => normalizeArabicText(r)));
  const result = [...existing];
  for (const rec of incoming) {
    const key = normalizeArabicText(rec);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(rec);
    }
  }
  return result;
}

export function applyExcelImportToState(params: {
  preview: ExcelImportPreview;
  existingCommittees: Committee[];
  existingMinutes: MonthlyMinute[];
  activeCommitteeId: string;
  forceActiveCommittee: boolean;
  mergeMode: ExcelImportMergeMode;
}): ApplyExcelImportResult {
  const {
    preview,
    existingCommittees,
    existingMinutes,
    activeCommitteeId,
    forceActiveCommittee,
    mergeMode,
  } = params;

  const nextCommittees = [...existingCommittees];
  const nextMinutes = [...existingMinutes];
  const affectedCommitteeMap = new Map<string, Committee>();
  const affectedMinuteMap = new Map<string, MonthlyMinute>();

  let createdCommitteesCount = 0;
  let createdMinutesCount = 0;
  let updatedMinutesCount = 0;

  const activeCommittee =
    nextCommittees.find((c) => c.id === activeCommitteeId) ?? nextCommittees[0];

  const resolveOrCreateCommittee = (draft: ParsedMinuteDraft): Committee => {
    if (forceActiveCommittee && activeCommittee) {
      return activeCommittee;
    }

    if (draft.matchedCommitteeId) {
      const found = nextCommittees.find((c) => c.id === draft.matchedCommitteeId);
      if (found) return found;
    }

    const normName = normalizeArabicText(draft.committeeName);
    const byName = nextCommittees.find((c) => normalizeArabicText(c.name) === normName);
    if (byName) return byName;

    const baseCommittee: Committee = {
      id: generateId('comm'),
      name: draft.committeeName,
      organization: activeCommittee?.organization || 'الإدارة العامة',
      description: '',
      createdAt: new Date().toISOString(),
    };
    const fullCommittee: Committee = {
      ...baseCommittee,
      settings: buildDefaultCommitteeSettings(baseCommittee),
    };
    nextCommittees.push(fullCommittee);
    affectedCommitteeMap.set(fullCommittee.id, fullCommittee);
    createdCommitteesCount += 1;
    return fullCommittee;
  };

  // Process chronologically (oldest first) so newly created minutes can inherit prior members cleanly if needed
  const sortedDrafts = [...preview.entries].sort((a, b) =>
    a.monthKey.localeCompare(b.monthKey),
  );

  for (const draft of sortedDrafts) {
    const committee = resolveOrCreateCommittee(draft);
    const existingIdx = nextMinutes.findIndex(
      (m) => m.committeeId === committee.id && m.monthKey === draft.monthKey,
    );

    const nowIso = new Date().toISOString();

    if (existingIdx === -1) {
      const fresh = createEmptyMinute(committee, draft.monthKey, null);
      const mergedInvitation: MeetingInvitation = {
        ...fresh.invitation,
        ...draft.invitation,
      };
      const builtMinute: MonthlyMinute = {
        ...fresh,
        invitation: mergedInvitation,
        members: draft.members.length > 0 ? draft.members : fresh.members,
        accomplishedTopics: draft.accomplishedTopics,
        notAccomplishedTopics: draft.notAccomplishedTopics,
        currentTopics: draft.currentTopics,
        monthlyRecommendations: draft.monthlyRecommendations,
        updatedAt: nowIso,
      };
      nextMinutes.push(builtMinute);
      affectedMinuteMap.set(builtMinute.id, builtMinute);
      createdMinutesCount += 1;
    } else {
      const prev = nextMinutes[existingIdx];
      const mergedInvitation: MeetingInvitation = {
        ...prev.invitation,
        ...draft.invitation,
      };

      const nextMinute: MonthlyMinute =
        mergeMode === 'replace'
          ? {
              ...prev,
              invitation: mergedInvitation,
              members: draft.members.length > 0 ? draft.members : prev.members,
              accomplishedTopics:
                draft.accomplishedTopics.length > 0
                  ? draft.accomplishedTopics
                  : prev.accomplishedTopics,
              notAccomplishedTopics:
                draft.notAccomplishedTopics.length > 0
                  ? draft.notAccomplishedTopics
                  : prev.notAccomplishedTopics,
              currentTopics:
                draft.currentTopics.length > 0
                  ? draft.currentTopics
                  : prev.currentTopics,
              monthlyRecommendations:
                draft.monthlyRecommendations.length > 0
                  ? draft.monthlyRecommendations
                  : prev.monthlyRecommendations,
              updatedAt: nowIso,
            }
          : {
              ...prev,
              invitation: mergedInvitation,
              members: mergeUniqueMembers(prev.members, draft.members),
              accomplishedTopics: mergeUniqueTopics(
                prev.accomplishedTopics,
                draft.accomplishedTopics,
              ),
              notAccomplishedTopics: mergeUniqueTopics(
                prev.notAccomplishedTopics,
                draft.notAccomplishedTopics,
              ),
              currentTopics: mergeUniqueTopics(prev.currentTopics, draft.currentTopics),
              monthlyRecommendations: mergeUniqueRecommendations(
                prev.monthlyRecommendations ?? [],
                draft.monthlyRecommendations,
              ),
              updatedAt: nowIso,
            };

      nextMinutes[existingIdx] = nextMinute;
      affectedMinuteMap.set(nextMinute.id, nextMinute);
      updatedMinutesCount += 1;
    }
  }

  const affectedMinutes = Array.from(affectedMinuteMap.values());
  const latestAffected = [...affectedMinutes].sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey),
  )[0];

  return {
    nextCommittees,
    nextMinutes,
    affectedCommittees: Array.from(affectedCommitteeMap.values()),
    affectedMinutes,
    createdCommitteesCount,
    createdMinutesCount,
    updatedMinutesCount,
    focusCommitteeId: latestAffected?.committeeId ?? activeCommitteeId,
    focusMonthKey: latestAffected?.monthKey ?? '2026-12',
  };
}
