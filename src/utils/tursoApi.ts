import {
  Committee,
  MinuteSummary,
  MonthlyMinute,
} from '../types/minutes';

export type StorageBackendMode = 'local' | 'turso';

export interface BootstrapResponse {
  mode: StorageBackendMode;
  committees?: Committee[];
  minutes?: MonthlyMinute[];
  summaries?: MinuteSummary[];
  totalMinutesCount?: number;
  activeCommitteeId?: string | null;
}

export interface MinutesWindowResponse {
  mode: StorageBackendMode;
  minutes: MonthlyMinute[];
  summaries?: MinuteSummary[];
}

export interface ArchiveResponse {
  mode: StorageBackendMode;
  minutes: MonthlyMinute[];
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `API request failed (${response.status})`);
  }
  return data;
}

export async function fetchTursoBootstrap(
  committeeId?: string,
  monthKey?: string,
): Promise<BootstrapResponse> {
  const params = new URLSearchParams();
  if (committeeId) params.set('committeeId', committeeId);
  if (monthKey) params.set('monthKey', monthKey);
  const qs = params.toString();
  const res = await fetch(`/api/bootstrap${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  return parseApiResponse<BootstrapResponse>(res);
}

export async function fetchTursoMinutesWindow(
  committeeId: string,
  monthKey?: string,
  includeSummaries = false,
): Promise<MinutesWindowResponse> {
  const params = new URLSearchParams({ committeeId });
  if (monthKey) params.set('monthKey', monthKey);
  if (includeSummaries) params.set('includeSummaries', '1');
  const res = await fetch(`/api/minutes?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  return parseApiResponse<MinutesWindowResponse>(res);
}

export async function fetchTursoArchive(filters?: {
  committeeId?: string;
  year?: string;
}): Promise<ArchiveResponse> {
  const params = new URLSearchParams();
  if (filters?.committeeId) params.set('committeeId', filters.committeeId);
  if (filters?.year) params.set('year', filters.year);
  const qs = params.toString();
  const res = await fetch(`/api/archive${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  return parseApiResponse<ArchiveResponse>(res);
}

export async function saveCommitteeToTurso(
  committee: Committee,
  initialMinute?: MonthlyMinute,
): Promise<void> {
  const res = await fetch('/api/committees', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      committee,
      ...(initialMinute ? { initialMinute } : {}),
    }),
  });
  await parseApiResponse<{ saved?: boolean }>(res);
}

export async function deleteCommitteeFromTurso(committeeId: string): Promise<void> {
  const params = new URLSearchParams({ id: committeeId });
  const res = await fetch(`/api/committees?${params.toString()}`, {
    method: 'DELETE',
  });
  await parseApiResponse<{ deleted?: boolean }>(res);
}

export async function saveMinuteToTurso(minute: MonthlyMinute): Promise<void> {
  const res = await fetch('/api/minutes', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ minute }),
  });
  await parseApiResponse<{ saved?: boolean }>(res);
}

export async function deleteMinuteFromTurso(minuteId: string): Promise<void> {
  const params = new URLSearchParams({ id: minuteId });
  const res = await fetch(`/api/minutes?${params.toString()}`, {
    method: 'DELETE',
  });
  await parseApiResponse<{ deleted?: boolean }>(res);
}

export async function restoreBackupToTurso(
  committees: Committee[],
  minutes: MonthlyMinute[],
  seedIfEmptyOnly = false,
): Promise<{ applied: boolean }> {
  const res = await fetch('/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ committees, minutes, seedIfEmptyOnly }),
  });
  return parseApiResponse<{ applied: boolean }>(res);
}
