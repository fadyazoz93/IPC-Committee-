import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Download,
  Upload,
  X,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { Committee, MonthlyMinute } from '../types/minutes';
import { formatMonthKeyArabic } from '../utils/months';
import {
  downloadMinutesExcelTemplate,
  ExcelImportMergeMode,
  ExcelImportPreview,
  parseMinutesExcelFile,
} from '../utils/excelMinutes';

interface ExcelImportModalProps {
  open: boolean;
  committees: Committee[];
  minutes: MonthlyMinute[];
  activeCommittee: Committee;
  onClose: () => void;
  onConfirmImport: (
    preview: ExcelImportPreview,
    options: {
      forceActiveCommittee: boolean;
      mergeMode: ExcelImportMergeMode;
    },
  ) => void;
  onNotify: (msg: string) => void;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  open,
  committees,
  minutes,
  activeCommittee,
  onClose,
  onConfirmImport,
  onNotify,
}) => {
  const [preview, setPreview] = useState<ExcelImportPreview | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [forceActiveCommittee, setForceActiveCommittee] = useState(false);
  const [mergeMode, setMergeMode] = useState<ExcelImportMergeMode>('merge');

  const existingKeys = useMemo(() => {
    const set = new Set<string>();
    for (const m of minutes) {
      set.add(`${m.committeeId}::${m.monthKey}`);
    }
    return set;
  }, [minutes]);

  const hasOtherCommittees = useMemo(() => {
    if (!preview) return false;
    return preview.entries.some(
      (e) => e.matchedCommitteeId !== activeCommittee.id,
    );
  }, [preview, activeCommittee.id]);

  if (!open) return null;

  const handleClose = () => {
    setPreview(null);
    setErrorMsg(null);
    setIsParsing(false);
    onClose();
  };

  const handleDownloadTemplate = async () => {
    if (isDownloadingTemplate) return;
    setIsDownloadingTemplate(true);
    try {
      await downloadMinutesExcelTemplate(activeCommittee.name);
      onNotify('تم تحميل قالب Excel الجاهز بنجاح');
    } catch {
      setErrorMsg('تعذر تحميل قالب Excel، يرجى المحاولة مرة أخرى.');
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  const handleSelectFile = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setIsParsing(true);
    try {
      const parsed = await parseMinutesExcelFile(file, committees, activeCommittee.id);
      if (parsed.entries.length === 0) {
        setErrorMsg(
          'لم يتم العثور على محاضر صالحة في الملف. تأكد من تعبئة عمود الشهر بصيغة مثل 2026-10 باستخدام قالب Excel الجاهز.',
        );
        setPreview(null);
      } else {
        setPreview(parsed);
      }
    } catch {
      setErrorMsg(
        'تعذر قراءة ملف Excel. تأكد أن الملف بصيغة .xlsx غير محمي بكلمة مرور.',
      );
      setPreview(null);
    } finally {
      setIsParsing(false);
    }
  };

  const handleConfirm = () => {
    if (!preview || preview.entries.length === 0) return;
    onConfirmImport(preview, {
      forceActiveCommittee,
      mergeMode,
    });
    handleClose();
  };

  return (
    <div
      className="no-print fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="excel-import-title"
    >
      <div className="w-full sm:max-w-2xl max-h-[92dvh] flex flex-col bg-white border border-[#E2E8F0] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden pb-safe sm:pb-0">
        {/* Mobile grab indicator */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0D9488]/10 text-[#0D9488] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3
                id="excel-import-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                استيراد محاضر اللجان من Excel
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                توزيع تلقائي للدعوة والأعضاء وجداول الموضوعات والتوصيات
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl cursor-pointer shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex items-start gap-2.5 text-xs text-[#B91C1C]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="font-semibold leading-5">{errorMsg}</span>
            </div>
          )}

          {!preview ? (
            <>
              {/* Step 1: Download Template */}
              <div className="p-4 rounded-2xl bg-[#F0FDFA] border border-[#99F6E4]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-[#0F766E]">
                    ١. حمّل قالب Excel المعتمد أولاً
                  </div>
                  <p className="text-xs text-slate-600 leading-5">
                    يحتوي القالب على ٤ أوراق منظمة بالعربية (بيانات المحاضر، الأعضاء، الموضوعات، التوصيات) مع مثال جاهز لتفادي أي أخطاء.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate()}
                  disabled={isDownloadingTemplate}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-0 px-4 py-2.5 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-[0_1px_2px_rgba(13,148,136,0.22)]"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {isDownloadingTemplate ? 'جارٍ التحميل...' : 'تحميل قالب Excel'}
                  </span>
                </button>
              </div>

              {/* Step 2: Upload Filled Excel File */}
              <label className="block p-6 sm:p-8 rounded-2xl border-2 border-dashed border-[#CBD5E1] hover:border-[#0D9488] bg-[#F8FAFC] hover:bg-[#F0FDFA]/40 transition-colors text-center cursor-pointer space-y-2.5">
                <div className="w-12 h-12 rounded-2xl bg-white border border-[#E2E8F0] text-[#0D9488] flex items-center justify-center mx-auto shadow-xs">
                  {isParsing ? (
                    <RefreshCw className="w-5 h-5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="w-5 h-5" aria-hidden="true" />
                  )}
                </div>
                <div className="text-sm font-bold text-slate-900">
                  {isParsing
                    ? 'جارٍ قراءة وتوزيع بيانات الملف...'
                    : '٢. اضغط لاختيار ملف Excel (.xlsx) للمراجعة قبل الحفظ'}
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-5">
                  يمكنك رفع محاضر عدة أشهر وعدة لجان في ملف واحد، وستظهر لك شاشة مراجعة سريعة قبل الاعتماد.
                </p>
                <input
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    void handleSelectFile(file);
                    e.target.value = '';
                  }}
                />
              </label>

              {/* Short Guidance Notes */}
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5 text-[11px] text-slate-600 leading-5">
                <div className="font-bold text-slate-800">ملاحظات لتقليل الأخطاء:</div>
                <ul className="list-disc pr-4 space-y-1">
                  <li>
                    إذا تركت عمود <strong>«اسم اللجنة»</strong> فارغاً سيتم الإسناد تلقائياً إلى اللجنة النشطة حالياً (<strong>{activeCommittee.name}</strong>).
                  </li>
                  <li>
                    في ورقة <strong>«الأعضاء»</strong>، إذا تركت عمود الشهر فارغاً سيتم تطبيق نفس الأعضاء تلقائياً على كل الأشهر المستوردة للجنة.
                  </li>
                  <li>
                    في ورقة <strong>«الموضوعات»</strong>، حدد عمود <strong>«القسم»</strong> بأحد الخيارات: <strong>ما تم إنجازه</strong> أو <strong>ما لم يتم إنجازه</strong> أو <strong>موضوعات الشهر</strong>.
                  </li>
                </ul>
              </div>
            </>
          ) : (
            <>
              {/* Parsed File Summary Banner */}
              <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#065F46]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    تم قراءة الملف «{preview.fileName}» — جاهز لتوزيع{' '}
                    <span className="font-metric">{preview.entries.length}</span>{' '}
                    {preview.entries.length === 1 ? 'محضر' : 'محاضر'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setErrorMsg(null);
                  }}
                  className="text-[11px] font-semibold text-[#0F766E] hover:underline cursor-pointer"
                >
                  اختيار ملف آخر
                </button>
              </div>

              {/* Merge & Target Options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                  <div className="text-[11px] font-bold text-slate-700">
                    عند وجود محضر سابق لنفس الشهر:
                  </div>
                  <div className="flex flex-col gap-1.5 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="excel-merge-mode"
                        checked={mergeMode === 'merge'}
                        onChange={() => setMergeMode('merge')}
                        className="accent-[#0D9488]"
                      />
                      <span className="font-medium text-slate-800">
                        دمج آمن (إضافة بدون مسح الموجود)
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="excel-merge-mode"
                        checked={mergeMode === 'replace'}
                        onChange={() => setMergeMode('replace')}
                        className="accent-[#0D9488]"
                      />
                      <span className="font-medium text-slate-800">
                        استبدال الأقسام المستوردة في المحضر
                      </span>
                    </label>
                  </div>
                </div>

                {hasOtherCommittees && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                    <div className="text-[11px] font-bold text-slate-700">
                      توزيع اللجان:
                    </div>
                    <div className="flex flex-col gap-1.5 text-xs">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="excel-comm-target"
                          checked={!forceActiveCommittee}
                          onChange={() => setForceActiveCommittee(false)}
                          className="accent-[#0D9488]"
                        />
                        <span className="font-medium text-slate-800">
                          حسب أسماء اللجان المذكورة في الملف
                        </span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="excel-comm-target"
                          checked={forceActiveCommittee}
                          onChange={() => setForceActiveCommittee(true)}
                          className="accent-[#0D9488]"
                        />
                        <span className="font-medium text-slate-800">
                          إدراج الكل داخل «{activeCommittee.name}»
                        </span>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Warnings if any */}
              {preview.warnings.length > 0 && (
                <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#B45309]">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>ملاحظات أثناء القراءة ({preview.warnings.length})</span>
                  </div>
                  <ul className="list-disc pr-4 text-[11px] text-[#92400E] space-y-1 max-h-28 overflow-y-auto">
                    {preview.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Preview Cards for Every Parsed Minute */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-700">
                  معاينة التوزيع قبل الحفظ:
                </div>

                {preview.entries.map((entry) => {
                  const targetCommId = forceActiveCommittee
                    ? activeCommittee.id
                    : entry.matchedCommitteeId;
                  const targetCommName = forceActiveCommittee
                    ? activeCommittee.name
                    : entry.committeeName;
                  const isNewCommittee = !forceActiveCommittee && !entry.matchedCommitteeId;
                  const existsMinute = Boolean(
                    targetCommId && existingKeys.has(`${targetCommId}::${entry.monthKey}`),
                  );

                  return (
                    <div
                      key={entry.key}
                      className="p-3.5 rounded-xl bg-white border border-[#E2E8F0] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900">
                            {formatMonthKeyArabic(entry.monthKey)}
                            {entry.invitation.date && (
                              <span className="mr-2 text-[11px] font-metric font-medium text-slate-500">
                                ({entry.invitation.date})
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-600 flex items-center gap-1.5 flex-wrap mt-0.5">
                            <span>{targetCommName}</span>
                            {isNewCommittee && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#0369A1]">
                                لجنة جديدة
                              </span>
                            )}
                          </div>
                        </div>

                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                            existsMinute
                              ? 'bg-[#FEF3C7] text-[#B45309]'
                              : 'bg-[#DCFCE7] text-[#047857]'
                          }`}
                        >
                          {existsMinute
                            ? mergeMode === 'replace'
                              ? 'استبدال محضر موجود'
                              : 'دمج مع محضر موجود'
                            : 'محضر جديد'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-metric text-slate-600 pt-1 border-t border-[#F1F5F9]">
                        <span className="px-2 py-0.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                          الأعضاء: <strong className="text-slate-900">{entry.members.length}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-[#ECFDF5] text-[#065F46]">
                          ما تم إنجازه: <strong>{entry.accomplishedTopics.length}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-[#FEF2F2] text-[#991B1B]">
                          ما لم يتم إنجازه: <strong>{entry.notAccomplishedTopics.length}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-[#E6F7F5] text-[#0F766E]">
                          موضوعات الشهر: <strong>{entry.currentTopics.length}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                          التوصيات:{' '}
                          <strong className="text-slate-900">
                            {entry.monthlyRecommendations.length}
                          </strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC]/80 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[42px] sm:min-h-0 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-xl cursor-pointer"
          >
            إلغاء
          </button>
          {preview && (
            <button
              type="button"
              onClick={handleConfirm}
              className="min-h-[42px] sm:min-h-0 px-5 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl cursor-pointer shadow-[0_1px_2px_rgba(13,148,136,0.22)]"
            >
              اعتماد وتوزيع {preview.entries.length}{' '}
              {preview.entries.length === 1 ? 'محضر' : 'محاضر'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
