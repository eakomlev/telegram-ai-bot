import { config } from '../config.js';
import { getChatSettingsRow, upsertChatSettings, type ChatSettingsRow } from '../core/db.js';
import { sanitizeSpheres, type NewsSphereId } from '../news/news-spheres.js';

export const RESPONSE_TONES = ['gentleman', 'pacanchik', 'derzkiy'] as const;
export type ResponseTone = (typeof RESPONSE_TONES)[number];
export const RESPONSE_TONE_LABELS: Record<ResponseTone, string> = {
  gentleman: 'Джентльмен',
  pacanchik: 'Пацанчик',
  derzkiy: 'Дерзкий',
};

export const GENERATIONS = ['none', 'zoomer', 'millennial', 'boomer'] as const;
export type Generation = (typeof GENERATIONS)[number];
export const GENERATION_LABELS: Record<Generation, string> = {
  none: 'Обычный',
  zoomer: 'Зумер',
  millennial: 'Миллениал',
  boomer: 'Бумер',
};

export type ChatSettings = {
  summaryAdminOnly: boolean;
  defaultMessageCount: number;
  videoEnabled: boolean;
  mediaCooldownSeconds: number;
  sarcasmLevel: number;
  responseTone: ResponseTone;
  generation: Generation;
  mentionEnabled: boolean;
  newsEnabled: boolean;
  newsSpheres: NewsSphereId[];
  autoAnswerEnabled: boolean;
};

const COUNT_STEPS = [50, 100, 200, 500, 1000];
const SARCASM_STEPS = [0, 25, 50, 75, 100];
/** Kept only so existing chat_settings rows stay valid. Downloads are queued, not paused. */
const STORED_MEDIA_COOLDOWN_SECONDS = 10;

export function isResponseTone(value: unknown): value is ResponseTone {
  return typeof value === 'string' && (RESPONSE_TONES as readonly string[]).includes(value);
}

export function sanitizeResponseTone(value: unknown): ResponseTone {
  return isResponseTone(value) ? value : 'gentleman';
}

export function cycleResponseTone(current: ResponseTone): ResponseTone {
  const index = RESPONSE_TONES.indexOf(sanitizeResponseTone(current));
  return RESPONSE_TONES[(index + 1) % RESPONSE_TONES.length]!;
}

export function responseToneLabel(tone: ResponseTone): string {
  return RESPONSE_TONE_LABELS[sanitizeResponseTone(tone)];
}

export function isGeneration(value: unknown): value is Generation {
  return typeof value === 'string' && (GENERATIONS as readonly string[]).includes(value);
}

export function sanitizeGeneration(value: unknown): Generation {
  return isGeneration(value) ? value : 'none';
}

export function cycleGeneration(current: Generation): Generation {
  const index = GENERATIONS.indexOf(sanitizeGeneration(current));
  return GENERATIONS[(index + 1) % GENERATIONS.length]!;
}

export function generationLabel(generation: Generation): string {
  return GENERATION_LABELS[sanitizeGeneration(generation)];
}

export function defaultChatSettings(): ChatSettings {
  return {
    summaryAdminOnly: config.SUMMARY_ADMIN_ONLY === 'true',
    defaultMessageCount: config.DEFAULT_MESSAGE_COUNT,
    videoEnabled: config.VIDEO_ENABLED === 'true',
    mediaCooldownSeconds: STORED_MEDIA_COOLDOWN_SECONDS,
    sarcasmLevel: config.SUMMARY_SARCASM_PERCENT,
    responseTone: 'gentleman',
    generation: 'none',
    mentionEnabled: config.MENTION_ENABLED === 'true',
    newsEnabled: false,
    newsSpheres: [],
    autoAnswerEnabled: false,
  };
}

function fromRow(row: ChatSettingsRow): ChatSettings {
  return {
    summaryAdminOnly: row.summary_admin_only,
    defaultMessageCount: row.default_message_count,
    videoEnabled: row.video_enabled,
    mediaCooldownSeconds: row.media_cooldown_seconds,
    sarcasmLevel: row.sarcasm_level,
    responseTone: sanitizeResponseTone(row.response_tone),
    generation: sanitizeGeneration(row.generation),
    mentionEnabled: row.mention_enabled ?? true,
    newsEnabled: row.news_enabled ?? false,
    newsSpheres: sanitizeSpheres(row.news_spheres ?? []),
    autoAnswerEnabled: row.auto_answer_enabled ?? false,
  };
}

function clampCount(value: number) {
  return Math.min(Math.max(1, value), config.MAX_MESSAGE_COUNT);
}

function clampCooldown(value: number) {
  return Math.min(Math.max(1, value), 3600);
}

function clampSarcasm(value: number) {
  return Math.min(Math.max(0, Math.round(value)), 100);
}

export async function resolveChatSettings(chatId: number): Promise<ChatSettings> {
  const row = await getChatSettingsRow(chatId);
  if (!row) return defaultChatSettings();
  return {
    ...fromRow(row),
    defaultMessageCount: clampCount(row.default_message_count),
    mediaCooldownSeconds: clampCooldown(row.media_cooldown_seconds),
    sarcasmLevel: clampSarcasm(row.sarcasm_level ?? 0),
    responseTone: sanitizeResponseTone(row.response_tone),
    generation: sanitizeGeneration(row.generation),
    mentionEnabled: row.mention_enabled ?? defaultChatSettings().mentionEnabled,
    newsEnabled: row.news_enabled ?? false,
    newsSpheres: sanitizeSpheres(row.news_spheres ?? []),
    autoAnswerEnabled: row.auto_answer_enabled ?? false,
  };
}

export async function saveChatSettings(chatId: number, settings: ChatSettings) {
  const next: ChatSettings = {
    ...settings,
    defaultMessageCount: clampCount(settings.defaultMessageCount),
    mediaCooldownSeconds: clampCooldown(settings.mediaCooldownSeconds),
    sarcasmLevel: clampSarcasm(settings.sarcasmLevel),
    responseTone: sanitizeResponseTone(settings.responseTone),
    generation: sanitizeGeneration(settings.generation),
    newsSpheres: sanitizeSpheres(settings.newsSpheres),
  };
  await upsertChatSettings(chatId, {
    summary_admin_only: next.summaryAdminOnly,
    default_message_count: next.defaultMessageCount,
    video_enabled: next.videoEnabled,
    media_cooldown_seconds: next.mediaCooldownSeconds,
    sarcasm_level: next.sarcasmLevel,
    response_tone: next.responseTone,
    generation: next.generation,
    mention_enabled: next.mentionEnabled,
    news_enabled: next.newsEnabled,
    news_spheres: next.newsSpheres,
    news_next_run_at: null,
    news_last_sent_on: null,
    auto_answer_enabled: next.autoAnswerEnabled,
  });
  return next;
}

function nextStep(steps: number[], current: number, max: number) {
  const allowed = steps.filter((step) => step <= max);
  const list = allowed.length ? allowed : [Math.min(steps[0]!, max)];
  const index = list.indexOf(current);
  return list[(index + 1) % list.length]!;
}

export function cycleDefaultCount(current: number) {
  return nextStep(COUNT_STEPS, clampCount(current), config.MAX_MESSAGE_COUNT);
}

export function cycleSarcasmLevel(current: number) {
  return nextStep(SARCASM_STEPS, clampSarcasm(current), 100);
}

export function formatSettings(settings: ChatSettings) {
  const on = (value: boolean) => (value ? 'вкл' : 'выкл');
  const news = settings.newsEnabled ? 'вкл — тема из памяти чата' : 'выкл';
  return [
    'Настройки этой группы (видят и меняют только администраторы):',
    '',
    `• Саммари только админам: ${on(settings.summaryAdminOnly)}`,
    `• Сообщений по умолчанию в /summary: ${settings.defaultMessageCount}`,
    `• Сарказм: ${settings.sarcasmLevel}%`,
    `• Тон ответа: ${responseToneLabel(settings.responseTone)}`,
    `• Поколение: ${generationLabel(settings.generation)}`,
    `• Ответы на @упоминания: ${on(settings.mentionEnabled)}`,
    `• Автоответ на вопросы без ответа: ${on(settings.autoAnswerEnabled)}`,
    `• Автозагрузка видео: ${on(settings.videoEnabled)}`,
    `• Ежедневная новость: ${news}`,
  ].join('\n');
}
