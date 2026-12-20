import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Plus,
  Calendar,
  Building2,
  Download,
  Upload,
  X,
  Trash2,
  ShieldCheck,
  Pencil,
  GripVertical,
  Pin,
  PanelRightClose,
  PanelLeftClose,
  FileSpreadsheet,
} from 'lucide-react';
import { Committee, MinuteSummary } from '../types/minutes';
import { ARABIC_MONTHS, formatMonthKeyArabic } from '../utils/months';

interface SidebarProps {
  committees: Committee[];
  selectedCommitteeId: string;
  minuteSummaries: MinuteSummary[];
  selectedMonthKey: string;
  mobileOpen: boolean;
  desktopCollapsed: boolean;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  onSelectCommittee: (committeeId: string) => void;
  onAddCommittee: (name: string, organization: string, description: string) => void;
  onUpdateCommittee: (
    committeeId: string,
    name: string,
    organization: string,
    description: string,
  ) => void;
  onDeleteCommittee: (committeeId: string) => void;
  onSelectMonth: (monthKey: string) => void;
  onDeleteMonth: (minuteId: string) => void;
  onOpenExcelImport: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
}

type SidebarMode = 'docked' | 'floating';
type DockSide = 'right' | 'left';

interface SidebarLayoutPrefs {
  mode: SidebarMode;
  dockSide: DockSide;
  width: number;
  x: number;
  y: number;
}

const YEAR_OPTIONS = ['2025', '2026', '2027', '2028'];
const SIDEBAR_PREFS_KEY = 'committee_sidebar_layout_v1';
const MIN_SIDEBAR_WIDTH = 248;
const MAX_SIDEBAR_WIDTH = 420;
const DEFAULT_SIDEBAR_WIDTH = 288;
const EDGE_SNAP_THRESHOLD = 28;

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), Math.max(min, max));
}

function loadSidebarPrefs(): SidebarLayoutPrefs {
  if (typeof window === 'undefined') {
    return { mode: 'docked', dockSide: 'right', width: DEFAULT_SIDEBAR_WIDTH, x: 16, y: 72 };
  }
  try {
    const raw = window.localStorage.getItem(SIDEBAR_PREFS_KEY);
    if (!raw) {
      return { mode: 'docked', dockSide: 'right', width: DEFAULT_SIDEBAR_WIDTH, x: 16, y: 72 };
    }
    const parsed = JSON.parse(raw) as Partial<SidebarLayoutPrefs>;
    const mode: SidebarMode = parsed.mode === 'floating' ? 'floating' : 'docked';
    const dockSide: DockSide = parsed.dockSide === 'left' ? 'left' : 'right';
    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width)
        ? clamp(parsed.width, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
        : DEFAULT_SIDEBAR_WIDTH;
    const x =
      typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? parsed.x : 16;
    const y =
      typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? parsed.y : 72;
    return { mode, dockSide, width, x, y };
  } catch {
    return { mode: 'docked', dockSide: 'right', width: DEFAULT_SIDEBAR_WIDTH, x: 16, y: 72 };
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  committees,
  selectedCommitteeId,
  minuteSummaries,
  selectedMonthKey,
  mobileOpen,
  desktopCollapsed,
  onCloseMobile,
  onCollapseDesktop,
  onSelectCommittee,
  onAddCommittee,
  onUpdateCommittee,
  onDeleteCommittee,
  onSelectMonth,
  onDeleteMonth,
  onOpenExcelImport,
  onExportBackup,
  onImportBackup,
}) => {
  const [selectedYear, selectedMonth] = selectedMonthKey.split('-');
  const [pickerYear, setPickerYear] = useState(selectedYear || '2026');
  const [pickerMonth, setPickerMonth] = useState(selectedMonth || '12');

  const [committeeModalMode, setCommitteeModalMode] = useState<'add' | 'edit' | null>(null);
  const [newName, setNewName] = useState('');
  const [newOrg, setNewOrg] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteCommittee, setConfirmDeleteCommittee] = useState(false);

  const [layout, setLayout] = useState<SidebarLayoutPrefs>(loadSidebarPrefs);
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [snapPreview, setSnapPreview] = useState<DockSide | null>(null);
  const snapPreviewRef = useRef<DockSide | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  const panelRef = useRef<HTMLDivElement | null>(null);
  const desktopAsideRef = useRef<HTMLElement | null>(null);

  const dragSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    offsetX: number;
    offsetY: number;
    panelWidth: number;
    panelHeight: number;
    startedFloating: boolean;
    moved: boolean;
  } | null>(null);

  const resizeSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startWidth: number;
    edge: 'left' | 'right';
  } | null>(null);

  const activeCommittee =
    committees.find((c) => c.id === selectedCommitteeId) ?? committees[0];

  useEffect(() => {
    setConfirmDeleteCommittee(false);
  }, [selectedCommitteeId]);

  const getEffectiveWidth = useCallback(
    (requestedWidth: number, desktopFlag: boolean) => {
      if (typeof window === 'undefined') return requestedWidth;
      if (desktopFlag) {
        return clamp(requestedWidth, MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 40));
      }
      return Math.min(Math.round(window.innerWidth * 0.85), 310);
    },
    [],
  );

  const clampFloatingCoords = useCallback(
    (x: number, y: number, panelW: number, panelH = 140) => {
      if (typeof window === 'undefined') return { x, y };
      const maxX = Math.max(8, window.innerWidth - panelW - 8);
      const maxY = Math.max(8, window.innerHeight - Math.min(panelH, 160));
      return {
        x: clamp(x, 8, maxX),
        y: clamp(y, 8, maxY),
      };
    },
    [],
  );

  // Persist layout preference in localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_PREFS_KEY, JSON.stringify(layout));
    } catch {
      // Ignore storage quota issues
    }
  }, [layout]);

  // Keep viewport breakpoint & floating bounds synchronized on window resize/orientation change
  useEffect(() => {
    const handleResize = () => {
      const desktopNow = window.innerWidth >= 1024;
      setIsDesktop(desktopNow);
      setLayout((prev) => {
        const effW = getEffectiveWidth(prev.width, desktopNow);
        const clamped = clampFloatingCoords(prev.x, prev.y, effW);
        if (clamped.x === prev.x && clamped.y === prev.y) return prev;
        return { ...prev, x: clamped.x, y: clamped.y };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [clampFloatingCoords, getEffectiveWidth]);

  // Apply dynamic CSS custom properties without JSX inline style props
  useLayoutEffect(() => {
    const effW = getEffectiveWidth(layout.width, isDesktop);
    const clamped = clampFloatingCoords(layout.x, layout.y, effW);
    if (panelRef.current) {
      panelRef.current.style.setProperty('--sidebar-x', `${Math.round(clamped.x)}px`);
      panelRef.current.style.setProperty('--sidebar-y', `${Math.round(clamped.y)}px`);
      panelRef.current.style.setProperty('--sidebar-w', `${Math.round(effW)}px`);
    }
    if (desktopAsideRef.current) {
      desktopAsideRef.current.style.setProperty('--sidebar-w', `${Math.round(effW)}px`);
    }
  }, [layout, isDesktop, mobileOpen, desktopCollapsed, clampFloatingCoords, getEffectiveWidth]);

  // Drag-to-move handlers using window listeners so switching docked <-> floating never breaks the gesture
  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;

    const panelEl = panelRef.current;
    if (!panelEl) return;
    const rect = panelEl.getBoundingClientRect();

    dragSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      panelWidth: rect.width,
      panelHeight: rect.height,
      startedFloating: layout.mode === 'floating',
      moved: false,
    };

    const onWindowPointerMove = (moveEvt: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== moveEvt.pointerId) return;

      const dx = moveEvt.clientX - session.startClientX;
      const dy = moveEvt.clientY - session.startClientY;

      if (!session.moved && Math.hypot(dx, dy) < 6) {
        return;
      }

      if (!session.moved) {
        session.moved = true;
        setIsDragging(true);
      }

      const rawX = moveEvt.clientX - session.offsetX;
      const rawY = moveEvt.clientY - session.offsetY;
      const clamped = clampFloatingCoords(rawX, rawY, session.panelWidth, session.panelHeight);

      const nearLeft = rawX <= EDGE_SNAP_THRESHOLD;
      const nearRight = rawX + session.panelWidth >= window.innerWidth - EDGE_SNAP_THRESHOLD;
      const nextSnap: DockSide | null = nearRight ? 'right' : nearLeft ? 'left' : null;
      snapPreviewRef.current = nextSnap;
      setSnapPreview(nextSnap);

      setLayout((prev) => ({
        ...prev,
        mode: 'floating',
        x: clamped.x,
        y: clamped.y,
      }));
    };

    const onWindowPointerEnd = (endEvt: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== endEvt.pointerId) return;

      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);

      const wasMoved = session.moved;
      const targetSide = snapPreviewRef.current;
      dragSessionRef.current = null;
      snapPreviewRef.current = null;
      setIsDragging(false);
      setSnapPreview(null);

      if (wasMoved && targetSide) {
        setLayout((prev) => ({
          ...prev,
          mode: 'docked',
          dockSide: targetSide,
        }));
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerEnd);
    window.addEventListener('pointercancel', onWindowPointerEnd);
  };

  // Width resize handlers using window listeners (desktop docked or floating)
  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    edge: 'left' | 'right',
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();

    resizeSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startWidth: getEffectiveWidth(layout.width, isDesktop),
      edge,
    };
    setIsResizing(true);

    const onWindowResizeMove = (moveEvt: PointerEvent) => {
      const session = resizeSessionRef.current;
      if (!session || session.pointerId !== moveEvt.pointerId) return;

      const deltaX = moveEvt.clientX - session.startClientX;
      const rawWidth =
        session.edge === 'left'
          ? session.startWidth - deltaX
          : session.startWidth + deltaX;
      const nextWidth = clamp(
        rawWidth,
        MIN_SIDEBAR_WIDTH,
        Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 40),
      );
      setLayout((prev) => ({ ...prev, width: nextWidth }));
    };

    const onWindowResizeEnd = (endEvt: PointerEvent) => {
      const session = resizeSessionRef.current;
      if (!session || session.pointerId !== endEvt.pointerId) return;
      window.removeEventListener('pointermove', onWindowResizeMove);
      window.removeEventListener('pointerup', onWindowResizeEnd);
      window.removeEventListener('pointercancel', onWindowResizeEnd);
      resizeSessionRef.current = null;
      setIsResizing(false);
    };

    window.addEventListener('pointermove', onWindowResizeMove);
    window.addEventListener('pointerup', onWindowResizeEnd);
    window.addEventListener('pointercancel', onWindowResizeEnd);
  };

  const handleDockToggle = () => {
    setLayout((prev) => ({
      ...prev,
      mode: 'docked',
    }));
  };

  const handleCloseAction = () => {
    if (isDesktop) {
      onCollapseDesktop();
    } else {
      onCloseMobile();
    }
  };

  const sortedMinutes = [...minuteSummaries].sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey),
  );

  const handleOpenChosenMonth = (e: React.FormEvent) => {
    e.preventDefault();
    const key = `${pickerYear}-${pickerMonth}`;
    onSelectMonth(key);
    if (!isDesktop && layout.mode === 'docked') {
      onCloseMobile();
    }
  };

  const openAddCommitteeModal = () => {
    setConfirmDeleteCommittee(false);
    setNewName('');
    setNewOrg('');
    setNewDesc('');
    setCommitteeModalMode('add');
  };

  const openEditCommitteeModal = () => {
    if (!activeCommittee) return;
    setConfirmDeleteCommittee(false);
    setNewName(activeCommittee.name);
    setNewOrg(activeCommittee.organization);
    setNewDesc(activeCommittee.description);
    setCommitteeModalMode('edit');
  };

  const handleSubmitCommittee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    if (committeeModalMode === 'edit' && activeCommittee) {
      onUpdateCommittee(
        activeCommittee.id,
        newName.trim(),
        newOrg.trim(),
        newDesc.trim(),
      );
    } else {
      onAddCommittee(newName.trim(), newOrg.trim(), newDesc.trim());
    }
    setNewName('');
    setNewOrg('');
    setNewDesc('');
    setCommitteeModalMode(null);
  };

  const isVisible = isDesktop ? !desktopCollapsed : mobileOpen;
  const isFloating = layout.mode === 'floating';
  const resizeEdge: 'left' | 'right' =
    isFloating || layout.dockSide === 'right' ? 'left' : 'right';

  const panelBorderClass = isFloating
    ? 'rounded-2xl border border-[#CBD5E1] shadow-[0_18px_48px_rgba(15,23,42,0.18)] max-h-[calc(100dvh-20px)]'
    : layout.dockSide === 'right'
      ? 'h-full border-l border-[#E2E8F0]'
      : 'h-full border-r border-[#E2E8F0]';

  const sidebarPanel = (
    <div
      ref={panelRef}
      className={`relative flex flex-col bg-white select-none overflow-hidden ${panelBorderClass} ${
        isFloating
          ? 'sidebar-floating-panel fixed z-50'
          : 'sidebar-docked-width'
      } ${isDragging ? 'ring-2 ring-[#0D9488]/40 opacity-95' : ''}`}
    >
      {/* Draggable Brand Header (grab anywhere to move sidebar freely) */}
      <div
        onPointerDown={handleDragPointerDown}
        title="اسحب لتحريك القائمة الجانبية بحرية أو تثبيتها يميناً أو يساراً"
        className={`px-3.5 sm:px-4 h-14 lg:h-16 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0 touch-none transition-colors ${
          isDragging
            ? 'cursor-grabbing bg-[#F0FDFA]'
            : 'cursor-grab hover:bg-[#F8FAFC]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="text-slate-400 hover:text-[#0D9488] shrink-0 flex items-center"
            aria-hidden="true"
          >
            <GripVertical className="w-4 h-4" />
          </span>
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#0D9488] text-white flex items-center justify-center shrink-0 shadow-[0_1px_3px_rgba(13,148,136,0.28)]">
            <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <span className="block text-sm sm:text-base font-bold text-slate-900 whitespace-nowrap truncate leading-tight">
              محاضر اللجان
            </span>
            <span className="block text-[10px] font-medium text-slate-400 whitespace-nowrap truncate leading-tight">
              اسحب للتحريك بحرية
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isFloating && (
            <button
              type="button"
              onClick={handleDockToggle}
              title="تثبيت القائمة في الجانب"
              aria-label="تثبيت القائمة في الجانب"
              className="w-8 h-8 inline-flex items-center justify-center text-[#0D9488] bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 rounded-xl transition-colors cursor-pointer"
            >
              <Pin className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleCloseAction}
            title={isDesktop ? 'إخفاء القائمة الجانبية' : 'إغلاق القائمة'}
            aria-label={isDesktop ? 'إخفاء القائمة الجانبية' : 'إغلاق القائمة'}
            className="w-8 h-8 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            {isDesktop && !isFloating ? (
              layout.dockSide === 'right' ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )
            ) : (
              <X className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Unified Free-Scrolling Sidebar Body (scrolls smoothly on touch & desktop) */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
        {/* Committee Switcher */}
        <div className="p-4 border-b border-[#E2E8F0] space-y-2.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="committee-select"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600"
            >
              <Building2 className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
              <span>اللجنة النشطة</span>
            </label>
            <button
              type="button"
              onClick={openAddCommitteeModal}
              className="group inline-flex items-center gap-1 text-xs font-semibold text-[#0D9488] hover:text-[#0F766E] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 nav-icon-interactive" aria-hidden="true" />
              <span>لجنة جديدة</span>
            </button>
          </div>

          <select
            id="committee-select"
            value={selectedCommitteeId}
            onChange={(e) => {
              setConfirmDeleteCommittee(false);
              onSelectCommittee(e.target.value);
            }}
            className="w-full px-3 py-2 text-sm font-semibold text-slate-900 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488] transition-colors"
          >
            {committees.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {activeCommittee && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={openEditCommitteeModal}
                className="group flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white hover:text-[#0D9488] hover:border-[#0D9488]/40 border border-[#E2E8F0] rounded-xl transition-colors cursor-pointer"
              >
                <Pencil
                  className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0D9488] nav-icon-interactive"
                  aria-hidden="true"
                />
                <span>تعديل اللجنة</span>
              </button>

              {committees.length > 1 && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCommittee((prev) => !prev)}
                  className={`group flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold border rounded-xl transition-colors cursor-pointer ${
                    confirmDeleteCommittee
                      ? 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]'
                      : 'text-slate-600 bg-white hover:text-[#EF4444] hover:border-[#FECACA] hover:bg-[#FEF2F2]/60 border-[#E2E8F0]'
                  }`}
                >
                  <Trash2
                    className="w-3.5 h-3.5 nav-icon-interactive"
                    aria-hidden="true"
                  />
                  <span>حذف اللجنة</span>
                </button>
              )}
            </div>
          )}

          {confirmDeleteCommittee && activeCommittee && committees.length > 1 && (
            <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
              <p className="text-[11px] font-semibold text-[#B91C1C] leading-relaxed">
                حذف «{activeCommittee.name}» وجميع محاضرها نهائياً؟
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteCommittee(activeCommittee.id);
                    setConfirmDeleteCommittee(false);
                  }}
                  className="flex-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#EF4444] hover:bg-red-600 rounded-lg transition-colors cursor-pointer"
                >
                  تأكيد الحذف
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCommittee(false)}
                  className="flex-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-[#E2E8F0] rounded-lg transition-colors cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Quick Month Jump / Create */}
        <form
          onSubmit={handleOpenChosenMonth}
          className="p-4 border-b border-[#E2E8F0] space-y-2.5 bg-[#F8FAFC]/80"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Calendar className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
            <span>اختيار أو إنشاء محضر شهر</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="الشهر"
              value={pickerMonth}
              onChange={(e) => setPickerMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:border-[#0D9488]"
            >
              {ARABIC_MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <select
              aria-label="السنة"
              value={pickerYear}
              onChange={(e) => setPickerYear(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-metric font-medium text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:border-[#0D9488]"
            >
              {YEAR_OPTIONS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            className="w-full px-3 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl transition-colors cursor-pointer shadow-[0_1px_2px_rgba(13,148,136,0.2)]"
          >
            فتح المحضر وسحب موضوعات السابق
          </button>
        </form>

        {/* Saved Monthly Minutes List */}
        <div className="p-3 space-y-1.5">
          <div className="px-2.5 py-1 text-xs font-semibold text-slate-500 flex items-center justify-between">
            <span>سجل محاضر الأشهر</span>
            <span className="font-metric text-slate-700 bg-[#F1F5F9] px-2 py-0.5 rounded-full text-[11px]">
              {sortedMinutes.length}
            </span>
          </div>

          {sortedMinutes.map((min) => {
            const isActive = min.monthKey === selectedMonthKey;
            const isConfirming = confirmDeleteId === min.id;

            return (
              <div
                key={min.id}
                className={`group rounded-xl border transition-all duration-200 ${
                  isActive
                    ? 'bg-[#0D9488]/[0.07] border-[#0D9488]/25'
                    : 'bg-transparent border-transparent hover:bg-[#F8FAFC] hover:border-[#E2E8F0]'
                }`}
              >
                <div className="flex items-start justify-between gap-1.5 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMonth(min.monthKey);
                      const [y, m] = min.monthKey.split('-');
                      if (y) setPickerYear(y);
                      if (m) setPickerMonth(m);
                      if (!isDesktop && layout.mode === 'docked') {
                        onCloseMobile();
                      }
                    }}
                    className="flex-1 text-right min-w-0 cursor-pointer"
                  >
                    <div
                      className={`text-sm font-bold truncate ${
                        isActive ? 'text-[#0F766E]' : 'text-slate-900'
                      }`}
                    >
                      {formatMonthKeyArabic(min.monthKey)}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 font-metric">
                      <span>{min.topicsCount} بند</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{min.meetingNumber}</span>
                    </div>
                  </button>

                  {sortedMinutes.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteId(isConfirming ? null : min.id)
                      }
                      title="حذف المحضر"
                      className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 p-1.5 text-slate-400 hover:text-[#EF4444] hover:bg-[#FEE2E2]/60 rounded-lg transition-all cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4 lg:w-3.5 lg:h-3.5" />
                    </button>
                  )}
                </div>

                {isConfirming && (
                  <div className="px-3 pb-2.5 flex items-center justify-between gap-2 text-[11px] border-t border-[#E2E8F0] pt-2">
                    <span className="text-[#B91C1C] font-semibold">حذف هذا المحضر؟</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteMonth(min.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2.5 py-0.5 bg-[#EF4444] hover:bg-red-600 text-white font-semibold rounded-lg cursor-pointer"
                      >
                        تأكيد
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-0.5 bg-slate-200 text-slate-700 font-medium rounded-lg cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Excel Import & Local Backup Footer */}
      <div className="p-3 pb-safe border-t border-[#E2E8F0] space-y-2 bg-[#F8FAFC]/60 shrink-0">
        <button
          type="button"
          onClick={() => {
            onOpenExcelImport();
            if (!isDesktop) onCloseMobile();
          }}
          className="group w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 border border-[#99F6E4] rounded-xl transition-colors whitespace-nowrap cursor-pointer"
        >
          <FileSpreadsheet
            className="w-4 h-4 text-[#0D9488] nav-icon-interactive"
            aria-hidden="true"
          />
          <span>استيراد محاضر من Excel</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onExportBackup}
            className="group flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:text-[#0D9488] hover:border-[#0D9488]/40 border border-[#E2E8F0] rounded-xl transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500 group-hover:text-[#0D9488] nav-icon-interactive" aria-hidden="true" />
            <span>نسخة احتياطية</span>
          </button>

          <label className="group flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:text-[#0D9488] hover:border-[#0D9488]/40 border border-[#E2E8F0] rounded-xl transition-colors whitespace-nowrap cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-slate-500 group-hover:text-[#0D9488] nav-icon-interactive" aria-hidden="true" />
            <span>استعادة</span>
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportBackup(file);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>
      </div>

      {/* Desktop Width Resize Handle */}
      {isDesktop && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="تغيير عرض القائمة الجانبية"
          onPointerDown={(e) => handleResizePointerDown(e, resizeEdge)}
          className={`absolute top-0 bottom-0 w-2 z-20 cursor-col-resize touch-none transition-colors ${
            resizeEdge === 'left' ? 'left-0' : 'right-0'
          } ${isResizing ? 'bg-[#0D9488]/40' : 'hover:bg-[#0D9488]/25'}`}
        />
      )}
    </div>
  );

  return (
    <>
      {/* Snap-to-Edge Visual Guide while dragging near right or left edge */}
      {isDragging && snapPreview && (
        <div
          aria-hidden="true"
          className={`no-print fixed top-2 bottom-2 w-2.5 z-50 rounded-full bg-[#0D9488]/65 pointer-events-none transition-opacity ${
            snapPreview === 'right' ? 'right-1.5' : 'left-1.5'
          }`}
        />
      )}

      {/* Docked Desktop Sidebar (Right or Left edge via flex order in RTL) */}
      {isDesktop && isVisible && !isFloating && (
        <aside
          ref={desktopAsideRef}
          className={`no-print sidebar-docked-width shrink-0 h-screen sticky top-0 ${
            layout.dockSide === 'right' ? 'order-first' : 'order-last'
          }`}
        >
          {sidebarPanel}
        </aside>
      )}

      {/* Docked Mobile Slide-Over Drawer (Right or Left edge) */}
      {!isDesktop && isVisible && !isFloating && (
        <div
          className={`no-print fixed inset-0 z-50 flex ${
            layout.dockSide === 'right' ? 'flex-row' : 'flex-row-reverse'
          }`}
        >
          <div className="relative z-10 h-full shadow-2xl">{sidebarPanel}</div>
          <div
            className="flex-1 bg-slate-950/40 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Freely Floating Sidebar Panel (Mobile & Desktop) */}
      {isVisible && isFloating && (
        <div className="no-print">{sidebarPanel}</div>
      )}

      {/* Add / Edit Committee Modal (Bottom-sheet on mobile, dialog on desktop) */}
      {committeeModalMode && (
        <div
          className="no-print fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/40 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="committee-modal-title"
        >
          <div className="w-full sm:max-w-md max-h-[90dvh] flex flex-col bg-white border border-[#E2E8F0] rounded-t-3xl sm:rounded-2xl shadow-xl overflow-hidden pb-safe sm:pb-0">
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300" aria-hidden="true" />
            </div>
            <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
              <h3 id="committee-modal-title" className="text-base font-bold text-slate-900">
                {committeeModalMode === 'edit' ? 'تعديل بيانات اللجنة' : 'إضافة لجنة جديدة'}
              </h3>
              <button
                type="button"
                onClick={() => setCommitteeModalMode(null)}
                className="w-9 h-9 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitCommittee} className="p-5 sm:p-6 space-y-4 overflow-y-auto">
              <div>
                <label
                  htmlFor="comm-name"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  اسم اللجنة <span className="text-[#EF4444]">*</span>
                </label>
                <input
                  id="comm-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="مثال: لجنة الجودة والتطوير المؤسسي"
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
                />
              </div>

              <div>
                <label
                  htmlFor="comm-org"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  الإدارة / الجهة التابعة لها
                </label>
                <input
                  id="comm-org"
                  type="text"
                  value={newOrg}
                  onChange={(e) => setNewOrg(e.target.value)}
                  placeholder="مثال: الإدارة العامة للجودة وسلامة المرضى"
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
                />
              </div>

              <div>
                <label
                  htmlFor="comm-desc"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  نبذة عن اختصاص اللجنة (اختياري)
                </label>
                <textarea
                  id="comm-desc"
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="مهام اللجنة الدورية..."
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-[#E2E8F0] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20 focus:border-[#0D9488]"
                />
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCommitteeModalMode(null)}
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-xl cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl cursor-pointer"
                >
                  {committeeModalMode === 'edit' ? 'حفظ التعديلات' : 'إنشاء اللجنة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
