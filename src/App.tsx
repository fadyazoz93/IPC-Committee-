import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Menu,
  Printer,
  ChevronRight,
  ChevronLeft,
  FileText,
  Users,
  Table2,
  Eye,
  Settings,
  Archive,
} from 'lucide-react';
import {
  AppDataState,
  Committee,
  CommitteeMember,
  CommitteeSettings,
  MeetingInvitation,
  MinuteSummary,
  MonthlyMinute,
  PreviousMonthCandidate,
  TopicCategory,
  TopicItem,
  WorkspaceSection,
} from './types/minutes';
import {
  buildPreviousMonthCandidates,
  calculateScheduledMeetingDate,
  createEmptyMinute,
  deduplicateMinuteTopics,
  findMinuteDuplicateTopicIds,
  findPreviousMinute,
  formatArabicDate,
  formatMeetingNumberArabic,
  formatMonthKeyArabic,
  generateId,
  getArabicWeekday,
  getNextMonthKey,
  getPreviousMonthKey,
  normalizeTopicTitleKey,
} from './utils/months';
import {
  buildDefaultCommitteeSettings,
  exportAppBackupJson,
  exportMinuteTopicsCsv,
  loadAppData,
  saveAppData,
} from './utils/storage';
import { Sidebar } from './components/Sidebar';
import { InvitationSection } from './components/InvitationSection';
import { MembersSection } from './components/MembersSection';
import { TopicsSection } from './components/TopicsSection';
import { OfficialPrintView } from './components/OfficialPrintView';
import { SettingsSection } from './components/SettingsSection';
import { ArchiveSection } from './components/ArchiveSection';
import { ExcelImportModal } from './components/ExcelImportModal';
import {
  applyExcelImportToState,
  ExcelImportMergeMode,
  ExcelImportPreview,
} from './utils/excelMinutes';
import {
  AnimatedAlertBell,
  AnimatedStatusCheck,
} from './components/MedicalIcons';
import {
  deleteCommitteeFromTurso,
  deleteMinuteFromTurso,
  fetchTursoArchive,
  fetchTursoBootstrap,
  fetchTursoMinutesWindow,
  restoreBackupToTurso,
  saveCommitteeToTurso,
  saveMinuteToTurso,
  StorageBackendMode,
} from './utils/tursoApi';

function minuteToSummary(minute: MonthlyMinute): MinuteSummary {
  return {
    id: minute.id,
    committeeId: minute.committeeId,
    monthKey: minute.monthKey,
    meetingNumber:
      minute.invitation.meetingNumber || formatMeetingNumberArabic(minute.monthKey),
    meetingDate: minute.invitation.date ?? '',
    topicsCount:
      minute.accomplishedTopics.length +
      minute.notAccomplishedTopics.length +
      minute.currentTopics.length,
    membersCount: minute.members.length,
    updatedAt: minute.updatedAt,
  };
}

function mergeMinutesLists(
  existing: MonthlyMinute[],
  incoming: MonthlyMinute[],
): MonthlyMinute[] {
  const byKey = new Map<string, MonthlyMinute>();
  for (const m of existing) {
    byKey.set(`${m.committeeId}::${m.monthKey}`, m);
  }
  for (const m of incoming) {
    byKey.set(`${m.committeeId}::${m.monthKey}`, m);
  }
  return Array.from(byKey.values());
}

function groupSummariesByCommittee(
  summaries: MinuteSummary[],
): Record<string, MinuteSummary[]> {
  const grouped: Record<string, MinuteSummary[]> = {};
  for (const s of summaries) {
    if (!grouped[s.committeeId]) grouped[s.committeeId] = [];
    grouped[s.committeeId].push(s);
  }
  return grouped;
}

export default function App() {
  const initialLocalDataRef = useRef<AppDataState | null>(null);
  if (!initialLocalDataRef.current) {
    initialLocalDataRef.current = loadAppData();
  }
  const initialLocal = initialLocalDataRef.current;

  const [data, setData] = useState<AppDataState>(initialLocal);
  const [storageMode, setStorageMode] = useState<StorageBackendMode>('local');
  const storageModeRef = useRef<StorageBackendMode>('local');

  const [summariesByCommittee, setSummariesByCommittee] = useState<
    Record<string, MinuteSummary[]>
  >(() => groupSummariesByCommittee(initialLocal.minutes.map(minuteToSummary)));
  const [tursoTotalMinutesCount, setTursoTotalMinutesCount] = useState<number | null>(
    null,
  );
  const archiveLoadedRef = useRef(false);
  const loadedCommitteesRef = useRef<Set<string>>(new Set());

  const minuteSyncTimersRef = useRef<Record<string, number>>({});
  const committeeSyncTimersRef = useRef<Record<string, number>>({});

  const [selectedCommitteeId, setSelectedCommitteeId] = useState<string>(
    () => initialLocal.committees[0]?.id ?? '',
  );

  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(() => {
    const firstCommId = initialLocal.committees[0]?.id;
    const latest = initialLocal.minutes
      .filter((m) => m.committeeId === firstCommId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0];
    return latest?.monthKey ?? '2026-12';
  });

  // Invitation is always first
  const [activeSection, setActiveSection] = useState<WorkspaceSection>('invitation');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const [excelImportOpen, setExcelImportOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [alertAcknowledged, setAlertAcknowledged] = useState(false);

  const showToast = (msg: string) => {
    setToastMessage(msg);
  };

  // Persist to localStorage in local mode (or when full Turso archive is cached)
  useEffect(() => {
    if (storageMode === 'local' || archiveLoadedRef.current) {
      saveAppData(data);
    }
  }, [data, storageMode]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    setAlertAcknowledged(false);
  }, [selectedCommitteeId, selectedMonthKey]);

  // Cleanup pending debounce timers on unmount
  useEffect(() => {
    return () => {
      Object.values(minuteSyncTimersRef.current).forEach((t) => window.clearTimeout(t));
      Object.values(committeeSyncTimersRef.current).forEach((t) =>
        window.clearTimeout(t),
      );
    };
  }, []);

  // Low-read Turso Bootstrap on initial mount (reads only committees + latest 2 minutes + covering-index summaries)
  useEffect(() => {
    let cancelled = false;

    const initTurso = async () => {
      try {
        const res = await fetchTursoBootstrap();
        if (cancelled || res.mode !== 'turso') return;

        storageModeRef.current = 'turso';
        setStorageMode('turso');

        const remoteCommittees = res.committees ?? [];
        const remoteMinutes = res.minutes ?? [];
        const remoteSummaries = res.summaries ?? [];

        if (remoteCommittees.length === 0) {
          // Brand-new empty Turso database: seed once atomically from current local data
          const seeded = await restoreBackupToTurso(
            initialLocal.committees,
            initialLocal.minutes,
            true,
          );
          if (cancelled) return;
          if (seeded.applied) {
            archiveLoadedRef.current = true;
            initialLocal.committees.forEach((c) => loadedCommitteesRef.current.add(c.id));
            setTursoTotalMinutesCount(initialLocal.minutes.length);
            return;
          }
          // Another tab seeded concurrently; re-fetch minimal bootstrap
          const retry = await fetchTursoBootstrap();
          if (cancelled || !retry.committees || retry.committees.length === 0) return;
          const retryCommittees = retry.committees.map((c) => {
            const latestForComm = (retry.minutes ?? [])
              .filter((m) => m.committeeId === c.id)
              .sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0];
            return { ...c, settings: buildDefaultCommitteeSettings(c, latestForComm) };
          });
          setData({ committees: retryCommittees, minutes: retry.minutes ?? [] });
          if (retry.activeCommitteeId) {
            loadedCommitteesRef.current.add(retry.activeCommitteeId);
            setSelectedCommitteeId(retry.activeCommitteeId);
            setSummariesByCommittee({
              [retry.activeCommitteeId]: retry.summaries ?? [],
            });
          }
          if (retry.minutes && retry.minutes[0]) {
            setSelectedMonthKey(retry.minutes[0].monthKey);
          }
          setTursoTotalMinutesCount(retry.totalMinutesCount ?? retry.minutes?.length ?? 0);
          return;
        }

        const normalizedCommittees: Committee[] = remoteCommittees.map((c) => {
          const latestForComm = remoteMinutes
            .filter((m) => m.committeeId === c.id)
            .sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0];
          return {
            ...c,
            settings: buildDefaultCommitteeSettings(c, latestForComm),
          };
        });

        const activeCommId = res.activeCommitteeId ?? normalizedCommittees[0].id;
        loadedCommitteesRef.current.add(activeCommId);

        setData({
          committees: normalizedCommittees,
          minutes: remoteMinutes,
        });
        setSummariesByCommittee({
          [activeCommId]: remoteSummaries,
        });
        setTursoTotalMinutesCount(res.totalMinutesCount ?? remoteSummaries.length);
        setSelectedCommitteeId(activeCommId);

        const latestForActive = remoteMinutes
          .filter((m) => m.committeeId === activeCommId)
          .sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0];
        if (latestForActive) {
          setSelectedMonthKey(latestForActive.monthKey);
        }
      } catch {
        // Keep localStorage fallback seamlessly if API is unavailable
      }
    };

    void initTurso();
    return () => {
      cancelled = true;
    };
  }, [initialLocal]);

  // Lazy-load full Archive from Turso ONLY when user opens the Archive tab (cached afterwards)
  useEffect(() => {
    if (
      activeSection !== 'archive' ||
      storageMode !== 'turso' ||
      archiveLoadedRef.current
    ) {
      return;
    }

    let cancelled = false;
    const loadArchive = async () => {
      try {
        const res = await fetchTursoArchive();
        if (cancelled || res.mode !== 'turso') return;
        archiveLoadedRef.current = true;
        setData((prev) => {
          const merged = mergeMinutesLists(prev.minutes, res.minutes);
          const grouped = groupSummariesByCommittee(merged.map(minuteToSummary));
          setSummariesByCommittee(grouped);
          setTursoTotalMinutesCount(merged.length);
          prev.committees.forEach((c) => loadedCommitteesRef.current.add(c.id));
          return { ...prev, minutes: merged };
        });
      } catch {
        showToast('تعذر تحميل الأرشيف من قاعدة البيانات');
      }
    };

    void loadArchive();
    return () => {
      cancelled = true;
    };
  }, [activeSection, storageMode]);

  const upsertLocalSummary = (minute: MonthlyMinute) => {
    const summary = minuteToSummary(minute);
    setSummariesByCommittee((prev) => {
      const list = prev[minute.committeeId] ?? [];
      const exists = list.some(
        (s) => s.id === summary.id || s.monthKey === summary.monthKey,
      );
      const nextList = exists
        ? list.map((s) =>
            s.id === summary.id || s.monthKey === summary.monthKey ? summary : s,
          )
        : [summary, ...list];
      return {
        ...prev,
        [minute.committeeId]: nextList.sort((a, b) =>
          b.monthKey.localeCompare(a.monthKey),
        ),
      };
    });
  };

  const scheduleMinuteSync = (minute: MonthlyMinute, immediate = false) => {
    if (storageModeRef.current !== 'turso') return;
    const existingTimer = minuteSyncTimersRef.current[minute.id];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete minuteSyncTimersRef.current[minute.id];
    }

    const run = async () => {
      try {
        await saveMinuteToTurso(minute);
      } catch {
        showToast('تعذر مزامنة التعديلات مع قاعدة البيانات');
      }
    };

    if (immediate) {
      void run();
      return;
    }

    minuteSyncTimersRef.current[minute.id] = window.setTimeout(() => {
      delete minuteSyncTimersRef.current[minute.id];
      void run();
    }, 700);
  };

  const scheduleCommitteeSync = (
    committee: Committee,
    initialMinute?: MonthlyMinute,
    immediate = false,
  ) => {
    if (storageModeRef.current !== 'turso') return;
    const existingTimer = committeeSyncTimersRef.current[committee.id];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete committeeSyncTimersRef.current[committee.id];
    }

    const run = async () => {
      try {
        await saveCommitteeToTurso(committee, initialMinute);
      } catch {
        showToast('تعذر حفظ بيانات اللجنة في قاعدة البيانات');
      }
    };

    if (immediate) {
      void run();
      return;
    }

    committeeSyncTimersRef.current[committee.id] = window.setTimeout(() => {
      delete committeeSyncTimersRef.current[committee.id];
      void run();
    }, 700);
  };

  const activeCommittee: Committee | undefined = useMemo(
    () => data.committees.find((c) => c.id === selectedCommitteeId) ?? data.committees[0],
    [data.committees, selectedCommitteeId],
  );

  const committeeMinutes = useMemo(() => {
    if (!activeCommittee) return [];
    return data.minutes.filter((m) => m.committeeId === activeCommittee.id);
  }, [data.minutes, activeCommittee]);

  const activeCommitteeSummaries: MinuteSummary[] = useMemo(() => {
    if (!activeCommittee) return [];
    const fromState = summariesByCommittee[activeCommittee.id] ?? [];
    const byMonth = new Map<string, MinuteSummary>();
    for (const s of fromState) {
      byMonth.set(s.monthKey, s);
    }
    for (const m of committeeMinutes) {
      byMonth.set(m.monthKey, minuteToSummary(m));
    }
    return Array.from(byMonth.values()).sort((a, b) =>
      b.monthKey.localeCompare(a.monthKey),
    );
  }, [activeCommittee, summariesByCommittee, committeeMinutes]);

  const activeMinute: MonthlyMinute | undefined = useMemo(() => {
    if (!activeCommittee) return undefined;
    return committeeMinutes.find((m) => m.monthKey === selectedMonthKey);
  }, [activeCommittee, committeeMinutes, selectedMonthKey]);

  const { minute: previousMinute, isExactPreviousMonth } = useMemo(() => {
    if (!activeCommittee) return { minute: null, isExactPreviousMonth: false };
    return findPreviousMinute(data.minutes, activeCommittee.id, selectedMonthKey);
  }, [data.minutes, activeCommittee, selectedMonthKey]);

  const previousCandidates: PreviousMonthCandidate[] = useMemo(() => {
    if (!activeMinute) return [];
    return buildPreviousMonthCandidates(activeMinute, previousMinute);
  }, [activeMinute, previousMinute]);

  const pendingPreviousCount = useMemo(
    () => previousCandidates.filter((c) => c.decision === 'pending').length,
    [previousCandidates],
  );

  const memberNames = useMemo(
    () =>
      activeMinute
        ? activeMinute.members.map((m) => m.name).filter((n) => n.trim().length > 0)
        : [],
    [activeMinute],
  );

  const updateActiveMinute = (updater: (minute: MonthlyMinute) => MonthlyMinute) => {
    if (!activeMinute) return;
    const updated: MonthlyMinute = {
      ...updater(activeMinute),
      updatedAt: new Date().toISOString(),
    };
    setData((prev) => ({
      ...prev,
      minutes: prev.minutes.map((m) => (m.id === updated.id ? updated : m)),
    }));
    upsertLocalSummary(updated);
    scheduleMinuteSync(updated);
  };

  const handleSelectCommittee = async (committeeId: string) => {
    // If running on Turso and this committee's latest window hasn't been fetched yet, fetch only 2 rows + covering-index summaries
    if (
      storageModeRef.current === 'turso' &&
      !loadedCommitteesRef.current.has(committeeId) &&
      !archiveLoadedRef.current
    ) {
      try {
        const res = await fetchTursoMinutesWindow(committeeId, undefined, true);
        loadedCommitteesRef.current.add(committeeId);

        if (res.summaries) {
          setSummariesByCommittee((prev) => ({
            ...prev,
            [committeeId]: res.summaries ?? [],
          }));
        }

        if (res.minutes.length > 0) {
          setData((prev) => ({
            ...prev,
            minutes: mergeMinutesLists(prev.minutes, res.minutes),
          }));
          const latestRemote = [...res.minutes].sort((a, b) =>
            b.monthKey.localeCompare(a.monthKey),
          )[0];
          setSelectedCommitteeId(committeeId);
          setSelectedMonthKey(latestRemote.monthKey);
          setActiveSection('invitation');
          return;
        }
      } catch {
        showToast('تعذر تحميل محاضر اللجنة من قاعدة البيانات');
      }
    }

    setSelectedCommitteeId(committeeId);

    const commMins = data.minutes
      .filter((m) => m.committeeId === committeeId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    if (commMins.length > 0) {
      setSelectedMonthKey(commMins[0].monthKey);
      setActiveSection('invitation');
    } else {
      const targetCommittee = data.committees.find((c) => c.id === committeeId);
      if (targetCommittee) {
        const fresh = createEmptyMinute(targetCommittee, '2026-12', null);
        setData((prev) => ({ ...prev, minutes: [...prev.minutes, fresh] }));
        upsertLocalSummary(fresh);
        setTursoTotalMinutesCount((c) => (c !== null ? c + 1 : null));
        scheduleMinuteSync(fresh, true);
        setSelectedMonthKey(fresh.monthKey);
        setActiveSection('invitation');
      }
    }
  };

  const handleAddCommittee = (name: string, organization: string, description: string) => {
    const baseCommittee: Committee = {
      id: generateId('comm'),
      name,
      organization: organization || 'الإدارة العامة',
      description,
      createdAt: new Date().toISOString(),
    };
    const newCommittee: Committee = {
      ...baseCommittee,
      settings: buildDefaultCommitteeSettings(baseCommittee),
    };
    const initialMinute = createEmptyMinute(newCommittee, selectedMonthKey, null);
    loadedCommitteesRef.current.add(newCommittee.id);
    setData((prev) => ({
      committees: [...prev.committees, newCommittee],
      minutes: [...prev.minutes, initialMinute],
    }));
    upsertLocalSummary(initialMinute);
    setTursoTotalMinutesCount((c) => (c !== null ? c + 1 : null));
    scheduleCommitteeSync(newCommittee, initialMinute, true);
    setSelectedCommitteeId(newCommittee.id);
    setSelectedMonthKey(initialMinute.monthKey);
    setActiveSection('invitation');
    showToast(`تم إنشاء ${name} بنجاح`);
  };

  const handleUpdateCommitteeDetails = (
    committeeId: string,
    name: string,
    organization: string,
    description: string,
  ) => {
    const target = data.committees.find((c) => c.id === committeeId);
    if (!target) return;

    const normalizedOrg = organization || 'الإدارة العامة';
    const baseSettings = buildDefaultCommitteeSettings(target);
    const orgChanged = normalizedOrg !== target.organization;

    const updatedCommittee: Committee = {
      ...target,
      name,
      organization: normalizedOrg,
      description,
      settings: orgChanged
        ? { ...baseSettings, headerLines: normalizedOrg }
        : baseSettings,
    };

    setData((prev) => ({
      ...prev,
      committees: prev.committees.map((c) =>
        c.id === updatedCommittee.id ? updatedCommittee : c,
      ),
    }));
    scheduleCommitteeSync(updatedCommittee, undefined, true);
    showToast(`تم حفظ تعديلات ${name}`);
  };

  const handleDeleteCommittee = async (committeeId: string) => {
    if (data.committees.length <= 1) return;

    const deletedCommittee = data.committees.find((c) => c.id === committeeId);
    const remainingCommittees = data.committees.filter((c) => c.id !== committeeId);
    if (!deletedCommittee || remainingCommittees.length === 0) return;

    const nextCommittee = remainingCommittees[0];
    const isDeletingSelected = selectedCommitteeId === committeeId;

    // Fetch next committee's latest window BEFORE mutating state so activeMinute never flickers undefined
    let fetchedNextMinutes: MonthlyMinute[] = [];
    let fetchedNextSummaries: MinuteSummary[] | undefined;

    if (
      isDeletingSelected &&
      storageModeRef.current === 'turso' &&
      !loadedCommitteesRef.current.has(nextCommittee.id) &&
      !archiveLoadedRef.current
    ) {
      try {
        const res = await fetchTursoMinutesWindow(nextCommittee.id, undefined, true);
        loadedCommitteesRef.current.add(nextCommittee.id);
        fetchedNextMinutes = res.minutes ?? [];
        fetchedNextSummaries = res.summaries;
      } catch {
        // Proceed cleanly with local state fallback
      }
    }

    // Cancel any pending debounced syncs for the deleted committee and its minutes
    const pendingCommTimer = committeeSyncTimersRef.current[committeeId];
    if (pendingCommTimer) {
      window.clearTimeout(pendingCommTimer);
      delete committeeSyncTimersRef.current[committeeId];
    }
    for (const m of data.minutes) {
      if (m.committeeId === committeeId && minuteSyncTimersRef.current[m.id]) {
        window.clearTimeout(minuteSyncTimersRef.current[m.id]);
        delete minuteSyncTimersRef.current[m.id];
      }
    }

    const removedInMemoryCount = data.minutes.filter(
      (m) => m.committeeId === committeeId,
    ).length;
    const removedSummariesCount = summariesByCommittee[committeeId]?.length ?? 0;
    const removedCount = Math.max(removedInMemoryCount, removedSummariesCount);

    let nextPool = data.minutes.filter((m) => m.committeeId !== committeeId);
    if (fetchedNextMinutes.length > 0) {
      nextPool = mergeMinutesLists(nextPool, fetchedNextMinutes);
    }

    let createdFallbackMinute: MonthlyMinute | null = null;
    let nextMonthKeyToSelect = selectedMonthKey;

    if (isDeletingSelected) {
      const nextCommMinutes = nextPool
        .filter((m) => m.committeeId === nextCommittee.id)
        .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

      if (nextCommMinutes.length > 0) {
        nextMonthKeyToSelect = nextCommMinutes[0].monthKey;
      } else {
        createdFallbackMinute = createEmptyMinute(nextCommittee, '2026-12', null);
        nextPool = [...nextPool, createdFallbackMinute];
        nextMonthKeyToSelect = createdFallbackMinute.monthKey;
      }
    }

    loadedCommitteesRef.current.delete(committeeId);

    setData({
      committees: remainingCommittees,
      minutes: nextPool,
    });

    setSummariesByCommittee((prev) => {
      const updated = { ...prev };
      delete updated[committeeId];
      if (fetchedNextSummaries) {
        updated[nextCommittee.id] = fetchedNextSummaries;
      }
      if (createdFallbackMinute) {
        updated[nextCommittee.id] = [minuteToSummary(createdFallbackMinute)];
      }
      return updated;
    });

    setTursoTotalMinutesCount((c) => {
      if (c === null) return null;
      const delta = (createdFallbackMinute ? 1 : 0) - removedCount;
      return Math.max(0, c + delta);
    });

    if (isDeletingSelected) {
      setSelectedCommitteeId(nextCommittee.id);
      setSelectedMonthKey(nextMonthKeyToSelect);
      setActiveSection('invitation');
    }

    if (createdFallbackMinute) {
      scheduleMinuteSync(createdFallbackMinute, true);
    }

    if (storageModeRef.current === 'turso') {
      void deleteCommitteeFromTurso(committeeId).catch(() => {
        showToast('تعذر حذف اللجنة من قاعدة البيانات');
      });
    }

    showToast(`تم حذف ${deletedCommittee.name} وجميع محاضرها`);
  };

  const handleUpdateCommitteeName = (name: string) => {
    if (!activeCommittee) return;
    const updatedCommittee: Committee = { ...activeCommittee, name };
    setData((prev) => ({
      ...prev,
      committees: prev.committees.map((c) =>
        c.id === updatedCommittee.id ? updatedCommittee : c,
      ),
    }));
    scheduleCommitteeSync(updatedCommittee);
  };

  const handleUpdateCommitteeSettings = (updated: CommitteeSettings) => {
    if (!activeCommittee) return;
    const updatedCommittee: Committee = {
      ...activeCommittee,
      organization: updated.headerLines,
      settings: updated,
    };
    setData((prev) => ({
      ...prev,
      committees: prev.committees.map((c) =>
        c.id === updatedCommittee.id ? updatedCommittee : c,
      ),
    }));
    scheduleCommitteeSync(updatedCommittee);
  };

  const handleApplySettingsNamesToCurrentMinute = () => {
    if (!activeCommittee || !activeMinute) return;
    const settings = buildDefaultCommitteeSettings(activeCommittee, activeMinute);
    updateActiveMinute((m) => ({
      ...m,
      invitation: {
        ...m.invitation,
        chairperson: settings.chairpersonName || m.invitation.chairperson,
        secretary: settings.secretaryName || m.invitation.secretary,
        approverTitle: settings.approverTitle || m.invitation.approverTitle,
      },
    }));
    showToast('تم تطبيق أسماء رئيس اللجنة ومقرر اللجنة وجهة الاعتماد على المحضر الحالي');
  };

  const handleApplyScheduleToCurrentMinute = () => {
    if (!activeCommittee || !activeMinute) return;
    const settings = buildDefaultCommitteeSettings(activeCommittee, activeMinute);
    const scheduledDate = calculateScheduledMeetingDate(
      activeMinute.monthKey,
      settings.meetingWeekday,
      settings.meetingWeekOrdinal,
    );
    if (!scheduledDate) {
      showToast('اختر يوم الاجتماع أولاً لتطبيق الموعد التلقائي');
      return;
    }
    updateActiveMinute((m) => ({
      ...m,
      invitation: {
        ...m.invitation,
        date: scheduledDate,
      },
    }));
    const dayName = getArabicWeekday(scheduledDate);
    showToast(
      `تم تحديث تاريخ المحضر إلى ${dayName} ${formatArabicDate(scheduledDate)}`,
    );
  };

  const handleSelectMonth = async (targetMonthKey: string) => {
    if (!activeCommittee) return;

    let currentPool = data.minutes;
    const commSummaries = summariesByCommittee[activeCommittee.id] ?? [];
    const existsInMemory = currentPool.some(
      (m) => m.committeeId === activeCommittee.id && m.monthKey === targetMonthKey,
    );
    const existsInRemoteSummary = commSummaries.some(
      (s) => s.monthKey === targetMonthKey,
    );
    const hasUnloadedPrevSummary = commSummaries.some(
      (s) =>
        s.monthKey < targetMonthKey &&
        !currentPool.some(
          (m) => m.committeeId === activeCommittee.id && m.monthKey === s.monthKey,
        ),
    );

    // Indexed 2-row fetch from Turso only when the target month or its predecessor isn't cached locally
    if (
      storageModeRef.current === 'turso' &&
      !archiveLoadedRef.current &&
      ((!existsInMemory && existsInRemoteSummary) || hasUnloadedPrevSummary)
    ) {
      try {
        const res = await fetchTursoMinutesWindow(
          activeCommittee.id,
          targetMonthKey,
          false,
        );
        if (res.minutes.length > 0) {
          currentPool = mergeMinutesLists(currentPool, res.minutes);
          setData((prev) => ({
            ...prev,
            minutes: mergeMinutesLists(prev.minutes, res.minutes),
          }));
        }
      } catch {
        showToast('تعذر جلب بيانات الشهر من قاعدة البيانات');
      }
    }

    const existing = currentPool.find(
      (m) => m.committeeId === activeCommittee.id && m.monthKey === targetMonthKey,
    );

    const { minute: prevMin } = findPreviousMinute(
      currentPool,
      activeCommittee.id,
      targetMonthKey,
    );

    if (existing) {
      setSelectedMonthKey(targetMonthKey);
      setActiveSection('invitation');
      const candidates = buildPreviousMonthCandidates(existing, prevMin);
      const hasPending = candidates.some((c) => c.decision === 'pending');
      if (hasPending && prevMin) {
        showToast(
          `توجد موضوعات من ${formatMonthKeyArabic(prevMin.monthKey)} جاهزة للتحديد في الدعوة`,
        );
      }
      return;
    }

    const freshMinute = createEmptyMinute(activeCommittee, targetMonthKey, prevMin);
    setData((prev) => ({
      ...prev,
      minutes: [...prev.minutes, freshMinute],
    }));
    upsertLocalSummary(freshMinute);
    setTursoTotalMinutesCount((c) => (c !== null ? c + 1 : null));
    scheduleMinuteSync(freshMinute, true);
    setSelectedMonthKey(targetMonthKey);
    setActiveSection('invitation');

    const hasPrevTopics =
      prevMin !== null &&
      prevMin.currentTopics.length + prevMin.notAccomplishedTopics.length > 0;

    if (hasPrevTopics && prevMin) {
      showToast(
        `تم إنشاء دعوة ${formatMeetingNumberArabic(targetMonthKey)} وجلب موضوعات ${formatMonthKeyArabic(prevMin.monthKey)}`,
      );
    } else {
      showToast(`تم إنشاء دعوة ومحضر ${formatMeetingNumberArabic(targetMonthKey)}`);
    }
  };

  const handleDeleteMonth = async (minuteId: string) => {
    const targetMinute = data.minutes.find((m) => m.id === minuteId);
    const targetSummary = Object.values(summariesByCommittee)
      .flat()
      .find((s) => s.id === minuteId);
    const targetCommitteeId = targetMinute?.committeeId ?? targetSummary?.committeeId;
    if (!targetCommitteeId) return;

    const currentSummaries = summariesByCommittee[targetCommitteeId] ?? [];
    const remainingSummaries = currentSummaries
      .filter((s) => s.id !== minuteId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    const remainingInMemory = data.minutes
      .filter((m) => m.id !== minuteId && m.committeeId === targetCommitteeId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    if (remainingSummaries.length === 0 && remainingInMemory.length === 0) return;

    setData((prev) => ({
      ...prev,
      minutes: prev.minutes.filter((m) => m.id !== minuteId),
    }));
    setSummariesByCommittee((prev) => ({
      ...prev,
      [targetCommitteeId]: remainingSummaries,
    }));
    setTursoTotalMinutesCount((c) => (c !== null ? Math.max(0, c - 1) : null));

    const nextMonthKey =
      remainingSummaries[0]?.monthKey ?? remainingInMemory[0]?.monthKey;

    if (activeMinute?.id === minuteId && nextMonthKey) {
      const nextLoaded = remainingInMemory.some((m) => m.monthKey === nextMonthKey);
      if (!nextLoaded && storageModeRef.current === 'turso') {
        try {
          const res = await fetchTursoMinutesWindow(
            targetCommitteeId,
            nextMonthKey,
            false,
          );
          if (res.minutes.length > 0) {
            setData((prev) => ({
              ...prev,
              minutes: mergeMinutesLists(prev.minutes, res.minutes),
            }));
          }
        } catch {
          // Ignore fetch failure; state updates cleanly below
        }
      }
      setSelectedMonthKey(nextMonthKey);
    }

    if (storageModeRef.current === 'turso') {
      const pendingTimer = minuteSyncTimersRef.current[minuteId];
      if (pendingTimer) {
        window.clearTimeout(pendingTimer);
        delete minuteSyncTimersRef.current[minuteId];
      }
      void deleteMinuteFromTurso(minuteId).catch(() => {
        showToast('تعذر حذف المحضر من قاعدة البيانات');
      });
    }

    showToast('تم حذف المحضر من السجل');
  };

  const handleClassifyCandidate = (
    candidate: PreviousMonthCandidate,
    target: 'accomplished' | 'not_accomplished' | 'skipped' | 'pending',
    overrides?: { recommendations?: string; obstacles?: string },
  ) => {
    const src = candidate.sourceTopic;
    const srcTitleKey = normalizeTopicTitleKey(src.topic);

    updateActiveMinute((minute) => {
      const matchesSource = (t: TopicItem) =>
        t.sourceTopicId === src.id ||
        (srcTitleKey.length > 0 && normalizeTopicTitleKey(t.topic) === srcTitleKey);

      const cleanedAccomplished = minute.accomplishedTopics.filter((t) => !matchesSource(t));
      const cleanedNotAccomplished = minute.notAccomplishedTopics.filter(
        (t) => !matchesSource(t),
      );
      const cleanedSkipped = minute.skippedPreviousTopicIds.filter((id) => id !== src.id);

      if (target === 'pending') {
        return {
          ...minute,
          accomplishedTopics: cleanedAccomplished,
          notAccomplishedTopics: cleanedNotAccomplished,
          skippedPreviousTopicIds: cleanedSkipped,
        };
      }

      if (target === 'skipped') {
        return {
          ...minute,
          accomplishedTopics: cleanedAccomplished,
          notAccomplishedTopics: cleanedNotAccomplished,
          skippedPreviousTopicIds: [...cleanedSkipped, src.id],
        };
      }

      const carriedItem: TopicItem = {
        id: candidate.mappedTopicId || generateId('top'),
        topic: src.topic,
        recommendations:
          overrides?.recommendations?.trim() || src.recommendations || '—',
        executionOwner: src.executionOwner || '—',
        followupOwner: src.followupOwner || '—',
        timeframe: src.timeframe || 'مستمر',
        obstacles:
          overrides?.obstacles?.trim() ||
          (target === 'accomplished' ? '' : src.obstacles || ''),
        sourceTopicId: src.id,
        sourceOrigin: candidate.origin,
      };

      if (target === 'accomplished') {
        return {
          ...minute,
          accomplishedTopics: [...cleanedAccomplished, carriedItem],
          notAccomplishedTopics: cleanedNotAccomplished,
          skippedPreviousTopicIds: cleanedSkipped,
        };
      }

      return {
        ...minute,
        accomplishedTopics: cleanedAccomplished,
        notAccomplishedTopics: [...cleanedNotAccomplished, carriedItem],
        skippedPreviousTopicIds: cleanedSkipped,
      };
    });

    if (target === 'accomplished') {
      showToast('تمت الإضافة إلى «ما تم إنجازه من الاجتماع السابق» في الدعوة والجدول');
    } else if (target === 'not_accomplished') {
      showToast('تمت الإضافة إلى «ما لم يتم إنجازه من الاجتماع السابق» في الدعوة والجدول');
    } else if (target === 'pending') {
      showToast('تم إلغاء التحديد وإعادة البند لقائمة المراجعة');
    }
  };

  const handleChangeInvitation = (updated: MeetingInvitation) => {
    updateActiveMinute((m) => ({ ...m, invitation: updated }));
  };

  const handleChangeMembers = (members: CommitteeMember[]) => {
    updateActiveMinute((m) => ({ ...m, members }));
  };

  const handleImportMembersFromMonth = async (
    sourceMonthKey: string,
    mode: 'replace' | 'merge',
  ) => {
    if (!activeCommittee || !activeMinute) return;

    let sourceMinute = data.minutes.find(
      (m) => m.committeeId === activeCommittee.id && m.monthKey === sourceMonthKey,
    );

    // If running on Turso and the chosen month isn't in local memory yet, fetch it with a single indexed read
    if (!sourceMinute && storageModeRef.current === 'turso') {
      try {
        const res = await fetchTursoMinutesWindow(
          activeCommittee.id,
          sourceMonthKey,
          false,
        );
        if (res.minutes.length > 0) {
          setData((prev) => ({
            ...prev,
            minutes: mergeMinutesLists(prev.minutes, res.minutes),
          }));
          sourceMinute = res.minutes.find(
            (m) => m.committeeId === activeCommittee.id && m.monthKey === sourceMonthKey,
          );
        }
      } catch {
        showToast('تعذر جلب أعضاء الشهر المختار من قاعدة البيانات');
        return;
      }
    }

    if (!sourceMinute || sourceMinute.members.length === 0) {
      showToast('لا يوجد أعضاء مسجلون في الشهر المختار');
      return;
    }

    const copied: CommitteeMember[] = sourceMinute.members.map((m) => ({
      ...m,
      id: generateId('mem'),
      attendance: 'present',
      notes: '',
      signature: '',
    }));

    if (mode === 'merge') {
      const existingNames = new Set(
        activeMinute.members.map((m) => m.name.trim().toLowerCase()),
      );
      const uniqueToAdd = copied.filter(
        (m) => !existingNames.has(m.name.trim().toLowerCase()),
      );

      if (uniqueToAdd.length === 0) {
        showToast(
          `جميع أعضاء ${formatMonthKeyArabic(sourceMonthKey)} موجودون بالفعل في القائمة`,
        );
        return;
      }

      updateActiveMinute((m) => ({
        ...m,
        members: [...m.members, ...uniqueToAdd],
      }));
      showToast(
        `تمت إضافة ${uniqueToAdd.length} أعضاء جدد من محضر ${formatMonthKeyArabic(sourceMonthKey)}`,
      );
      return;
    }

    updateActiveMinute((m) => ({ ...m, members: copied }));
    showToast(
      `تم استيراد ${copied.length} أعضاء من محضر ${formatMonthKeyArabic(sourceMonthKey)}`,
    );
  };

  const getListKey = (category: TopicCategory) => {
    if (category === 'accomplished') return 'accomplishedTopics' as const;
    if (category === 'not_accomplished') return 'notAccomplishedTopics' as const;
    return 'currentTopics' as const;
  };

  const handleAddTopic = (category: TopicCategory, item: TopicItem) => {
    if (!activeMinute) return;
    const key = getListKey(category);
    const incomingKey = normalizeTopicTitleKey(item.topic);
    const alreadyExists =
      incomingKey.length > 0 &&
      activeMinute[key].some((t) => normalizeTopicTitleKey(t.topic) === incomingKey);

    if (alreadyExists) {
      showToast('هذا الموضوع موجود بالفعل في هذا القسم — يمكنك تعديله مباشرة');
      return;
    }

    updateActiveMinute((m) => ({
      ...m,
      [key]: [...m[key], item],
    }));
    showToast('تمت إضافة البند إلى المحضر');
  };

  const handleQuickAddCurrentTopic = (topicTitle: string) => {
    const item: TopicItem = {
      id: generateId('top'),
      topic: topicTitle,
      recommendations: '—',
      executionOwner: '—',
      followupOwner: '—',
      timeframe: 'مستمر',
      obstacles: '',
    };
    handleAddTopic('current', item);
  };

  const handleChangeMonthlyRecommendations = (items: string[]) => {
    updateActiveMinute((m) => ({ ...m, monthlyRecommendations: items }));
  };

  const handleExtractRecommendations = () => {
    if (!activeMinute) return;
    const extracted = [
      ...activeMinute.currentTopics,
      ...activeMinute.notAccomplishedTopics,
    ]
      .map((t) => t.recommendations.trim())
      .filter((r) => r.length > 0 && r !== '—');

    const unique = Array.from(new Set(extracted));
    if (unique.length === 0) {
      showToast('لا توجد إجراءات مسجلة لاستخلاص التوصيات منها بعد');
      return;
    }
    updateActiveMinute((m) => ({ ...m, monthlyRecommendations: unique }));
    showToast(`تم استخلاص ${unique.length} توصية إلى قائمة توصيات الاجتماع الشهري`);
  };

  const handleUpdateTopic = (category: TopicCategory, item: TopicItem) => {
    const key = getListKey(category);
    updateActiveMinute((m) => ({
      ...m,
      [key]: m[key].map((existing) => (existing.id === item.id ? item : existing)),
    }));
    showToast('تم حفظ تعديلات البند');
  };

  const handleDeleteTopic = (category: TopicCategory, topicId: string) => {
    const key = getListKey(category);
    updateActiveMinute((m) => ({
      ...m,
      [key]: m[key].filter((existing) => existing.id !== topicId),
    }));
    showToast('تم حذف البند من الجدول');
  };

  const handleMoveBetweenPreviousStatus = (
    fromCategory: 'accomplished' | 'not_accomplished',
    topicId: string,
  ) => {
    updateActiveMinute((m) => {
      if (fromCategory === 'accomplished') {
        const item = m.accomplishedTopics.find((t) => t.id === topicId);
        if (!item) return m;
        const itemKey = normalizeTopicTitleKey(item.topic);
        return {
          ...m,
          accomplishedTopics: m.accomplishedTopics.filter((t) => t.id !== topicId),
          notAccomplishedTopics: [
            ...m.notAccomplishedTopics.filter(
              (t) => !itemKey || normalizeTopicTitleKey(t.topic) !== itemKey,
            ),
            item,
          ],
        };
      }
      const item = m.notAccomplishedTopics.find((t) => t.id === topicId);
      if (!item) return m;
      const itemKey = normalizeTopicTitleKey(item.topic);
      return {
        ...m,
        notAccomplishedTopics: m.notAccomplishedTopics.filter((t) => t.id !== topicId),
        accomplishedTopics: [
          ...m.accomplishedTopics.filter(
            (t) => !itemKey || normalizeTopicTitleKey(t.topic) !== itemKey,
          ),
          item,
        ],
      };
    });
    showToast(
      fromCategory === 'accomplished'
        ? 'تم نقل البند إلى «ما لم يتم إنجازه»'
        : 'تم نقل البند إلى «ما تم إنجازه»',
    );
  };

  const handleDeduplicateActiveMinute = () => {
    if (!activeMinute) return;
    const { minute: cleaned, removedCount } = deduplicateMinuteTopics(activeMinute);
    if (removedCount === 0) {
      showToast('لا توجد موضوعات مكررة في هذا المحضر');
      return;
    }
    const updated: MonthlyMinute = {
      ...cleaned,
      updatedAt: new Date().toISOString(),
    };
    setData((prev) => ({
      ...prev,
      minutes: prev.minutes.map((m) => (m.id === updated.id ? updated : m)),
    }));
    upsertLocalSummary(updated);
    scheduleMinuteSync(updated, true);
    showToast(
      removedCount === 1
        ? 'تم حذف موضوع مكرر واحد من هذا المحضر وحفظ التغيير'
        : `تم حذف ${removedCount} موضوعات مكررة من هذا المحضر وحفظ التغيير`,
    );
  };

  const handleDeduplicateCommitteeMinutes = () => {
    if (!activeCommittee) return;
    let totalRemoved = 0;
    let affectedMonths = 0;
    const updatedMinutes: MonthlyMinute[] = [];
    const nowIso = new Date().toISOString();

    const nextMinutes = data.minutes.map((m) => {
      if (m.committeeId !== activeCommittee.id) return m;
      const { minute: cleaned, removedCount } = deduplicateMinuteTopics(m);
      if (removedCount === 0) return m;
      totalRemoved += removedCount;
      affectedMonths += 1;
      const updated: MonthlyMinute = { ...cleaned, updatedAt: nowIso };
      updatedMinutes.push(updated);
      return updated;
    });

    if (totalRemoved === 0) {
      showToast('لا توجد موضوعات مكررة في محاضر هذه اللجنة');
      return;
    }

    setData((prev) => ({ ...prev, minutes: nextMinutes }));
    updatedMinutes.forEach((m) => {
      upsertLocalSummary(m);
      scheduleMinuteSync(m, true);
    });
    showToast(
      `تم حذف ${totalRemoved} موضوع مكرر من ${affectedMonths} محضر للجنة وحفظ التغييرات`,
    );
  };

  const handleImportBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as AppDataState;
        if (
          !parsed ||
          !Array.isArray(parsed.committees) ||
          !Array.isArray(parsed.minutes) ||
          parsed.committees.length === 0
        ) {
          showToast('ملف النسخة الاحتياطية غير صالح');
          return;
        }
        setData(parsed);
        archiveLoadedRef.current = true;
        setSummariesByCommittee(
          groupSummariesByCommittee(parsed.minutes.map(minuteToSummary)),
        );
        setTursoTotalMinutesCount(parsed.minutes.length);
        parsed.committees.forEach((c) => loadedCommitteesRef.current.add(c.id));
        const firstComm = parsed.committees[0];
        setSelectedCommitteeId(firstComm.id);
        const firstMin = parsed.minutes
          .filter((m) => m.committeeId === firstComm.id)
          .sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0];
        if (firstMin) setSelectedMonthKey(firstMin.monthKey);
        setActiveSection('invitation');
        if (storageModeRef.current === 'turso') {
          void restoreBackupToTurso(parsed.committees, parsed.minutes, false).catch(() => {
            showToast('تعذر حفظ النسخة المستعادة في قاعدة البيانات');
          });
        }
        showToast('تمت استعادة النسخة الاحتياطية بنجاح');
      } catch {
        showToast('تعذر قراءة ملف النسخة الاحتياطية');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleAlertBellClick = () => {
    setAlertAcknowledged(true);
    setActiveSection('invitation');
    window.setTimeout(() => {
      document
        .getElementById('previous-month-review')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleOpenArchivedMinute = (
    committeeId: string,
    monthKey: string,
    targetSection: WorkspaceSection,
  ) => {
    setSelectedCommitteeId(committeeId);
    setSelectedMonthKey(monthKey);
    setActiveSection(targetSection);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleUpdateArchivedInvitation = (
    minuteId: string,
    invitation: MeetingInvitation,
  ) => {
    const existing = data.minutes.find((m) => m.id === minuteId);
    if (!existing) return;
    const updated: MonthlyMinute = {
      ...existing,
      invitation,
      updatedAt: new Date().toISOString(),
    };
    setData((prev) => ({
      ...prev,
      minutes: prev.minutes.map((m) => (m.id === minuteId ? updated : m)),
    }));
    upsertLocalSummary(updated);
    scheduleMinuteSync(updated, true);
    showToast('تم حفظ تعديلات بيانات المحضر في الأرشيف');
  };

  const handleUpdateArchivedTopic = (
    minuteId: string,
    fromCategory: TopicCategory,
    updatedTopic: TopicItem,
    toCategory: TopicCategory,
  ) => {
    const existing = data.minutes.find((m) => m.id === minuteId);
    if (!existing) return;
    const fromKey = getListKey(fromCategory);
    const toKey = getListKey(toCategory);
    const updated: MonthlyMinute =
      fromKey === toKey
        ? {
            ...existing,
            [fromKey]: existing[fromKey].map((t) =>
              t.id === updatedTopic.id ? updatedTopic : t,
            ),
            updatedAt: new Date().toISOString(),
          }
        : {
            ...existing,
            [fromKey]: existing[fromKey].filter((t) => t.id !== updatedTopic.id),
            [toKey]: [...existing[toKey], updatedTopic],
            updatedAt: new Date().toISOString(),
          };
    setData((prev) => ({
      ...prev,
      minutes: prev.minutes.map((m) => (m.id === minuteId ? updated : m)),
    }));
    upsertLocalSummary(updated);
    scheduleMinuteSync(updated, true);
    showToast('تم حفظ تعديل الموضوع في الأرشيف');
  };

  const handleDeleteArchivedTopic = (
    minuteId: string,
    category: TopicCategory,
    topicId: string,
  ) => {
    const existing = data.minutes.find((m) => m.id === minuteId);
    if (!existing) return;
    const key = getListKey(category);
    const updated: MonthlyMinute = {
      ...existing,
      [key]: existing[key].filter((t) => t.id !== topicId),
      updatedAt: new Date().toISOString(),
    };
    setData((prev) => ({
      ...prev,
      minutes: prev.minutes.map((m) => (m.id === minuteId ? updated : m)),
    }));
    upsertLocalSummary(updated);
    scheduleMinuteSync(updated, true);
    showToast('تم حذف الموضوع من المحضر المحفوظ');
  };

  const handleInsertTopicsIntoActiveMinute = (
    topics: TopicItem[],
    targetCategory: TopicCategory,
  ) => {
    if (!activeMinute || topics.length === 0) return;
    const targetKey = getListKey(targetCategory);
    const existingKeys = new Set(
      activeMinute[targetKey]
        .map((t) => normalizeTopicTitleKey(t.topic))
        .filter(Boolean),
    );

    const cloned: TopicItem[] = [];
    let skippedDuplicates = 0;

    for (const t of topics) {
      const titleKey = normalizeTopicTitleKey(t.topic);
      if (titleKey && existingKeys.has(titleKey)) {
        skippedDuplicates += 1;
        continue;
      }
      if (titleKey) existingKeys.add(titleKey);
      cloned.push({
        id: generateId('top'),
        topic: t.topic,
        recommendations: t.recommendations,
        executionOwner: t.executionOwner,
        followupOwner: t.followupOwner,
        timeframe: t.timeframe || 'مستمر',
        obstacles: t.obstacles,
      });
    }

    const targetLabel =
      targetCategory === 'accomplished'
        ? 'ما تم إنجازه'
        : targetCategory === 'not_accomplished'
          ? 'ما لم يتم إنجازه'
          : 'موضوعات الاجتماع';

    if (cloned.length === 0) {
      showToast(`الموضوعات المختارة موجودة بالفعل في «${targetLabel}»`);
      return;
    }

    updateActiveMinute((m) => ({
      ...m,
      [targetKey]: [...m[targetKey], ...cloned],
    }));

    const skipSuffix =
      skippedDuplicates > 0 ? ` (وتخطي ${skippedDuplicates} مكرر)` : '';

    showToast(
      cloned.length === 1
        ? `تم إدراج الموضوع في «${targetLabel}» بمحضر ${formatMonthKeyArabic(activeMinute.monthKey)}${skipSuffix}`
        : `تم إدراج ${cloned.length} موضوعات في «${targetLabel}» بمحضر ${formatMonthKeyArabic(activeMinute.monthKey)}${skipSuffix}`,
    );
  };

  const handleConfirmExcelImport = (
    preview: ExcelImportPreview,
    options: {
      forceActiveCommittee: boolean;
      mergeMode: ExcelImportMergeMode;
    },
  ) => {
    if (!activeCommittee) return;

    const result = applyExcelImportToState({
      preview,
      existingCommittees: data.committees,
      existingMinutes: data.minutes,
      activeCommitteeId: activeCommittee.id,
      forceActiveCommittee: options.forceActiveCommittee,
      mergeMode: options.mergeMode,
    });

    result.affectedCommittees.forEach((c) => loadedCommitteesRef.current.add(c.id));

    setData({
      committees: result.nextCommittees,
      minutes: result.nextMinutes,
    });

    setSummariesByCommittee((prev) => {
      const next = { ...prev };
      for (const min of result.affectedMinutes) {
        const summary = minuteToSummary(min);
        const list = next[min.committeeId] ?? [];
        const exists = list.some(
          (s) => s.id === summary.id || s.monthKey === summary.monthKey,
        );
        const updatedList = exists
          ? list.map((s) =>
              s.id === summary.id || s.monthKey === summary.monthKey ? summary : s,
            )
          : [summary, ...list];
        next[min.committeeId] = updatedList.sort((a, b) =>
          b.monthKey.localeCompare(a.monthKey),
        );
      }
      return next;
    });

    if (result.createdMinutesCount > 0) {
      setTursoTotalMinutesCount((c) =>
        c !== null ? c + result.createdMinutesCount : null,
      );
    }

    setSelectedCommitteeId(result.focusCommitteeId);
    setSelectedMonthKey(result.focusMonthKey);
    setActiveSection('invitation');

    if (storageModeRef.current === 'turso') {
      void (async () => {
        try {
          for (const comm of result.affectedCommittees) {
            await saveCommitteeToTurso(comm);
          }
          for (const min of result.affectedMinutes) {
            await saveMinuteToTurso(min);
          }
        } catch {
          showToast('تم الاستيراد محلياً وتعذر حفظ بعض الصفوف في قاعدة البيانات');
        }
      })();
    }

    const parts: string[] = [];
    if (result.createdMinutesCount > 0) {
      parts.push(`إضافة ${result.createdMinutesCount} محضر`);
    }
    if (result.updatedMinutesCount > 0) {
      parts.push(`تحديث ${result.updatedMinutesCount} محضر`);
    }
    if (result.createdCommitteesCount > 0) {
      parts.push(`إنشاء ${result.createdCommitteesCount} لجنة`);
    }
    showToast(
      parts.length > 0
        ? `تم الاستيراد بنجاح: ${parts.join(' و')}`
        : 'تم استيراد بيانات Excel وتوزيعها بنجاح',
    );
  };

  if (!activeCommittee || !activeMinute) {
    return null;
  }

  const currentMonthLabel = formatMonthKeyArabic(activeMinute.monthKey);
  const previousMonthLabel = previousMinute
    ? formatMonthKeyArabic(previousMinute.monthKey)
    : null;
  const totalTopicsCount =
    activeMinute.accomplishedTopics.length +
    activeMinute.notAccomplishedTopics.length +
    activeMinute.currentTopics.length;

  const activeCommitteeSettings = buildDefaultCommitteeSettings(
    activeCommittee,
    activeMinute,
  );

  const navTabs: {
    id: WorkspaceSection;
    label: string;
    mobileLabel: string;
    count?: number;
    highlightPending?: boolean;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: 'invitation',
      label: '١. الدعوة',
      mobileLabel: 'الدعوة',
      count: pendingPreviousCount > 0 ? pendingPreviousCount : undefined,
      highlightPending: pendingPreviousCount > 0,
      icon: FileText,
    },
    {
      id: 'members',
      label: '٢. أعضاء اللجنة',
      mobileLabel: 'الأعضاء',
      count: activeMinute.members.length,
      icon: Users,
    },
    {
      id: 'topics',
      label: '٣. جداول الموضوعات',
      mobileLabel: 'الموضوعات',
      count: totalTopicsCount,
      icon: Table2,
    },
    {
      id: 'print_preview',
      label: '٤. المعاينة الرسمية',
      mobileLabel: 'المعاينة',
      icon: Eye,
    },
    {
      id: 'archive',
      label: '٥. الأرشيف',
      mobileLabel: 'الأرشيف',
      count:
        tursoTotalMinutesCount !== null
          ? Math.max(tursoTotalMinutesCount, data.minutes.length)
          : data.minutes.length,
      icon: Archive,
    },
    {
      id: 'settings',
      label: '٦. الإعدادات',
      mobileLabel: 'الإعدادات',
      icon: Settings,
    },
  ];

  const handleExportBackup = async () => {
    if (storageModeRef.current === 'turso' && !archiveLoadedRef.current) {
      try {
        const res = await fetchTursoArchive();
        if (res.mode === 'turso') {
          archiveLoadedRef.current = true;
          const merged = mergeMinutesLists(data.minutes, res.minutes);
          setData((prev) => ({ ...prev, minutes: merged }));
          setSummariesByCommittee(
            groupSummariesByCommittee(merged.map(minuteToSummary)),
          );
          setTursoTotalMinutesCount(merged.length);
          exportAppBackupJson({ committees: data.committees, minutes: merged });
          showToast('تم تنزيل النسخة الاحتياطية الكاملة بنجاح');
          return;
        }
      } catch {
        // Fall back to exporting currently loaded data
      }
    }
    exportAppBackupJson(data);
    showToast('تم تنزيل النسخة الاحتياطية بنجاح');
  };

  return (
    <div className="app-print-shell min-h-screen flex bg-[#F8FAFC] text-slate-900">
      <Sidebar
        committees={data.committees}
        selectedCommitteeId={activeCommittee.id}
        minuteSummaries={activeCommitteeSummaries}
        selectedMonthKey={activeMinute.monthKey}
        mobileOpen={mobileMenuOpen}
        desktopCollapsed={desktopSidebarCollapsed}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onCollapseDesktop={() => setDesktopSidebarCollapsed(true)}
        onSelectCommittee={(id) => void handleSelectCommittee(id)}
        onAddCommittee={handleAddCommittee}
        onUpdateCommittee={handleUpdateCommitteeDetails}
        onDeleteCommittee={(id) => void handleDeleteCommittee(id)}
        onSelectMonth={(mk) => void handleSelectMonth(mk)}
        onDeleteMonth={(id) => void handleDeleteMonth(id)}
        onOpenExcelImport={() => setExcelImportOpen(true)}
        onExportBackup={() => void handleExportBackup()}
        onImportBackup={handleImportBackup}
      />

      <div className="app-print-column flex-1 min-w-0 flex flex-col">
        {/* Sticky Clinical Glassmorphism Top Bar */}
        <header className="no-print glass-header sticky top-0 z-30 border-b border-[#E2E8F0] px-3 sm:px-6 lg:px-8 h-14 lg:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth >= 1024) {
                  setDesktopSidebarCollapsed(false);
                } else {
                  setMobileMenuOpen(true);
                }
              }}
              className={`${
                desktopSidebarCollapsed ? 'flex' : 'flex lg:hidden'
              } min-w-[42px] min-h-[42px] -mr-1.5 items-center justify-center text-slate-700 hover:text-[#0D9488] hover:bg-slate-100 rounded-xl cursor-pointer transition-colors shrink-0`}
              aria-label="فتح قائمة اللجان والأشهر"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav
              aria-label="مسار الصفحة"
              className="flex flex-col sm:flex-row sm:items-center sm:gap-2 min-w-0"
            >
              <span className="text-[11px] sm:text-sm font-semibold text-slate-500 truncate leading-tight">
                {activeCommittee.name}
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="text-xs sm:text-sm font-bold text-slate-900 truncate leading-tight">
                {activeMinute.invitation.meetingNumber ||
                  formatMeetingNumberArabic(activeMinute.monthKey)}{' '}
                ({currentMonthLabel})
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Purposeful Animated Alert Bell (stops concentric pulse once clicked) */}
            <AnimatedAlertBell
              count={pendingPreviousCount}
              acknowledged={alertAcknowledged}
              onClick={handleAlertBellClick}
              title={
                pendingPreviousCount > 0 && previousMonthLabel
                  ? `يوجد ${pendingPreviousCount} موضوع من ${previousMonthLabel} بانتظار التحديد`
                  : 'لا توجد موضوعات سابقة بانتظار المراجعة'
              }
            />

            {activeSection === 'print_preview' ? (
              <button
                type="button"
                onClick={() => window.print()}
                aria-label="طباعة المحضر"
                className="group inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-[0_1px_2px_rgba(13,148,136,0.25)]"
              >
                <Printer className="w-4 h-4 nav-icon-interactive" aria-hidden="true" />
                <span className="hidden sm:inline">طباعة المحضر</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveSection('print_preview')}
                aria-label="معاينة وطباعة المحضر"
                className="group inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-[0_1px_2px_rgba(13,148,136,0.25)]"
              >
                <Printer className="w-4 h-4 nav-icon-interactive" aria-hidden="true" />
                <span className="hidden sm:inline">معاينة وطباعة</span>
              </button>
            )}
          </div>
        </header>

        {/* Compact Month Switcher & Desktop Section Tabs (Single Row on Desktop) */}
        <div className="no-print bg-white border-b border-[#E2E8F0] px-3 sm:px-6 lg:px-8 py-2.5 lg:py-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
            <div className="w-full sm:w-auto inline-flex items-center justify-between sm:justify-start border border-[#E2E8F0] rounded-xl bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)] shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleSelectMonth(getPreviousMonthKey(activeMinute.monthKey))
                }
                className="inline-flex items-center justify-center gap-1 min-h-[42px] sm:min-h-[36px] px-3 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC] hover:text-[#0D9488] border-l border-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                title="الانتقال إلى الشهر السابق"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
                <span>السابق</span>
              </button>
              <div className="flex-1 sm:flex-initial text-center px-3 sm:px-4 py-1.5 text-sm font-bold text-slate-900 font-metric whitespace-nowrap bg-[#F8FAFC]">
                {currentMonthLabel}
              </div>
              <button
                type="button"
                onClick={() =>
                  handleSelectMonth(getNextMonthKey(activeMinute.monthKey))
                }
                className="inline-flex items-center justify-center gap-1 min-h-[42px] sm:min-h-[36px] px-3 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC] hover:text-[#0D9488] border-r border-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
                title="الانتقال أو إنشاء محضر الشهر التالي"
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Desktop Horizontal Section Tabs (Mobile uses ergonomic fixed bottom bar) */}
            <div
              role="tablist"
              aria-label="أقسام المحضر"
              className="hidden lg:flex items-center gap-1 overflow-x-auto pb-0.5 -mx-1 px-1"
            >
              {navTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    type="button"
                    aria-selected={isActive}
                    onClick={() => setActiveSection(tab.id)}
                    className={`group inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'nav-tab-active bg-[#0D9488] text-white shadow-[0_1px_3px_rgba(13,148,136,0.28)]'
                        : 'text-slate-600 hover:text-[#0D9488] hover:bg-[#0D9488]/[0.07]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 nav-icon-interactive ${
                        isActive ? 'text-white' : 'text-slate-500 group-hover:text-[#0D9488]'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{tab.label}</span>
                    {typeof tab.count === 'number' && (
                      <span
                        className={`font-metric text-[11px] px-1.5 py-0.5 rounded-full ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : tab.highlightPending
                              ? 'bg-[#FEF3C7] text-[#B45309] font-bold'
                              : 'bg-[#F1F5F9] text-slate-600'
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <main className="app-print-main flex-1 px-3 sm:px-6 lg:px-8 py-4 sm:py-5 lg:py-6 pb-24 lg:pb-8 max-w-[1360px] w-full mx-auto space-y-4 sm:space-y-5">
          {activeSection === 'invitation' && (
            <InvitationSection
              committee={activeCommittee}
              minute={activeMinute}
              previousMinute={previousMinute}
              isExactPreviousMonth={isExactPreviousMonth}
              previousCandidates={previousCandidates}
              onChangeInvitation={handleChangeInvitation}
              onClassifyCandidate={handleClassifyCandidate}
              onQuickAddCurrentTopic={handleQuickAddCurrentTopic}
              onSelectMonth={handleSelectMonth}
              onNotify={showToast}
            />
          )}

          {activeSection === 'members' && (
            <MembersSection
              members={activeMinute.members}
              currentMonthKey={activeMinute.monthKey}
              availableSourceMonths={activeCommitteeSummaries
                .filter(
                  (s) => s.monthKey !== activeMinute.monthKey && s.membersCount > 0,
                )
                .map((s) => ({
                  monthKey: s.monthKey,
                  membersCount: s.membersCount,
                }))}
              onChangeMembers={handleChangeMembers}
              onImportFromMonth={handleImportMembersFromMonth}
            />
          )}

          {activeSection === 'topics' && (
            <TopicsSection
              accomplishedTopics={activeMinute.accomplishedTopics}
              notAccomplishedTopics={activeMinute.notAccomplishedTopics}
              currentTopics={activeMinute.currentTopics}
              monthlyRecommendations={activeMinute.monthlyRecommendations ?? []}
              memberNames={memberNames}
              otherMonthsDuplicateCount={data.minutes
                .filter(
                  (m) =>
                    m.committeeId === activeCommittee.id && m.id !== activeMinute.id,
                )
                .reduce(
                  (sum, m) => sum + findMinuteDuplicateTopicIds(m).size,
                  0,
                )}
              onAddTopic={handleAddTopic}
              onUpdateTopic={handleUpdateTopic}
              onDeleteTopic={handleDeleteTopic}
              onMoveBetweenPreviousStatus={handleMoveBetweenPreviousStatus}
              onDeduplicateTopics={handleDeduplicateActiveMinute}
              onDeduplicateAllCommitteeMonths={handleDeduplicateCommitteeMinutes}
              onChangeMonthlyRecommendations={handleChangeMonthlyRecommendations}
              onExtractRecommendations={handleExtractRecommendations}
            />
          )}

          {activeSection === 'print_preview' && (
            <OfficialPrintView
              committee={activeCommittee}
              minute={activeMinute}
              previousMonthKey={previousMinute?.monthKey}
              onExportCsv={() => {
                exportMinuteTopicsCsv(activeMinute, activeCommittee.name);
                showToast('تم تصدير جداول المحضر بصيغة CSV');
              }}
            />
          )}

          {activeSection === 'archive' && (
            <ArchiveSection
              committees={data.committees}
              minutes={data.minutes}
              activeCommitteeId={activeCommittee.id}
              activeMinute={activeMinute}
              memberNames={memberNames}
              onOpenMinute={handleOpenArchivedMinute}
              onUpdateArchivedInvitation={handleUpdateArchivedInvitation}
              onUpdateArchivedTopic={handleUpdateArchivedTopic}
              onDeleteArchivedTopic={handleDeleteArchivedTopic}
              onDeleteArchivedMinute={handleDeleteMonth}
              onInsertTopicsIntoActiveMinute={handleInsertTopicsIntoActiveMinute}
              onNotify={showToast}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsSection
              committee={activeCommittee}
              monthKey={activeMinute.monthKey}
              settings={activeCommitteeSettings}
              memberNames={memberNames}
              onChangeCommitteeName={handleUpdateCommitteeName}
              onChangeSettings={handleUpdateCommitteeSettings}
              onApplyNamesToCurrentMinute={handleApplySettingsNamesToCurrentMinute}
              onApplyScheduleToCurrentMinute={handleApplyScheduleToCurrentMinute}
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (hidden on Desktop & Print) */}
      <nav
        aria-label="التنقل السريع للهاتف"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 glass-header border-t border-[#E2E8F0] pb-safe shadow-[0_-2px_10px_rgba(15,23,42,0.05)]"
      >
        <div className="grid grid-cols-6 h-16 max-w-lg mx-auto px-0.5">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  setActiveSection(tab.id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[48px] px-0.5 transition-colors cursor-pointer ${
                  isActive ? 'text-[#0D9488]' : 'text-slate-500 active:text-[#0D9488]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-2 h-[3px] rounded-b-full bg-[#0D9488]"
                  />
                )}
                <span className="relative inline-flex items-center justify-center">
                  <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
                  {tab.highlightPending && typeof tab.count === 'number' && (
                    <span className="font-metric absolute -top-1.5 -left-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#F59E0B] text-white text-[9px] font-bold flex items-center justify-center leading-none">
                      {tab.count}
                    </span>
                  )}
                </span>
                <span className="text-[9.5px] font-semibold leading-none whitespace-nowrap">
                  {tab.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <ExcelImportModal
        open={excelImportOpen}
        committees={data.committees}
        minutes={data.minutes}
        activeCommittee={activeCommittee}
        onClose={() => setExcelImportOpen(false)}
        onConfirmImport={handleConfirmExcelImport}
        onNotify={showToast}
      />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-20 lg:bottom-5 left-4 right-4 sm:right-auto sm:left-5 z-50 inline-flex items-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-2xl shadow-lg"
        >
          <AnimatedStatusCheck checked={true} size={18} />
          <span className="truncate">{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
