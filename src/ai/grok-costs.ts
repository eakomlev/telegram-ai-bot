import { config } from '../config.js';
import { moscowDateString, moscowMonthStart, moscowParts } from '../core/moscow-time.js';
import { type CostsFetch, type OrganizationCostsReport } from './openai-costs.js';

const VALIDATION_URL = 'https://management-api.x.ai/auth/management-keys/validation';

const INPUT_UNIT_TYPES = new Set(['Prompt text tokens', 'Cached prompt text tokens']);
const OUTPUT_UNIT_TYPES = new Set(['Completion text tokens', 'Reasoning text tokens']);

export type GrokUsageDataPoint = {
  timestamp?: string;
  values?: Array<number | null> | null;
};

export type GrokUsageTimeSeries = {
  group?: string[] | null;
  dataPoints?: GrokUsageDataPoint[] | null;
};

export type GrokUsageResponse = {
  timeSeries?: GrokUsageTimeSeries[] | null;
  limitReached?: boolean;
};

export type GrokManagementKeyValidation = {
  teamId?: string;
  scope?: string;
  scopeId?: string;
  scope_id?: string;
};

export type GrokCostsTotals = Omit<OrganizationCostsReport, 'periodStartMoscow'>;

function usageUrl(teamId: string): string {
  return `https://management-api.x.ai/v1/billing/teams/${encodeURIComponent(teamId)}/usage`;
}

function formatMoscowCivilTime(date: Date): string {
  const parts = moscowParts(date);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
}

function usageRequestBody(metric: 'usd' | 'units', startTime: string, endTime: string) {
  return {
    analyticsRequest: {
      timeRange: {
        startTime,
        endTime,
        timezone: 'Europe/Moscow',
      },
      timeUnit: 'TIME_UNIT_DAY',
      values: [{ name: metric, aggregation: 'AGGREGATION_SUM' }],
      groupBy: ['unit_type'],
      filters: [],
    },
  };
}

function finiteUsd(value: number | null | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return value;
}

/** Sum xAI usage series. Caller sets `periodStartMoscow`. */
export function sumGrokUsage(
  usdBody: GrokUsageResponse,
  unitsBody: GrokUsageResponse,
): GrokCostsTotals {
  let totalValue = 0;
  const byTimestamp = new Map<string, number>();

  for (const series of usdBody.timeSeries ?? []) {
    for (const point of series.dataPoints ?? []) {
      const amount = finiteUsd(point.values?.[0]);
      if (amount === undefined) continue;
      totalValue += amount;
      if (typeof point.timestamp === 'string') {
        byTimestamp.set(point.timestamp, (byTimestamp.get(point.timestamp) ?? 0) + amount);
      }
    }
  }

  let daysWithData = 0;
  for (const amount of byTimestamp.values()) {
    if (amount > 0) daysWithData += 1;
  }

  let inputTokens = 0;
  let outputTokens = 0;
  for (const series of unitsBody.timeSeries ?? []) {
    const unitType = series.group?.[0];
    const target = INPUT_UNIT_TYPES.has(unitType ?? '')
      ? 'input'
      : OUTPUT_UNIT_TYPES.has(unitType ?? '')
        ? 'output'
        : null;
    if (!target) continue;
    for (const point of series.dataPoints ?? []) {
      const raw = point.values?.[0];
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) continue;
      const tokens = Math.floor(raw);
      if (target === 'input') inputTokens += tokens;
      else outputTokens += tokens;
    }
  }

  return {
    totalValue,
    currency: 'usd',
    daysWithData,
    inputTokens,
    outputTokens,
    truncated: usdBody.limitReached === true || unitsBody.limitReached === true,
  };
}

function teamIdFromValidation(body: GrokManagementKeyValidation): string {
  const teamId = body.teamId?.trim() ?? '';
  if (teamId) return teamId;
  if (body.scope === 'SCOPE_TEAM') {
    const scopeId = body.scopeId?.trim() || body.scope_id?.trim() || '';
    if (scopeId) return scopeId;
  }
  throw new Error('GROK_TEAM_ID is required when the management key is not scoped to a team');
}

async function discoverTeamId(
  managementApiKey: string,
  timeoutMs: number,
  fetchImpl: CostsFetch,
): Promise<string> {
  const response = await fetchImpl(VALIDATION_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${managementApiKey}`,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Grok management key validation failed with status ${response.status}`);
  }
  const body = (await response.json()) as GrokManagementKeyValidation;
  return teamIdFromValidation(body ?? {});
}

async function postUsage(
  url: string,
  managementApiKey: string,
  body: ReturnType<typeof usageRequestBody>,
  timeoutMs: number,
  fetchImpl: CostsFetch,
): Promise<GrokUsageResponse> {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${managementApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Grok usage API failed with status ${response.status}`);
  }
  return (await response.json()) as GrokUsageResponse;
}

/**
 * Month-to-date Grok spend for the current Moscow calendar month via the
 * xAI Management usage API. Does not call invoice or prepaid endpoints.
 */
export async function fetchGrokCostsMtd(opts?: {
  now?: Date;
  managementApiKey?: string;
  teamId?: string;
  timeoutMs?: number;
  fetchImpl?: CostsFetch;
}): Promise<OrganizationCostsReport> {
  const now = opts?.now ?? new Date();
  const managementApiKey = (opts?.managementApiKey ?? config.GROK_MANAGEMENT_API_KEY).trim();
  if (!managementApiKey) {
    throw new Error('GROK_MANAGEMENT_API_KEY is not configured');
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? config.OPENAI_TIMEOUT_MS;
  let teamId = (opts?.teamId ?? config.GROK_TEAM_ID).trim();
  if (!teamId) {
    teamId = await discoverTeamId(managementApiKey, timeoutMs, fetchImpl);
  }

  const periodStart = moscowMonthStart(now);
  const startUnix = Math.floor(periodStart.getTime() / 1000);
  const endUnix = Math.floor(now.getTime() / 1000);
  if (endUnix <= startUnix) {
    return {
      periodStartMoscow: moscowDateString(periodStart),
      totalValue: 0,
      currency: 'usd',
      daysWithData: 0,
      inputTokens: 0,
      outputTokens: 0,
      truncated: false,
    };
  }

  const startTime = formatMoscowCivilTime(periodStart);
  const endTime = formatMoscowCivilTime(now);
  const url = usageUrl(teamId);
  const [usdBody, unitsBody] = await Promise.all([
    postUsage(url, managementApiKey, usageRequestBody('usd', startTime, endTime), timeoutMs, fetchImpl),
    postUsage(url, managementApiKey, usageRequestBody('units', startTime, endTime), timeoutMs, fetchImpl),
  ]);

  return {
    ...sumGrokUsage(usdBody, unitsBody),
    periodStartMoscow: moscowDateString(periodStart),
  };
}
