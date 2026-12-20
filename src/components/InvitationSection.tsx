import React, { useState } from 'react';
import {
  Plus,
  Trash2,
  RotateCcw,
  Download,
  Printer,
} from 'lucide-react';
import {
  Committee,
  MeetingInvitation,
  MonthlyMinute,
  PreviousMonthCandidate,
} from '../types/minutes';
import {
  calculateScheduledMeetingDate,
  formatArabicDate,
  formatMeetingNumberArabic,
  formatSlashDate,
  getArabicMonthNameOnly,
  getArabicWeekday,
  getDefaultExtraAgendaItems,
} from '../utils/months';
import { buildDefaultCommitteeSettings } from '../utils/storage';
import { DriveImage } from '../utils/driveImage';
import { downloadStandaloneInvitationPng } from '../utils/exportInvitation';
import { AgendaSheetTable } from './AgendaSheetTable';
import { PreviousMonthReview } from './PreviousMonthReview';

interface InvitationSectionProps {
  committee: Committee;
  minute: MonthlyMinute;
  previousMinute: MonthlyMinute | null;
  isExactPreviousMonth: boolean;
  previousCandidates: PreviousMonthCandidate[];
  onChangeInvitation: (updated: MeetingInvitation) => void;
  onClassifyCandidate: (
    candidate: PreviousMonthCandidate,
    target: 'accomplished' | 'not_accomplished' | 'skipped' | 'pending',
    overrides?: { recommendations?: string; obstacles?: string },
  ) => void;
  onQuickAddCurrentTopic: (topicTitle: string) => void;
  onSelectMonth: (monthKey: string) => void;
  onNotify?: (message: string) => void;
}

export const InvitationSection: React.FC<InvitationSectionProps> = ({
  committee,
  minute,
  previousMinute,
  isExactPreviousMonth,
  previousCandidates,
  onChangeInvitation,
  onClassifyCandidate,
  onQuickAddCurrentTopic,
  onSelectMonth,
  onNotify,
}) => {
  const { invitation, monthKey } = minute;
  const [quickTopicTitle, setQuickTopicTitle] = useState('');
  const [newExtraAgenda, setNewExtraAgenda] = useState('');
  const [includeSubItemsInExport, setIncludeSubItemsInExport] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);

  const settings = buildDefaultCommitteeSettings(committee, minute);
  const headerText = settings.headerLines.trim();
  const cleanCommitteeName = committee.name.trim();
  const showCommitteeInHeader =
    cleanCommitteeName.length > 0 && !headerText.includes(cleanCommitteeName);
  const hasRightLogo = settings.rightLogoUrl.trim().length > 0;
  const hasLeftLogo = settings.leftLogoUrl.trim().length > 0;
  const hasAnyLogo = hasRightLogo || hasLeftLogo;
  const showHeader = Boolean(headerText || cleanCommitteeName || hasAnyLogo);
  const chairpersonTitle = settings.chairpersonTitle.trim() || 'رئيس اللجنة';
  const chairpersonName =
    settings.chairpersonName.trim() || minute.invitation.chairperson || '';

  const autoMeetingNumber = formatMeetingNumberArabic(monthKey);
  const scheduledDate = calculateScheduledMeetingDate(
    monthKey,
    committee.settings?.meetingWeekday,
    committee.settings?.meetingWeekOrdinal,
  );
  const monthNameOnly = getArabicMonthNameOnly(monthKey);
  const weekday = getArabicWeekday(invitation.date);
  const formattedDate = formatArabicDate(invitation.date);

  const extraAgendaItems =
    Array.isArray(invitation.extraAgendaItems) && invitation.extraAgendaItems.length > 0
      ? invitation.extraAgendaItems
      : getDefaultExtraAgendaItems(monthKey);

  const updateField = <K extends keyof MeetingInvitation>(
    key: K,
    value: MeetingInvitation[K],
  ) => {
    onChangeInvitation({
      ...invitation,
      [key]: value,
    });
  };

  const handleUpdateExtraItem = (index: number, value: string) => {
    const next = [...extraAgendaItems];
    next[index] = value;
    updateField('extraAgendaItems', next);
  };

  const handleRemoveExtraItem = (index: number) => {
    const next = extraAgendaItems.filter((_, i) => i !== index);
    updateField('extraAgendaItems', next);
  };

  const handleAddExtraItem = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newExtraAgenda.trim();
    if (!trimmed) return;
    updateField('extraAgendaItems', [...extraAgendaItems, trimmed]);
    setNewExtraAgenda('');
  };

  const handleResetDefaultExtraItems = () => {
    updateField('extraAgendaItems', getDefaultExtraAgendaItems(monthKey));
  };

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTopicTitle.trim();
    if (!trimmed) return;
    onQuickAddCurrentTopic(trimmed);
    setQuickTopicTitle('');
  };

  const handleDownloadInvitationPng = async () => {
    if (isExportingPng) return;
    setIsExportingPng(true);
    try {
      await downloadStandaloneInvitationPng({
        committee,
        minute,
        previousMonthKey: previousMinute?.monthKey,
        includeSubItems: includeSubItemsInExport,
      });
      onNotify?.('تم تنزيل صورة الدعوة منفردة جاهزة للإرسال');
    } catch {
      onNotify?.('تعذر إنشاء صورة الدعوة، يمكنك استخدام خيار حفظ PDF');
    } finally {
      setIsExportingPng(false);
    }
  };

  const handlePrintStandaloneInvitation = () => {
    window.print();
  };

  return (
    <section
      className="print-section-wrapper space-y-4 sm:space-y-5 print:space-y-0"
      aria-label="الدعوة وجدول أعمال اللجنة"
    >
      {/* Live Official Agenda Table + Standalone Export Actions (Screen Only) */}
      <div className="no-print bento-card p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-[#E2E8F0]">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSubItemsInExport}
              onChange={(e) => setIncludeSubItemsInExport(e.target.checked)}
              className="accent-[#0D9488]"
            />
            <span>تضمين تفاصيل البنود عند تنزيل الدعوة</span>
          </label>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleDownloadInvitationPng()}
              disabled={isExportingPng}
              className="group inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-0 px-3.5 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap cursor-pointer shadow-[0_1px_2px_rgba(13,148,136,0.22)]"
            >
              <Download className="w-3.5 h-3.5 nav-icon-interactive" aria-hidden="true" />
              <span>{isExportingPng ? 'جارٍ التجهيز...' : 'تنزيل الدعوة (صورة)'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintStandaloneInvitation}
              className="group inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-0 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:text-[#0D9488] hover:border-[#0D9488]/40 border border-[#E2E8F0] rounded-xl transition-colors whitespace-nowrap cursor-pointer"
            >
              <Printer
                className="w-3.5 h-3.5 text-slate-500 group-hover:text-[#0D9488] nav-icon-interactive"
                aria-hidden="true"
              />
              <span>حفظ الدعوة PDF</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <AgendaSheetTable
            committee={committee}
            minute={minute}
            previousMonthKey={previousMinute?.monthKey}
            showSelectedSubItems={true}
          />
        </div>
      </div>

      {/* Standalone 1-Page Official Invitation Frame (Printed/Saved as PDF ONLY when printing from Invitation tab) */}
      <div className="hidden print:block print-only-container">
        <article className="print-page bg-white border-[1.5px] border-[#0D9488] border-t-[5px] border-t-[#0F766E] rounded-lg p-4 max-w-[960px] mx-auto text-slate-900 space-y-3">
          {showHeader && (
            <header
              className={`grid items-center gap-3 pb-2 border-b border-[#CCFBF1] ${
                hasAnyLogo
                  ? 'grid-cols-[minmax(90px,auto)_1fr_minmax(90px,auto)]'
                  : 'grid-cols-1'
              }`}
            >
              {hasAnyLogo && (
                <div className="flex justify-start shrink-0">
                  {hasRightLogo && (
                    <DriveImage
                      url={settings.rightLogoUrl}
                      alt="الشعار الأيمن"
                      className="h-12 w-auto max-w-[115px] object-contain"
                    />
                  )}
                </div>
              )}

              <div className="min-w-0 text-center space-y-0.5">
                {headerText && (
                  <div className="whitespace-pre-line text-sm font-bold text-[#0F172A] leading-5">
                    {headerText}
                  </div>
                )}
                {showCommitteeInHeader && (
                  <div className="text-sm font-bold text-[#0F766E] leading-5">
                    {cleanCommitteeName}
                  </div>
                )}
              </div>

              {hasAnyLogo && (
                <div className="flex justify-end shrink-0">
                  {hasLeftLogo && (
                    <DriveImage
                      url={settings.leftLogoUrl}
                      alt="الشعار الأيسر"
                      className="h-12 w-auto max-w-[115px] object-contain"
                    />
                  )}
                </div>
              )}
            </header>
          )}

          <AgendaSheetTable
            committee={committee}
            minute={minute}
            previousMonthKey={previousMinute?.monthKey}
            showSelectedSubItems={includeSubItemsInExport}
          />

          <div className="pt-5 pb-1 flex justify-end pl-6 print-avoid-break">
            <div className="text-center space-y-2 min-w-[190px] pt-3 border-t border-[#E2E8F0]">
              <div className="text-base font-bold text-[#0F766E]">{chairpersonTitle}</div>
              {settings.chairpersonSignatureUrl.trim() ? (
                <div className="py-1 flex justify-center">
                  <DriveImage
                    url={settings.chairpersonSignatureUrl}
                    alt={`توقيع ${chairpersonTitle}`}
                    className="h-12 max-w-[170px] object-contain"
                  />
                </div>
              ) : settings.chairpersonSignatureText.trim() ? (
                <div className="py-1 text-sm font-semibold italic text-slate-800">
                  {settings.chairpersonSignatureText}
                </div>
              ) : (
                <div className="h-8 border-b border-dashed border-[#CBD5E1] w-36 mx-auto" />
              )}
              {chairpersonName && (
                <div className="text-xs font-semibold text-slate-700">
                  {chairpersonName}
                </div>
              )}
            </div>
          </div>
        </article>
      </div>

      {/* Interactive Previous-Month Topics Selection (Feeds items 1 & 2 automatically) */}
      <div className="no-print">
        <PreviousMonthReview
          currentMonthKey={monthKey}
          previousMinute={previousMinute}
          isExactPreviousMonth={isExactPreviousMonth}
          candidates={previousCandidates}
          onClassifyCandidate={onClassifyCandidate}
          onSelectMonth={onSelectMonth}
        />
      </div>

      {/* Editable Agenda Fields: Meeting Number, Date, Time, Location, Agenda Items */}
      <div className="no-print bento-card p-4 sm:p-6 space-y-6">
        <div className="text-sm font-bold text-slate-900 pb-3 border-b border-[#E2E8F0]">
          تعديل بيانات الدعوة وجدول الأعمال
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="inv-number" className="text-xs font-semibold text-slate-700">
                رقم الاجتماع
              </label>
              {invitation.meetingNumber !== autoMeetingNumber && (
                <button
                  type="button"
                  onClick={() => updateField('meetingNumber', autoMeetingNumber)}
                  className="text-[11px] font-semibold text-[#0D9488] hover:underline cursor-pointer"
                >
                  تلقائي ({autoMeetingNumber})
                </button>
              )}
            </div>
            <input
              id="inv-number"
              type="text"
              value={invitation.meetingNumber}
              onChange={(e) => updateField('meetingNumber', e.target.value)}
              placeholder={autoMeetingNumber}
              className="w-full px-3 py-2 text-sm font-semibold text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="inv-date" className="text-xs font-semibold text-slate-700">
                التاريخ
              </label>
              {scheduledDate && invitation.date !== scheduledDate && (
                <button
                  type="button"
                  onClick={() => updateField('date', scheduledDate)}
                  className="text-[11px] font-semibold text-[#0D9488] hover:underline cursor-pointer font-metric"
                >
                  تلقائي ({formatSlashDate(scheduledDate)})
                </button>
              )}
            </div>
            <input
              id="inv-date"
              type="date"
              value={invitation.date}
              onChange={(e) => updateField('date', e.target.value)}
              className="w-full px-3 py-2 text-sm font-metric text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
            />
            {invitation.date && (
              <p className="mt-1 text-[11px] text-slate-500">
                {weekday ? `${weekday} · ` : ''}
                {formattedDate}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="inv-time-text"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              الوقت
            </label>
            <input
              id="inv-time-text"
              type="text"
              value={invitation.timeText ?? ''}
              onChange={(e) => updateField('timeText', e.target.value)}
              placeholder="الساعة العاشرة صباحاً"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
            />
          </div>

          <div>
            <label
              htmlFor="inv-location"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              المكان
            </label>
            <input
              id="inv-location"
              type="text"
              value={invitation.location}
              onChange={(e) => updateField('location', e.target.value)}
              placeholder="قاعة الاجتماعات"
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
            />
          </div>
        </div>

        {/* Quick Add Current Month Topic (Item 3) */}
        <div className="pt-4 border-t border-[#E2E8F0] space-y-2.5">
          <div className="text-xs font-semibold text-slate-800">
            إضافة موضوع جديد ضمن البند (3. موضوعات اجتماع شهر {monthNameOnly})
          </div>
          <form onSubmit={handleQuickAddSubmit} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={quickTopicTitle}
              onChange={(e) => setQuickTopicTitle(e.target.value)}
              placeholder="اكتب موضوعاً جديداً ليُضاف في جدول الأعمال وفي جدول موضوعات الاجتماع الحالي..."
              className="flex-1 px-3.5 py-2 text-sm text-slate-900 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-0 px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>إضافة موضوع للاجتماع</span>
            </button>
          </form>
        </div>

        {/* Editable Extra Standard Agenda Items (Items 4, 5, 6...) */}
        <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-800">
                البنود الإضافية الثابتة في جدول الأعمال (بنود 4، 5، 6...)
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                مثل مناقشة مؤشرات الأداء ومناقشة التقرير الشهري وما يستجد من أعمال.
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetDefaultExtraItems}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-[#0D9488] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>استعادة البنود الافتراضية للشهر</span>
            </button>
          </div>

          <div className="space-y-2">
            {extraAgendaItems.map((itemText, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <span className="w-7 text-center font-metric text-xs font-bold text-slate-500 shrink-0">
                  {idx + 4}.
                </span>
                <input
                  type="text"
                  value={itemText}
                  onChange={(e) => handleUpdateExtraItem(idx, e.target.value)}
                  className="flex-1 px-3 py-2 text-sm text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveExtraItem(idx)}
                  title="حذف البند"
                  className="p-2 text-slate-400 hover:text-[#EF4444] hover:bg-[#FEE2E2]/50 rounded-xl transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddExtraItem} className="flex flex-col sm:flex-row gap-2 pt-1">
            <input
              type="text"
              value={newExtraAgenda}
              onChange={(e) => setNewExtraAgenda(e.target.value)}
              placeholder="إضافة بند إضافي جديد في جدول الأعمال..."
              className="flex-1 px-3.5 py-2 text-xs text-slate-900 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl focus:outline-none focus:bg-white focus:border-[#0D9488]"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 min-h-[42px] sm:min-h-0 px-3.5 py-2 text-xs font-semibold text-[#0D9488] bg-[#0D9488]/10 hover:bg-[#0D9488]/15 rounded-xl whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>إضافة بند</span>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
};
