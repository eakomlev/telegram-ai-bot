import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiUsage,
  estimateImageCostUsd,
  estimateTextCostUsd,
  formatOwnerStatsReport,
  formatUsd,
  formatUsageReport,
  ownerAllTimeTotals,
} from '../src/ai/usage.js';

test('estimates text cost from env prices', () => {
  // 1M in + 1M out at setup-env rates 1 / 5 (gpt-6.1-terra)
  assert.equal(estimateTextCostUsd(1_000_000, 1_000_000), 6);
  assert.ok(Math.abs(estimateTextCostUsd(1000, 500) - 0.0035) < 1e-9);
});

test('estimates image cost', () => {
  assert.equal(estimateImageCostUsd(2), 0.05);
  assert.equal(estimateImageCostUsd(0), 0);
});

test('buildAiUsage combines text and images', () => {
  const usage = buildAiUsage({
    model: 'gpt-6.1-terra',
    promptTokens: 1_000_000,
    completionTokens: 0,
    imageCount: 1,
  });
  assert.equal(usage.estimatedCostUsd, 1.025);
  assert.equal(usage.imageCount, 1);
});

test('formatUsd picks precision by magnitude', () => {
  assert.equal(formatUsd(0), '$0');
  assert.equal(formatUsd(0.0012), '$0.0012');
  assert.equal(formatUsd(0.045), '$0.045');
  assert.equal(formatUsd(1.2), '$1.20');
});

const sampleMonth = {
  requests: 2,
  summaryRequests: 1,
  mentionRequests: 1,
  gifRequests: 0,
  newsRequests: 0,
  autoAnswerRequests: 0,
  promptTokens: 1500,
  completionTokens: 400,
  imageCount: 1,
  estimatedCostUsd: 0.012,
};

test('formatUsageReport is a short month token summary', () => {
  const text = formatUsageReport(sampleMonth);
  assert.equal(
    text,
    'Статистика по группе за текущий месяц:\nПотрачено: 1.9k токенов',
  );
  assert.doesNotMatch(text, /\$|запросов:|картинки:|За всё время/);
});

test('ownerAllTimeTotals counts known groups and sums latest members', () => {
  assert.deepEqual(
    ownerAllTimeTotals(
      [-100, -200, -200, 42],
      [
        { chatId: -100, members: 10 },
        { chatId: -200, members: 3.9 },
        { chatId: 42, members: 1 },
        { chatId: -300, members: 7 },
      ],
    ),
    { chats: 2, members: 13 },
  );
  assert.deepEqual(ownerAllTimeTotals([-100], [{ chatId: -100 }]), { chats: 1, members: 0 });
  assert.deepEqual(ownerAllTimeTotals([], []), { chats: 0, members: 0 });
});

test('formatOwnerStatsReport skeleton and chat lines', () => {
  const text = formatOwnerStatsReport({
    totalChats: 2,
    totalMembers: 42,
    chats: [
      { name: 'Семья (-1001)', members: 42, tokens: 1200 },
      { name: '-1002', tokens: 0 },
    ],
  });
  assert.equal(
    text,
    [
      '——',
      'За всё время',
      'Чаты: 2',
      'Участники: 42',
      '——',
      'Статистика чатов:',
      'Семья (-1001) - 42 - 1200',
      '-1002 - — - 0',
      '——',
    ].join('\n'),
  );
  assert.doesNotMatch(text, /\$/);
  assert.doesNotMatch(text, /Сегодня/);
  assert.doesNotMatch(text, /характер/i);
  assert.doesNotMatch(text, /запросов/i);
  assert.doesNotMatch(text, /Цены/);
});

test('formatOwnerStatsReport empty chats still prints section', () => {
  const text = formatOwnerStatsReport({
    totalChats: 0,
    totalMembers: 0,
    chats: [],
  });
  assert.equal(
    text,
    [
      '——',
      'За всё время',
      'Чаты: 0',
      'Участники: 0',
      '——',
      'Статистика чатов:',
      '——',
    ].join('\n'),
  );
});
