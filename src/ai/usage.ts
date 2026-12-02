import { config, type AiProvider } from '../config.js';
import type { OpenAiUsageTotals } from '../core/db.js';

export type UsageKind = 'summary' | 'mention' | 'gif' | 'news' | 'auto_answer' | 'chat_memory';

export type AiUsage = {
  model: string;
  promptTokens: number;
  completionTokens: number;
  imageCount: number;
  estimatedCostUsd: number;
};

export function estimateTextCostUsd(
  promptTokens: number,
  completionTokens: number,
  provider: AiProvider = config.AI_PROVIDER,
) {
  const inputRate = provider === 'grok'
    ? config.GROK_INPUT_USD_PER_1M_TOKENS
    : config.OPENAI_INPUT_USD_PER_1M_TOKENS;
  const outputRate = provider === 'grok'
    ? config.GROK_OUTPUT_USD_PER_1M_TOKENS
    : config.OPENAI_OUTPUT_USD_PER_1M_TOKENS;
  return (promptTokens / 1_000_000) * inputRate + (completionTokens / 1_000_000) * outputRate;
}

export function estimateImageCostUsd(imageCount: number, provider: AiProvider = config.AI_PROVIDER) {
  const unit = provider === 'grok' ? config.GROK_IMAGE_USD : config.OPENAI_IMAGE_USD;
  return Math.max(0, imageCount) * unit;
}

export function buildAiUsage(params: {
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  imageCount?: number;
}, provider: AiProvider = config.AI_PROVIDER): AiUsage {
  const promptTokens = Math.max(0, Math.round(params.promptTokens ?? 0));
  const completionTokens = Math.max(0, Math.round(params.completionTokens ?? 0));
  const imageCount = Math.max(0, Math.round(params.imageCount ?? 0));
  return {
    model: params.model,
    promptTokens,
    completionTokens,
    imageCount,
    estimatedCostUsd: estimateTextCostUsd(promptTokens, completionTokens, provider)
      + estimateImageCostUsd(imageCount, provider),
  };
}

export function formatUsd(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

function formatTokens(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

export function formatUsageReport(month: OpenAiUsageTotals) {
  const tokens = month.promptTokens + month.completionTokens;
  return [
    'Статистика по группе за текущий месяц:',
    `Потрачено: ${formatTokens(tokens)} токенов`,
  ].join('\n');
}

/**
 * All-time owner totals.
 * Chats: known group ids (negative). Private chats are not counted.
 * Members: sum of the latest snapshot per known group. The same person in two
 * groups is counted twice. A group without a snapshot adds zero.
 */
export function ownerAllTimeTotals(
  knownChatIds: readonly number[],
  memberCounts: ReadonlyArray<{ chatId: number; members?: number }>,
): { chats: number; members: number } {
  const groups = new Set(knownChatIds.filter((id) => id < 0));
  let members = 0;
  for (const row of memberCounts) {
    if (!groups.has(row.chatId)) continue;
    if (typeof row.members === 'number' && Number.isFinite(row.members) && row.members > 0) {
      members += Math.floor(row.members);
    }
  }
  return { chats: groups.size, members };
}

/** Owner `/stats` report: all-time chats/members + per-chat members/tokens. */
export function formatOwnerStatsReport(input: {
  totalChats: number;
  totalMembers: number;
  chats: Array<{ name: string; members?: number; tokens: number }>;
}): string {
  const lines = [
    '——',
    'За всё время',
    `Чаты: ${input.totalChats}`,
    `Участники: ${input.totalMembers}`,
    '——',
    'Статистика чатов:',
  ];
  for (const chat of input.chats) {
    const members = typeof chat.members === 'number' ? String(chat.members) : '—';
    lines.push(`${chat.name} - ${members} - ${chat.tokens}`);
  }
  lines.push('——');
  return lines.join('\n');
}
