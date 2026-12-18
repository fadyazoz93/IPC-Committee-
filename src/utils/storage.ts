import { createSeedData } from '../data/seedData';
import {
  AppDataState,
  Committee,
  CommitteeSettings,
  MonthlyMinute,
  TopicItem,
} from '../types/minutes';
import {
  formatMeetingNumberArabic,
  formatMonthKeyArabic,
  getDefaultExtraAgendaItems,
} from './months';

const STORAGE_KEY = 'arabic_committee_minutes_v1';

export function resolvePageTitleTemplate(
  template: string,
  params: { meetingNumberPlain: string; monthYearPlain: string },
): string {
  return template
    .replace(/\{رقم_الاجتماع\}/g, params.meetingNumberPlain)
    .replace(/\{الشهر\}/g, params.monthYearPlain);
}

export function buildDefaultCommitteeSettings(
  committee: Committee,
  latestMinute?: MonthlyMinute,
): CommitteeSettings {
  const existing = committee.settings;
  return {
    headerLines:
      existing?.headerLines ??
      committee.organization ??
      'الإدارة العامة للجان والاجتماعات',
    rightLogoUrl: existing?.rightLogoUrl ?? '',
    leftLogoUrl: existing?.leftLogoUrl ?? '',
    agendaPageTitle: existing?.agendaPageTitle ?? `جدول أعمال ${committee.name}`,
    attendancePageTitle:
      existing?.attendancePageTitle ?? `حضور اجتماع ${committee.name}`,
    meetingPageTitle:
      existing?.meetingPageTitle ??
      `اجتماع ${committee.name} رقم ({رقم_الاجتماع}) لشهر {الشهر}`,
    followupPageTitle: existing?.followupPageTitle ?? '',
    recommendationsHeading:
      existing?.recommendationsHeading ?? 'توصيات الاجتماع الشهري',
    chairpersonTitle: existing?.chairpersonTitle ?? 'رئيس اللجنة',
    chairpersonName:
      existing?.chairpersonName ?? latestMinute?.invitation.chairperson ?? '',
    chairpersonSignatureUrl: existing?.chairpersonSignatureUrl ?? '',
    chairpersonSignatureText: existing?.chairpersonSignatureText ?? '',
    secretaryTitle: existing?.secretaryTitle ?? 'مقرر اللجنة',
    secretaryName:
      existing?.secretaryName ?? latestMinute?.invitation.secretary ?? '',
    secretarySignatureUrl: existing?.secretarySignatureUrl ?? '',
    secretarySignatureText: existing?.secretarySignatureText ?? '',
    approverTitle:
      existing?.approverTitle ??
      latestMinute?.invitation.approverTitle ??
      'مدير عام المستشفى',
    approverName: existing?.approverName ?? '',
    approverSignatureUrl: existing?.approverSignatureUrl ?? '',
    approverSignatureText: existing?.approverSignatureText ?? '',
    meetingWeekday:
      typeof existing?.meetingWeekday === 'number' ? existing.meetingWeekday : null,
    meetingWeekOrdinal: existing?.meetingWeekOrdinal ?? 'first',
  };
}

export function loadAppData(): AppDataState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedData();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw) as Partial<AppDataState>;
    if (
      !parsed ||
      !Array.isArray(parsed.committees) ||
      !Array.isArray(parsed.minutes) ||
      parsed.committees.length === 0
    ) {
      const seed = createSeedData();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }

    const normalizedMinutes: MonthlyMinute[] = parsed.minutes.map((m) => {
      const legacyNumPattern = /^\d{1,2}\/\d{4}$/;
      const normalizedMeetingNumber =
        !m.invitation?.meetingNumber ||
        legacyNumPattern.test(m.invitation.meetingNumber.trim())
          ? formatMeetingNumberArabic(m.monthKey)
          : m.invitation.meetingNumber;

      const normalizeTopics = (list: unknown): TopicItem[] =>
        Array.isArray(list)
          ? (list as TopicItem[]).map((t) => ({
              ...t,
              timeframe: t.timeframe || 'مستمر',
            }))
          : [];

      return {
        ...m,
        invitation: {
          ...m.invitation,
          meetingNumber: normalizedMeetingNumber,
          timeText: m.invitation?.timeText || 'الساعة العاشرة صباحاً',
          approverTitle: m.invitation?.approverTitle || 'مدير عام المستشفى',
          extraAgendaItems: Array.isArray(m.invitation?.extraAgendaItems)
            ? m.invitation.extraAgendaItems
            : getDefaultExtraAgendaItems(m.monthKey),
        },
        accomplishedTopics: normalizeTopics(m.accomplishedTopics),
        notAccomplishedTopics: normalizeTopics(m.notAccomplishedTopics),
        currentTopics: normalizeTopics(m.currentTopics),
        monthlyRecommendations: Array.isArray(m.monthlyRecommendations)
          ? m.monthlyRecommendations
          : [],
        members: Array.isArray(m.members) ? m.members : [],
        skippedPreviousTopicIds: Array.isArray(m.skippedPreviousTopicIds)
          ? m.skippedPreviousTopicIds
          : [],
      };
    });

    const normalizedCommittees: Committee[] = parsed.committees.map((c) => {
      const latestForComm = normalizedMinutes
        .filter((m) => m.committeeId === c.id)
        .sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0];
      return {
        ...c,
        settings: buildDefaultCommitteeSettings(c, latestForComm),
      };
    });

    return {
      committees: normalizedCommittees,
      minutes: normalizedMinutes,
    };
  } catch {
    return createSeedData();
  }
}

export function saveAppData(data: AppDataState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function exportAppBackupJson(data: AppDataState): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `committee-minutes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: string): string {
  const safe = (value ?? '').replace(/"/g, '""');
  return `"${safe}"`;
}

export function exportMinuteTopicsCsv(minute: MonthlyMinute, committeeName: string): void {
  const header = [
    'القسم',
    'م',
    'الموضوع',
    'الإجراءات',
    'المسؤول عن التنفيذ',
    'مسؤول متابعة التنفيذ',
    'الإطار الزمني',
    'المعوقات',
  ];

  const pushRows = (sectionLabel: string, items: TopicItem[], rows: string[][]) => {
    items.forEach((item, idx) => {
      rows.push([
        sectionLabel,
        String(idx + 1),
        item.topic,
        item.recommendations,
        item.executionOwner,
        item.followupOwner,
        item.timeframe || 'مستمر',
        item.obstacles,
      ]);
    });
  };

  const rows: string[][] = [header];
  pushRows('ما تم إنجازه من الاجتماع السابق', minute.accomplishedTopics, rows);
  pushRows('ما لم يتم إنجازه من الاجتماع السابق', minute.notAccomplishedTopics, rows);
  pushRows('موضوعات الاجتماع الحالي', minute.currentTopics, rows);

  // Prepend UTF-8 BOM so Microsoft Excel displays Arabic text properly
  const csvContent = '\uFEFF' + rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `محضر-${committeeName}-${formatMonthKeyArabic(minute.monthKey)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export interface ArchivedTopicExportRow {
  committeeName: string;
  monthLabel: string;
  categoryLabel: string;
  item: TopicItem;
}

export function exportSelectedTopicsCsv(selectedRows: ArchivedTopicExportRow[]): void {
  const header = [
    'م',
    'اللجنة',
    'الشهر',
    'التصنيف',
    'الموضوع',
    'الإجراءات',
    'المسؤول عن التنفيذ',
    'مسؤول متابعة التنفيذ',
    'الإطار الزمني',
    'المعوقات',
  ];

  const rows: string[][] = [header];
  selectedRows.forEach((entry, idx) => {
    rows.push([
      String(idx + 1),
      entry.committeeName,
      entry.monthLabel,
      entry.categoryLabel,
      entry.item.topic,
      entry.item.recommendations,
      entry.item.executionOwner,
      entry.item.followupOwner,
      entry.item.timeframe || 'مستمر',
      entry.item.obstacles,
    ]);
  });

  const csvContent = '\uFEFF' + rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `موضوعات-مختارة-من-الأرشيف-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
