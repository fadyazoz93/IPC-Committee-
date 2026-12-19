import { createClient, type Client, type InStatement } from '@libsql/client/web';
import type {
  Committee,
  CommitteeSettings,
  MinuteSummary,
  MonthlyMinute,
} from '../src/types/minutes.js';

let cachedClient: Client | null = null;
let cachedClientKey = '';
let schemaReadyPromise: Promise<void> | null = null;

function getTursoEnv(): { url: string; authToken?: string } | null {
  const url = process.env.TURSO_DATABASE_URL?.trim() ?? '';
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim() || undefined;
  if (!url) return null;
  if (
    !url.startsWith('libsql://') &&
    !url.startsWith('https://') &&
    !url.startsWith('http://') &&
    !url.startsWith('wss://') &&
    !url.startsWith('ws://')
  ) {
    return null;
  }
  return { url, authToken };
}

export function isTursoConfigured(): boolean {
  return getTursoEnv() !== null;
}

export function getTursoClient(): Client {
  const env = getTursoEnv();
  if (!env) {
    throw new Error('TURSO_NOT_CONFIGURED');
  }

  const key = `${env.url}::${env.authToken ? 'auth' : 'noauth'}`;
  if (cachedClient && cachedClientKey === key) {
    return cachedClient;
  }

  cachedClient = createClient({
    url: env.url,
    authToken: env.authToken,
  });
  cachedClientKey = key;
  schemaReadyPromise = null;
  return cachedClient;
}

/**
 * Schema and covering indexes engineered specifically to minimize Turso row reads:
 * 1. One row per MonthlyMinute (stores nested topics/members/invitation as JSON)
 *    instead of 25+ normalized rows per minute -> ~20x fewer row reads per load.
 * 2. UNIQUE index (committee_id, month_key DESC) -> index seeks for current + previous
 *    month queries read at most 2 rows instead of scanning the table.
 * 3. Covering index (committee_id, month_key DESC, id, meeting_number, meeting_date,
 *    topics_count, members_count, updated_at) -> serves sidebar month listings directly
 *    from index pages without reading payload_json blobs.
 * 4. Index (month_key DESC, committee_id) -> optimizes Archive sorting & year-range queries.
 */
const SCHEMA_STATEMENTS: InStatement[] = [
  `CREATE TABLE IF NOT EXISTS committees (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    organization TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    settings_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS monthly_minutes (
    id TEXT PRIMARY KEY,
    committee_id TEXT NOT NULL,
    month_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    meeting_number TEXT NOT NULL DEFAULT '',
    meeting_date TEXT NOT NULL DEFAULT '',
    topics_count INTEGER NOT NULL DEFAULT 0,
    members_count INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_committees_created_at
    ON committees (created_at ASC, id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_minutes_committee_month
    ON monthly_minutes (committee_id, month_key DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_minutes_committee_summary
    ON monthly_minutes (committee_id, month_key DESC, id, meeting_number, meeting_date, topics_count, members_count, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_minutes_month_key_desc
    ON monthly_minutes (month_key DESC, committee_id)`,
];

export async function ensureTursoSchema(): Promise<void> {
  if (schemaReadyPromise) {
    return schemaReadyPromise;
  }

  const client = getTursoClient();
  schemaReadyPromise = (async () => {
    try {
      await client.batch(SCHEMA_STATEMENTS, 'write');
    } catch (err) {
      schemaReadyPromise = null;
      throw err;
    }
  })();

  return schemaReadyPromise;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapCommitteeRow(row: Record<string, unknown>): Committee {
  const settings = safeJsonParse<CommitteeSettings | undefined>(
    row.settings_json,
    undefined,
  );
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    organization: String(row.organization ?? ''),
    description: String(row.description ?? ''),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    ...(settings ? { settings } : {}),
  };
}

function mapMinuteRow(row: Record<string, unknown>): MonthlyMinute | null {
  const payload = safeJsonParse<Partial<MonthlyMinute> | null>(row.payload_json, null);
  if (!payload || !payload.invitation) return null;

  return {
    id: String(row.id),
    committeeId: String(row.committee_id),
    monthKey: String(row.month_key),
    status: row.status === 'approved' ? 'approved' : 'draft',
    invitation: payload.invitation,
    members: Array.isArray(payload.members) ? payload.members : [],
    accomplishedTopics: Array.isArray(payload.accomplishedTopics)
      ? payload.accomplishedTopics
      : [],
    notAccomplishedTopics: Array.isArray(payload.notAccomplishedTopics)
      ? payload.notAccomplishedTopics
      : [],
    currentTopics: Array.isArray(payload.currentTopics) ? payload.currentTopics : [],
    monthlyRecommendations: Array.isArray(payload.monthlyRecommendations)
      ? payload.monthlyRecommendations
      : [],
    skippedPreviousTopicIds: Array.isArray(payload.skippedPreviousTopicIds)
      ? payload.skippedPreviousTopicIds
      : [],
    updatedAt: String(row.updated_at ?? payload.updatedAt ?? new Date().toISOString()),
  };
}

function mapSummaryRow(row: Record<string, unknown>): MinuteSummary {
  return {
    id: String(row.id),
    committeeId: String(row.committee_id),
    monthKey: String(row.month_key),
    meetingNumber: String(row.meeting_number ?? ''),
    meetingDate: String(row.meeting_date ?? ''),
    topicsCount: Number(row.topics_count ?? 0),
    membersCount: Number(row.members_count ?? 0),
    updatedAt: String(row.updated_at ?? ''),
  };
}

function buildMinuteUpsertStatement(minute: MonthlyMinute): InStatement {
  const topicsCount =
    minute.accomplishedTopics.length +
    minute.notAccomplishedTopics.length +
    minute.currentTopics.length;
  const membersCount = minute.members.length;
  const payloadJson = JSON.stringify({
    invitation: minute.invitation,
    members: minute.members,
    accomplishedTopics: minute.accomplishedTopics,
    notAccomplishedTopics: minute.notAccomplishedTopics,
    currentTopics: minute.currentTopics,
    monthlyRecommendations: minute.monthlyRecommendations ?? [],
    skippedPreviousTopicIds: minute.skippedPreviousTopicIds ?? [],
  });
  const updatedAt = minute.updatedAt || new Date().toISOString();

  return {
    sql: `INSERT INTO monthly_minutes (
      id, committee_id, month_key, status, meeting_number, meeting_date,
      topics_count, members_count, payload_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(committee_id, month_key) DO UPDATE SET
      id = excluded.id,
      status = excluded.status,
      meeting_number = excluded.meeting_number,
      meeting_date = excluded.meeting_date,
      topics_count = excluded.topics_count,
      members_count = excluded.members_count,
      payload_json = excluded.payload_json,
      updated_at = excluded.updated_at`,
    args: [
      minute.id,
      minute.committeeId,
      minute.monthKey,
      minute.status === 'approved' ? 'approved' : 'draft',
      minute.invitation.meetingNumber ?? '',
      minute.invitation.date ?? '',
      topicsCount,
      membersCount,
      payloadJson,
      updatedAt,
    ],
  };
}

function buildCommitteeUpsertStatement(committee: Committee): InStatement {
  const now = new Date().toISOString();
  return {
    sql: `INSERT INTO committees (
      id, name, organization, description, settings_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      organization = excluded.organization,
      description = excluded.description,
      settings_json = excluded.settings_json,
      updated_at = excluded.updated_at`,
    args: [
      committee.id,
      committee.name,
      committee.organization ?? '',
      committee.description ?? '',
      committee.settings ? JSON.stringify(committee.settings) : null,
      committee.createdAt || now,
      now,
    ],
  };
}

/**
 * Low-read bootstrap:
 * - Reads committees (indexed by created_at ASC)
 * - Reads ONLY the active committee's latest 2 full minutes (current + previous for carry-over)
 *   using idx_minutes_committee_month (at most 2 rows read)
 * - Reads lightweight month summaries for the active committee from the covering index
 *   idx_minutes_committee_summary (no payload_json heap reads)
 */
export async function fetchBootstrapData(
  requestedCommitteeId?: string,
  requestedMonthKey?: string,
): Promise<{
  committees: Committee[];
  minutes: MonthlyMinute[];
  summaries: MinuteSummary[];
  totalMinutesCount: number;
  activeCommitteeId: string | null;
}> {
  await ensureTursoSchema();
  const client = getTursoClient();

  const committeesRes = await client.execute(
    `SELECT id, name, organization, description, settings_json, created_at
     FROM committees
     ORDER BY created_at ASC, id ASC`,
  );

  const committees = committeesRes.rows.map((r) =>
    mapCommitteeRow(r as unknown as Record<string, unknown>),
  );

  if (committees.length === 0) {
    return {
      committees: [],
      minutes: [],
      summaries: [],
      totalMinutesCount: 0,
      activeCommitteeId: null,
    };
  }

  const targetCommittee =
    (requestedCommitteeId
      ? committees.find((c) => c.id === requestedCommitteeId)
      : undefined) ?? committees[0];

  const batchQueries: InStatement[] = [
    // Covering index scan: reads only active committee's lightweight summary metadata
    {
      sql: `SELECT id, committee_id, month_key, meeting_number, meeting_date,
                   topics_count, members_count, updated_at
            FROM monthly_minutes
            WHERE committee_id = ?
            ORDER BY month_key DESC`,
      args: [targetCommittee.id],
    },
    // Index seek on idx_minutes_committee_month: reads at most 2 full rows (current + previous)
    requestedMonthKey
      ? {
          sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
                FROM monthly_minutes
                WHERE committee_id = ? AND month_key <= ?
                ORDER BY month_key DESC
                LIMIT 2`,
          args: [targetCommittee.id, requestedMonthKey],
        }
      : {
          sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
                FROM monthly_minutes
                WHERE committee_id = ?
                ORDER BY month_key DESC
                LIMIT 2`,
          args: [targetCommittee.id],
        },
    // Lightweight index count using covering index (only counts index entries)
    {
      sql: `SELECT COUNT(id) AS total FROM monthly_minutes`,
      args: [],
    },
  ];

  const [summariesRes, activeMinutesRes, countRes] = await client.batch(
    batchQueries,
    'read',
  );

  const summaries = summariesRes.rows.map((r) =>
    mapSummaryRow(r as unknown as Record<string, unknown>),
  );
  const minutes = activeMinutesRes.rows
    .map((r) => mapMinuteRow(r as unknown as Record<string, unknown>))
    .filter((m): m is MonthlyMinute => m !== null);
  const totalMinutesCount = Number(
    (countRes.rows[0] as unknown as Record<string, unknown> | undefined)?.total ??
      summaries.length,
  );

  return {
    committees,
    minutes,
    summaries,
    totalMinutesCount,
    activeCommitteeId: targetCommittee.id,
  };
}

/**
 * Targeted month fetch (uses idx_minutes_committee_month):
 * Reads at most 2 rows (requested month + closest previous month for carry-over)
 * plus optional summaries if switching committees.
 */
export async function fetchMinutesWindow(
  committeeId: string,
  monthKey?: string,
  includeSummaries = false,
): Promise<{
  minutes: MonthlyMinute[];
  summaries?: MinuteSummary[];
}> {
  await ensureTursoSchema();
  const client = getTursoClient();

  const windowQuery: InStatement = monthKey
    ? {
        sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
              FROM monthly_minutes
              WHERE committee_id = ? AND month_key <= ?
              ORDER BY month_key DESC
              LIMIT 2`,
        args: [committeeId, monthKey],
      }
    : {
        sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
              FROM monthly_minutes
              WHERE committee_id = ?
              ORDER BY month_key DESC
              LIMIT 2`,
        args: [committeeId],
      };

  if (!includeSummaries) {
    const res = await client.execute(windowQuery);
    const minutes = res.rows
      .map((r) => mapMinuteRow(r as unknown as Record<string, unknown>))
      .filter((m): m is MonthlyMinute => m !== null);
    return { minutes };
  }

  const [windowRes, summariesRes] = await client.batch(
    [
      windowQuery,
      {
        sql: `SELECT id, committee_id, month_key, meeting_number, meeting_date,
                     topics_count, members_count, updated_at
              FROM monthly_minutes
              WHERE committee_id = ?
              ORDER BY month_key DESC`,
        args: [committeeId],
      },
    ],
    'read',
  );

  return {
    minutes: windowRes.rows
      .map((r) => mapMinuteRow(r as unknown as Record<string, unknown>))
      .filter((m): m is MonthlyMinute => m !== null),
    summaries: summariesRes.rows.map((r) =>
      mapSummaryRow(r as unknown as Record<string, unknown>),
    ),
  };
}

/**
 * On-demand Archive query (called ONLY when user opens the Archive tab or exports backup).
 * Supports indexed filtering by committeeId and/or year to avoid scanning unrelated rows.
 */
export async function fetchArchiveMinutes(filters?: {
  committeeId?: string;
  year?: string;
}): Promise<MonthlyMinute[]> {
  await ensureTursoSchema();
  const client = getTursoClient();

  const committeeId = filters?.committeeId?.trim();
  const year = filters?.year?.trim();

  let statement: InStatement;
  if (committeeId && year) {
    // Uses idx_minutes_committee_month range seek
    statement = {
      sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
            FROM monthly_minutes
            WHERE committee_id = ? AND month_key >= ? AND month_key <= ?
            ORDER BY month_key DESC`,
      args: [committeeId, `${year}-01`, `${year}-12`],
    };
  } else if (committeeId) {
    // Uses idx_minutes_committee_month
    statement = {
      sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
            FROM monthly_minutes
            WHERE committee_id = ?
            ORDER BY month_key DESC`,
      args: [committeeId],
    };
  } else if (year) {
    // Uses idx_minutes_month_key_desc range seek
    statement = {
      sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
            FROM monthly_minutes
            WHERE month_key >= ? AND month_key <= ?
            ORDER BY month_key DESC`,
      args: [`${year}-01`, `${year}-12`],
    };
  } else {
    // Uses idx_minutes_month_key_desc
    statement = {
      sql: `SELECT id, committee_id, month_key, status, payload_json, updated_at
            FROM monthly_minutes
            ORDER BY month_key DESC`,
      args: [],
    };
  }

  const res = await client.execute(statement);
  return res.rows
    .map((r) => mapMinuteRow(r as unknown as Record<string, unknown>))
    .filter((m): m is MonthlyMinute => m !== null);
}

export async function upsertCommitteeInTurso(
  committee: Committee,
  initialMinute?: MonthlyMinute,
): Promise<void> {
  await ensureTursoSchema();
  const client = getTursoClient();

  if (initialMinute) {
    await client.batch(
      [
        buildCommitteeUpsertStatement(committee),
        buildMinuteUpsertStatement(initialMinute),
      ],
      'write',
    );
    return;
  }

  await client.execute(buildCommitteeUpsertStatement(committee));
}

export async function upsertMinuteInTurso(minute: MonthlyMinute): Promise<void> {
  await ensureTursoSchema();
  const client = getTursoClient();
  await client.execute(buildMinuteUpsertStatement(minute));
}

export async function deleteMinuteInTurso(minuteId: string): Promise<void> {
  await ensureTursoSchema();
  const client = getTursoClient();
  await client.execute({
    sql: `DELETE FROM monthly_minutes WHERE id = ?`,
    args: [minuteId],
  });
}

export async function deleteCommitteeInTurso(committeeId: string): Promise<void> {
  await ensureTursoSchema();
  const client = getTursoClient();
  await client.batch(
    [
      {
        sql: `DELETE FROM monthly_minutes WHERE committee_id = ?`,
        args: [committeeId],
      },
      {
        sql: `DELETE FROM committees WHERE id = ?`,
        args: [committeeId],
      },
    ],
    'write',
  );
}

export async function restoreFullBackupToTurso(
  committees: Committee[],
  minutes: MonthlyMinute[],
  seedIfEmptyOnly = false,
): Promise<{ applied: boolean }> {
  await ensureTursoSchema();
  const client = getTursoClient();

  if (seedIfEmptyOnly) {
    // Index-only single-row check (reads at most 1 row)
    const existing = await client.execute(`SELECT id FROM committees LIMIT 1`);
    if (existing.rows.length > 0) {
      return { applied: false };
    }
  }

  const statements: InStatement[] = [];
  if (!seedIfEmptyOnly) {
    statements.push(`DELETE FROM monthly_minutes`);
    statements.push(`DELETE FROM committees`);
  }

  for (const committee of committees) {
    statements.push(buildCommitteeUpsertStatement(committee));
  }
  for (const minute of minutes) {
    statements.push(buildMinuteUpsertStatement(minute));
  }

  if (statements.length > 0) {
    await client.batch(statements, 'write');
  }

  return { applied: true };
}
