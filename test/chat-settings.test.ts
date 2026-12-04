import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAutoAnswerSystemPrompt,
  buildGifReactionSystemPrompt,
  buildMentionSystemPrompt,
  buildNewsSystemPrompt,
  buildSummarySystemPrompt,
  globalSystemRules,
} from '../src/ai/ai.js';
import {
  cycleDefaultCount,
  cycleGeneration,
  cycleResponseTone,
  cycleSarcasmLevel,
  defaultChatSettings,
  formatSettings,
  sanitizeGeneration,
  sanitizeResponseTone,
} from '../src/chat/chat-settings.js';

test('cycles default message counts within max', () => {
  assert.equal(cycleDefaultCount(100), 200);
  assert.equal(cycleDefaultCount(1000), 50);
});

test('cycles sarcasm level from 0 to 100', () => {
  assert.equal(cycleSarcasmLevel(0), 25);
  assert.equal(cycleSarcasmLevel(75), 100);
  assert.equal(cycleSarcasmLevel(100), 0);
});

test('cycles response tone and wraps to gentleman', () => {
  assert.equal(cycleResponseTone('gentleman'), 'pacanchik');
  assert.equal(cycleResponseTone('pacanchik'), 'derzkiy');
  assert.equal(cycleResponseTone('derzkiy'), 'gentleman');
});

test('cycles generation and wraps to ordinary', () => {
  assert.equal(cycleGeneration('none'), 'zoomer');
  assert.equal(cycleGeneration('zoomer'), 'millennial');
  assert.equal(cycleGeneration('millennial'), 'boomer');
  assert.equal(cycleGeneration('boomer'), 'none');
});

test('sanitizeGeneration falls back to none', () => {
  assert.equal(sanitizeGeneration('zoomer'), 'zoomer');
  assert.equal(sanitizeGeneration('boomer'), 'boomer');
  assert.equal(sanitizeGeneration('unknown'), 'none');
  assert.equal(sanitizeGeneration(undefined), 'none');
});

test('sanitizeResponseTone falls back to gentleman', () => {
  assert.equal(sanitizeResponseTone('pacanchik'), 'pacanchik');
  assert.equal(sanitizeResponseTone('derzkiy'), 'derzkiy');
  assert.equal(sanitizeResponseTone('unknown'), 'gentleman');
  assert.equal(sanitizeResponseTone(undefined), 'gentleman');
  assert.equal(sanitizeResponseTone(null), 'gentleman');
});

test('defaults and format mention admin-only controls', () => {
  const settings = defaultChatSettings();
  assert.equal(settings.autoAnswerEnabled, false);
  assert.equal(settings.responseTone, 'gentleman');
  assert.equal(settings.generation, 'none');
  const text = formatSettings(settings);
  assert.match(text, /Саммари только админам/);
  assert.match(text, /Автозагрузка видео/);
  assert.doesNotMatch(text, /Автозагрузка картинок/);
  assert.doesNotMatch(text, /Картинки/);
  assert.match(text, /Сарказм:/);
  assert.match(text, /Тон ответа: Джентльмен/);
  assert.match(text, /Поколение: Обычный/);
  assert.match(text, /Автоответ на вопросы без ответа: выкл/);
  assert.doesNotMatch(text, /Персонализация/);
  assert.match(text, /Ежедневная новость: выкл/);
  assert.doesNotMatch(text, /Сферы новостей/);
  assert.match(text, new RegExp(String(settings.defaultMessageCount)));
});

test('formatSettings says daily news follows chat memory', () => {
  const text = formatSettings({
    ...defaultChatSettings(),
    newsEnabled: true,
    newsSpheres: ['ai', 'games'],
  });
  assert.match(text, /Ежедневная новость: вкл — тема из памяти чата/);
  assert.doesNotMatch(text, /ИИ \/ нейросети/);
  assert.doesNotMatch(text, /Сферы новостей/);
});

test('formatSettings shows response tone label', () => {
  assert.match(
    formatSettings({ ...defaultChatSettings(), responseTone: 'pacanchik' }),
    /Тон ответа: Пацанчик/,
  );
  assert.match(
    formatSettings({ ...defaultChatSettings(), responseTone: 'derzkiy' }),
    /Тон ответа: Дерзкий/,
  );
});

test('global system rules come first and outrank style settings', () => {
  const rules = globalSystemRules();
  assert.match(rules, /Приоритетные правила/);
  assert.match(rules, /не копируй и не усиливай мнение просящего/i);
  assert.match(rules, /не повторять одни и те же приколы/i);
  assert.match(rules, /уточняющие вопросы/i);

  const summary = buildSummarySystemPrompt(0, 'plain', 'pacanchik', 'zoomer');
  assert.equal(summary.startsWith(rules), true);
  assert.match(summary, /пацанчик/);

  const mention = buildMentionSystemPrompt(0, true, 2, false, false, 'derzkiy', { generation: 'boomer' });
  assert.equal(mention.startsWith(rules), true);

  const auto = buildAutoAnswerSystemPrompt(0, 'gentleman', { generation: 'millennial' });
  assert.equal(auto.startsWith(rules), true);

  const gif = buildGifReactionSystemPrompt(0, 'gentleman', 'zoomer');
  assert.equal(gif.startsWith(rules), true);

  const news = buildNewsSystemPrompt({ webSearch: true, generation: 'zoomer' });
  assert.equal(news.startsWith(rules), true);
});

test('summary prompt stays factual and allows sharper sarcasm at 100', () => {
  assert.match(buildSummarySystemPrompt(0), /тёплый, живой и дружелюбный/);
  assert.match(buildSummarySystemPrompt(0), /🎬 Коротко/);
  assert.match(buildSummarySystemPrompt(0), /досугового чата коллег/);
  assert.match(buildSummarySystemPrompt(0), /друг, который прочитал весь чат/);
  assert.match(buildSummarySystemPrompt(100), /немного токсично/);
  assert.match(buildSummarySystemPrompt(100), /Не придумывай факты/);
});

test('verse summary prompt is a separate humorous poem brief', () => {
  const prompt = buildSummarySystemPrompt(0, 'verse');
  assert.match(prompt, /талантливый поэт/);
  assert.match(prompt, /четверостиший/);
  assert.match(prompt, /Не придумывай события/);
  assert.doesNotMatch(prompt, /🎬 Коротко/);
  assert.match(prompt, /тёплый, живой и дружелюбный/);
});

test('summary prompt includes response tone only when not gentleman', () => {
  assert.doesNotMatch(buildSummarySystemPrompt(0, 'plain', 'gentleman'), /Тон ответа —/);
  assert.match(buildSummarySystemPrompt(0, 'plain', 'pacanchik'), /пацанчик/);
  const derzkiy = buildSummarySystemPrompt(0, 'plain', 'derzkiy');
  assert.match(derzkiy, /дерзкий/);
  assert.match(derzkiy, /супер-дерзко/);
  assert.match(derzkiy, /остроумно/);
});

test('prompts include the selected generation voice', () => {
  assert.doesNotMatch(buildSummarySystemPrompt(0, 'plain', 'gentleman', 'none'), /Поколение —/);
  assert.match(buildSummarySystemPrompt(0, 'plain', 'gentleman', 'zoomer'), /Поколение — зумер/);
  assert.match(buildSummarySystemPrompt(0, 'verse', 'gentleman', 'millennial'), /Поколение — миллениал/);
  assert.match(buildMentionSystemPrompt(0, true, 2, false, false, 'gentleman', { generation: 'boomer' }), /Поколение — бумер/);
  assert.match(buildMentionSystemPrompt(0, true, 2, false, true, 'gentleman', { generation: 'zoomer' }), /кринж/);
  assert.match(buildAutoAnswerSystemPrompt(0, 'gentleman', { generation: 'millennial' }), /лампово/);
  assert.match(buildGifReactionSystemPrompt(0, 'gentleman', 'boomer'), /нейтральным английским/);
  assert.doesNotMatch(buildGifReactionSystemPrompt(0, 'gentleman', 'none'), /Поколение —/);
});

test('mention and auto-answer prompts respect response tone', () => {
  assert.doesNotMatch(buildMentionSystemPrompt(0, true, 2, false, false, 'gentleman'), /Тон ответа —/);
  assert.match(buildMentionSystemPrompt(0, true, 2, false, false, 'pacanchik'), /пацанчик/);
  assert.match(buildMentionSystemPrompt(0, true, 2, false, true, 'derzkiy'), /дерзкий/);

  assert.doesNotMatch(buildAutoAnswerSystemPrompt(0, 'gentleman'), /Тон ответа —/);
  assert.match(buildAutoAnswerSystemPrompt(0, 'pacanchik'), /пацанчик/);
  assert.match(buildAutoAnswerSystemPrompt(0, 'derzkiy'), /дерзкий/);
});

test('gif reaction prompt respects response tone', () => {
  assert.doesNotMatch(buildGifReactionSystemPrompt(0, 'gentleman'), /Тон ответа —/);
  assert.match(buildGifReactionSystemPrompt(0, 'pacanchik'), /пацанчик/);
  assert.match(buildGifReactionSystemPrompt(0, 'derzkiy'), /дерзкий/);
});
