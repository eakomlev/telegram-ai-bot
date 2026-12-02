import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fetchGrokCostsMtd,
  sumGrokUsage,
  type GrokUsageResponse,
} from '../src/ai/grok-costs.js';
import { formatOrganizationCostsReport, type CostsFetch } from '../src/ai/openai-costs.js';

const DAY1 = '2026-12-01T00:00:00Z';
const DAY2 = '2026-12-02T00:00:00Z';
const NOW = new Date('2026-12-02T13:13:00.000Z');
const MANAGEMENT_KEY = 'mgmt-test-key';

const fixtureUsd: GrokUsageResponse = {
  timeSeries: [
    {
      group: ['Prompt text tokens'],
      dataPoints: [{ timestamp: DAY1, values: [1.5, 50] }],
    },
    {
      group: ['Generated image'],
      dataPoints: [{ timestamp: DAY2, values: [0.14, 9] }],
    },
  ],
};

const fixtureUnits: GrokUsageResponse = {
  timeSeries: [
    {
      group: ['Prompt text tokens'],
      dataPoints: [{ timestamp: DAY1, values: [100.9, 1000] }],
    },
    {
      group: ['Cached prompt text tokens'],
      dataPoints: [{ timestamp: DAY1, values: [10] }],
    },
    {
      group: ['Completion text tokens'],
      dataPoints: [{ timestamp: DAY2, values: [20] }],
    },
    {
      group: ['Reasoning text tokens'],
      dataPoints: [{ timestamp: DAY2, values: [5.5] }],
    },
    {
      group: ['Generated image'],
      dataPoints: [{ timestamp: DAY2, values: [3] }],
    },
  ],
};

test('sumGrokUsage totals text tokens and usd, including image usd only', () => {
  const totals = sumGrokUsage(fixtureUsd, fixtureUnits);
  assert.equal(totals.inputTokens, 110);
  assert.equal(totals.outputTokens, 25);
  assert.ok(Math.abs(totals.totalValue - 1.64) < 1e-9);
  assert.equal(totals.daysWithData, 2);
  assert.equal(totals.truncated, false);
  assert.equal(totals.currency, 'usd');
});

test('sumGrokUsage marks truncated when either body sets limitReached', () => {
  const empty: GrokUsageResponse = { timeSeries: [] };
  const withUsd = sumGrokUsage(
    {
      limitReached: true,
      timeSeries: [{ dataPoints: [{ timestamp: 'd', values: [2] }] }],
    },
    { timeSeries: [{ group: ['Prompt text tokens'], dataPoints: [{ values: [4] }] }] },
  );
  assert.equal(withUsd.truncated, true);
  assert.equal(withUsd.totalValue, 2);
  assert.equal(withUsd.inputTokens, 4);

  assert.equal(sumGrokUsage(empty, { ...empty, limitReached: true }).truncated, true);
  assert.equal(sumGrokUsage(empty, empty).truncated, false);
  assert.equal(sumGrokUsage({ ...empty, limitReached: false }, empty).truncated, false);
});

test('sumGrokUsage ignores non-finite and negative usd and units', () => {
  const usd: GrokUsageResponse = {
    timeSeries: [
      {
        dataPoints: [
          { timestamp: 'day', values: [1.25, 9] },
          { timestamp: 'day', values: [-4] },
          { timestamp: 'day', values: [Number.NaN] },
          { timestamp: 'day', values: [Number.POSITIVE_INFINITY] },
          { timestamp: 'zero', values: [0] },
          { timestamp: 'neg', values: [-0.5] },
          { values: [0.25] },
          { timestamp: 'bad', values: [null] },
        ],
      },
    ],
  };
  const units: GrokUsageResponse = {
    timeSeries: [
      {
        group: ['Prompt text tokens'],
        dataPoints: [
          { values: [10.9] },
          { values: [-2] },
          { values: [Number.NaN] },
          { values: [0] },
        ],
      },
      {
        group: ['prompt text tokens'],
        dataPoints: [{ values: [100] }],
      },
      {
        group: ['Cached prompt text tokens'],
        dataPoints: [{ values: [1.2] }],
      },
      {
        group: ['Completion text tokens'],
        dataPoints: [{ values: [3.9] }, { values: [Number.NEGATIVE_INFINITY] }],
      },
      {
        group: ['Reasoning text tokens'],
        dataPoints: [{ values: [-8] }, { values: [0.2] }],
      },
      {
        group: ['Generated image'],
        dataPoints: [{ values: [7] }],
      },
      {
        group: ['Other', 'Prompt text tokens'],
        dataPoints: [{ values: [40] }],
      },
    ],
  };
  const totals = sumGrokUsage(usd, units);
  assert.ok(Math.abs(totals.totalValue - 1.5) < 1e-9);
  assert.equal(totals.daysWithData, 1);
  assert.equal(totals.inputTokens, 11);
  assert.equal(totals.outputTokens, 3);
  assert.equal(totals.currency, 'usd');
});

type UsageBody = {
  analyticsRequest: {
    timeRange: { startTime: string; endTime: string; timezone: string };
    timeUnit: string;
    values: Array<{ name: string; aggregation: string }>;
    groupBy: string[];
    filters: unknown[];
  };
};

type RecordedCall = {
  url: string;
  method: string;
  authorization: string | null;
  body: UsageBody | undefined;
};

function recordedFetch(
  calls: RecordedCall[],
  onCall: (call: RecordedCall) => Response | Promise<Response>,
): CostsFetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    const rawBody = init?.body;
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      authorization: headers.get('authorization'),
      body: typeof rawBody === 'string' ? JSON.parse(rawBody) as UsageBody : undefined,
    };
    calls.push(call);
    return onCall(call);
  };
}

function emptyUsageResponse(): Response {
  return new Response(JSON.stringify({ timeSeries: [], limitReached: false }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

test('fetchGrokCostsMtd posts usd and units when teamId is set', async () => {
  const calls: RecordedCall[] = [];
  const fetchImpl = recordedFetch(calls, () => emptyUsageResponse());
  const report = await fetchGrokCostsMtd({
    now: NOW,
    managementApiKey: MANAGEMENT_KEY,
    teamId: 'team-1',
    fetchImpl,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls.every((call) => call.method === 'POST'), true);
  assert.equal(calls.some((call) => call.url.includes('validation')), false);
  assert.equal(calls.every((call) => call.authorization === `Bearer ${MANAGEMENT_KEY}`), true);
  assert.equal(calls.every((call) => !call.url.includes(MANAGEMENT_KEY)), true);
  assert.equal(calls.every((call) => !call.url.includes('api.openai.com')), true);
  assert.equal(calls.every((call) => !call.url.includes('openai.com')), true);

  const names = calls.map((call) => call.body?.analyticsRequest.values[0]?.name).sort();
  assert.deepEqual(names, ['units', 'usd']);
  for (const call of calls) {
    const metric = call.body?.analyticsRequest.values[0]?.name;
    assert.ok(metric === 'usd' || metric === 'units');
    assert.equal(call.url, 'https://management-api.x.ai/v1/billing/teams/team-1/usage');
    assert.deepEqual(call.body, {
      analyticsRequest: {
        timeRange: {
          startTime: '2026-12-01 00:00:00',
          endTime: '2026-12-02 16:13:00',
          timezone: 'Europe/Moscow',
        },
        timeUnit: 'TIME_UNIT_DAY',
        values: [{ name: metric, aggregation: 'AGGREGATION_SUM' }],
        groupBy: ['unit_type'],
        filters: [],
      },
    });
    assert.match(call.body?.analyticsRequest.timeRange.startTime ?? '', /-01 00:00:00$/);
  }
  assert.equal(report.periodStartMoscow, '2026-12-01');
  assert.equal(report.totalValue, 0);
  assert.equal(report.currency, 'usd');
});

test('fetchGrokCostsMtd discovers teamId from the management key', async () => {
  const calls: RecordedCall[] = [];
  const fetchImpl = recordedFetch(calls, (call) => {
    if (call.url.endsWith('/auth/management-keys/validation')) {
      return new Response(JSON.stringify({
        teamId: '  team-from-key  ',
        scope: 'SCOPE_TEAM',
        scopeId: 'ignored-scope',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return emptyUsageResponse();
  });

  await fetchGrokCostsMtd({
    now: NOW,
    managementApiKey: MANAGEMENT_KEY,
    teamId: '',
    fetchImpl,
  });

  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[0]?.url, 'https://management-api.x.ai/auth/management-keys/validation');
  assert.equal(calls[0]?.authorization, `Bearer ${MANAGEMENT_KEY}`);
  assert.equal(calls.length, 3);
  assert.equal(calls[1]?.method, 'POST');
  assert.equal(calls[2]?.method, 'POST');
  assert.equal(
    calls[1]?.url,
    'https://management-api.x.ai/v1/billing/teams/team-from-key/usage',
  );
  assert.equal(calls[2]?.url, calls[1]?.url);
});

test('fetchGrokCostsMtd uses scopeId or scope_id for a team-scoped key', async () => {
  const fromScopeId: RecordedCall[] = [];
  await fetchGrokCostsMtd({
    now: NOW,
    managementApiKey: MANAGEMENT_KEY,
    teamId: '',
    fetchImpl: recordedFetch(fromScopeId, (call) => {
      if (call.method === 'GET') {
        return new Response(JSON.stringify({
          teamId: '   ',
          scope: 'SCOPE_TEAM',
          scopeId: '  from-scope  ',
          scope_id: 'from-snake',
        }), { status: 200 });
      }
      return emptyUsageResponse();
    }),
  });
  assert.equal(
    fromScopeId[1]?.url,
    'https://management-api.x.ai/v1/billing/teams/from-scope/usage',
  );

  const fromSnake: RecordedCall[] = [];
  await fetchGrokCostsMtd({
    now: NOW,
    managementApiKey: MANAGEMENT_KEY,
    teamId: '',
    fetchImpl: recordedFetch(fromSnake, (call) => {
      if (call.method === 'GET') {
        return new Response(JSON.stringify({
          scope: 'SCOPE_TEAM',
          scope_id: '  from-snake  ',
        }), { status: 200 });
      }
      return emptyUsageResponse();
    }),
  });
  assert.equal(
    fromSnake[1]?.url,
    'https://management-api.x.ai/v1/billing/teams/from-snake/usage',
  );
});

test('fetchGrokCostsMtd does not read the body when usage returns HTTP 401', async () => {
  let jsonCalls = 0;
  const fetchImpl: CostsFetch = async () => ({
    ok: false,
    status: 401,
    json: async () => {
      jsonCalls += 1;
      return {};
    },
  } as Response);

  await assert.rejects(
    () => fetchGrokCostsMtd({
      now: NOW,
      managementApiKey: MANAGEMENT_KEY,
      teamId: 'team-1',
      fetchImpl,
    }),
    { message: 'Grok usage API failed with status 401' },
  );
  assert.equal(jsonCalls, 0);
});

test('fetchGrokCostsMtd throws before fetch when the management key is empty', async () => {
  let fetches = 0;
  const fetchImpl: CostsFetch = async () => {
    fetches += 1;
    throw new Error('fetched');
  };
  for (const managementApiKey of ['', '   ']) {
    await assert.rejects(
      () => fetchGrokCostsMtd({ managementApiKey, teamId: 'team-1', fetchImpl }),
      { message: 'GROK_MANAGEMENT_API_KEY is not configured' },
    );
  }
  assert.equal(fetches, 0);
});

test('fetchGrokCostsMtd requires GROK_TEAM_ID for an organization-scoped key', async () => {
  let jsonCalls = 0;
  const calls: string[] = [];
  const fetchImpl: CostsFetch = async (input) => {
    calls.push(String(input));
    return {
      ok: true,
      status: 200,
      json: async () => {
        jsonCalls += 1;
        return { scope: 'SCOPE_ORGANIZATION' };
      },
    } as Response;
  };

  await assert.rejects(
    () => fetchGrokCostsMtd({
      now: NOW,
      managementApiKey: MANAGEMENT_KEY,
      teamId: '',
      fetchImpl,
    }),
    /GROK_TEAM_ID/,
  );
  assert.equal(jsonCalls, 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? '', /\/auth\/management-keys\/validation$/);
});

test('validation HTTP error does not read the body', async () => {
  let jsonCalls = 0;
  const fetchImpl: CostsFetch = async () => ({
    ok: false,
    status: 403,
    json: async () => {
      jsonCalls += 1;
      return { teamId: 'should-not-read' };
    },
  } as Response);

  await assert.rejects(
    () => fetchGrokCostsMtd({
      managementApiKey: MANAGEMENT_KEY,
      teamId: '',
      fetchImpl,
    }),
    { message: 'Grok management key validation failed with status 403' },
  );
  assert.equal(jsonCalls, 0);
});

test('fetchGrokCostsMtd returns a zero report at the Moscow month boundary', async () => {
  let fetches = 0;
  const fetchImpl: CostsFetch = async () => {
    fetches += 1;
    throw new Error('fetched');
  };
  const report = await fetchGrokCostsMtd({
    now: new Date('2026-11-30T21:00:00.000Z'),
    managementApiKey: MANAGEMENT_KEY,
    teamId: 'team-1',
    fetchImpl,
  });
  assert.equal(fetches, 0);
  assert.deepEqual(report, {
    periodStartMoscow: '2026-12-01',
    totalValue: 0,
    currency: 'usd',
    daysWithData: 0,
    inputTokens: 0,
    outputTokens: 0,
    truncated: false,
  });
});

test('formatOrganizationCostsReport labels Grok on the first line', () => {
  const text = formatOrganizationCostsReport({
    periodStartMoscow: '2026-12-01',
    totalValue: 1.64,
    currency: 'usd',
    daysWithData: 2,
    inputTokens: 110,
    outputTokens: 25,
    truncated: false,
  }, 'Grok');
  assert.equal(text.split('\n')[0], 'Статистика по Grok');
});
