import assert from 'node:assert/strict';
import test from 'node:test';
import { ZodError } from 'zod';
import {
  activeChatMemoryModel,
  activeImageModel,
  activeNewsModel,
  activeTextModel,
  buildImageGenerateParams,
  buildWebSearchTool,
  chatCompletionModelOptions,
  mentionResponsesReasoningOptions,
  newsResponsesReasoningOptions,
} from '../src/ai/ai.js';
import { buildAiUsage, estimateImageCostUsd, estimateTextCostUsd } from '../src/ai/usage.js';
import { config, parseConfig } from '../src/config.js';

test('active models follow the explicit provider', () => {
  assert.equal(activeTextModel('openai'), config.OPENAI_MODEL);
  assert.equal(activeTextModel('grok'), config.GROK_MODEL);
  assert.equal(config.GROK_MODEL, 'grok-4.3');
  assert.equal(activeTextModel(), config.OPENAI_MODEL);

  assert.equal(activeNewsModel('grok'), config.GROK_NEWS_MODEL.trim() || config.GROK_MODEL);
  assert.equal(activeChatMemoryModel('grok'), config.GROK_CHAT_MEMORY_MODEL.trim() || config.GROK_MODEL);
  assert.equal(activeImageModel('grok'), 'grok-imagine-image-2.0');
});

test('web search tool drops OpenAI-only fields for grok', () => {
  const openaiTool = buildWebSearchTool(undefined, 'openai');
  assert.equal(openaiTool.search_context_size, config.NEWS_SEARCH_CONTEXT_SIZE);
  assert.deepEqual(openaiTool.user_location, {
    type: 'approximate',
    country: 'RU',
    timezone: 'Europe/Moscow',
  });

  const grokTool = buildWebSearchTool(undefined, 'grok');
  assert.deepEqual(grokTool, { type: 'web_search' });
  assert.equal('search_context_size' in grokTool, false);
  assert.equal('user_location' in grokTool, false);
});

test('gpt-6 reasoning options apply only for the openai provider', () => {
  assert.deepEqual(chatCompletionModelOptions('grok-4.3'), { model: 'grok-4.3' });
  const grokCompletion = chatCompletionModelOptions('gpt-6-sol', 'grok');
  assert.deepEqual(grokCompletion, { model: 'gpt-6-sol' });
  assert.equal('reasoning_effort' in grokCompletion, false);
  assert.deepEqual(mentionResponsesReasoningOptions('gpt-6-sol', 'grok'), {});
  assert.deepEqual(newsResponsesReasoningOptions('gpt-6-sol', 'grok'), {});
});

test('image generate params stay provider-specific and cap the prompt', () => {
  const openai = buildImageGenerateParams('x', 'openai');
  assert.equal(openai.model, 'gpt-image-2.6-flare');
  assert.equal(openai.size, '1024x1024');
  assert.equal(openai.quality, 'low');
  assert.equal(openai.n, 1);
  assert.equal('response_format' in openai, false);

  const grok = buildImageGenerateParams('x', 'grok');
  assert.equal(grok.model, 'grok-imagine-image-2.0');
  assert.equal(grok.quality, 'low');
  assert.equal(grok.n, 1);
  assert.equal('size' in grok, false);
  assert.equal('aspect_ratio' in grok, false);
  assert.equal('response_format' in grok, false);

  const longPrompt = 'a'.repeat(4001);
  assert.equal(buildImageGenerateParams(longPrompt, 'grok').prompt.length, 4000);
  assert.equal(buildImageGenerateParams(longPrompt, 'openai').prompt.length, 4000);
});

test('grok usage prices are separate from OpenAI', () => {
  assert.equal(estimateTextCostUsd(1_000_000, 1_000_000, 'grok'), 3.75);
  assert.equal(estimateImageCostUsd(2, 'grok'), 0.08);
  const usage = buildAiUsage({
    model: 'grok-4.3',
    promptTokens: 1_000_000,
    imageCount: 1,
  }, 'grok');
  assert.equal(usage.estimatedCostUsd, 1.29);
});

test('parseConfig applies grok defaults and requires the active provider key', () => {
  const parsed = parseConfig({ TELEGRAM_BOT_TOKEN: 't', OPENAI_API_KEY: 'k' });
  assert.equal(parsed.AI_PROVIDER, 'openai');
  assert.equal(parsed.GROK_API_KEY, '');
  assert.equal(parsed.GROK_BASE_URL, 'https://api.x.ai/v1');
  assert.equal(parsed.GROK_MODEL, 'grok-4.3');
  assert.equal(parsed.GROK_NEWS_MODEL, '');
  assert.equal(parsed.GROK_CHAT_MEMORY_MODEL, '');
  assert.equal(parsed.OPENAI_IMAGE_MODEL, 'gpt-image-2.6-flare');
  assert.equal(parsed.OPENAI_IMAGE_USD, 0.025);
  assert.equal(parsed.GROK_IMAGE_MODEL, 'grok-imagine-image-2.0');
  assert.equal(parsed.GROK_INPUT_USD_PER_1M_TOKENS, 1.25);
  assert.equal(parsed.GROK_OUTPUT_USD_PER_1M_TOKENS, 2.5);
  assert.equal(parsed.GROK_IMAGE_USD, 0.04);
  assert.equal(parsed.GROK_MANAGEMENT_API_KEY, '');
  assert.equal(parsed.GROK_TEAM_ID, '');

  const untrimmed = parseConfig({
    TELEGRAM_BOT_TOKEN: 't',
    OPENAI_API_KEY: 'k',
    GROK_MANAGEMENT_API_KEY: '  mk  ',
    GROK_TEAM_ID: ' team ',
  });
  assert.equal(untrimmed.GROK_MANAGEMENT_API_KEY, '  mk  ');
  assert.equal(untrimmed.GROK_TEAM_ID, ' team ');

  const missingOpenAi = zodIssues({ TELEGRAM_BOT_TOKEN: 't' });
  assert.ok(missingOpenAi.some((issue) => issue.path[0] === 'OPENAI_API_KEY'));
  const blankOpenAi = zodIssues({ TELEGRAM_BOT_TOKEN: 't', OPENAI_API_KEY: '   ' });
  assert.ok(blankOpenAi.some((issue) => issue.path[0] === 'OPENAI_API_KEY'));

  const grok = parseConfig({ TELEGRAM_BOT_TOKEN: 't', AI_PROVIDER: 'grok', GROK_API_KEY: 'g' });
  assert.equal(grok.AI_PROVIDER, 'grok');
  assert.equal(grok.OPENAI_API_KEY, '');
  assert.equal(grok.GROK_API_KEY, 'g');

  for (const env of [
    { TELEGRAM_BOT_TOKEN: 't', AI_PROVIDER: 'grok' },
    { TELEGRAM_BOT_TOKEN: 't', AI_PROVIDER: 'grok', GROK_API_KEY: '   ' },
    { TELEGRAM_BOT_TOKEN: 't', AI_PROVIDER: 'grok', GROK_API_KEY: '' },
  ]) {
    const issues = zodIssues(env);
    assert.ok(issues.length > 0);
    assert.ok(issues.every((issue) => issue.path[0] === 'GROK_API_KEY'));
  }

  assert.throws(() => parseConfig({ TELEGRAM_BOT_TOKEN: 't', OPENAI_API_KEY: 'k', AI_PROVIDER: 'xai' }));
  assert.throws(() => parseConfig({ TELEGRAM_BOT_TOKEN: 't', OPENAI_API_KEY: 'k', AI_PROVIDER: '' }));
});

function zodIssues(env: NodeJS.ProcessEnv) {
  try {
    parseConfig(env);
  } catch (error) {
    assert.ok(error instanceof ZodError);
    return error.issues;
  }
  assert.fail('expected ZodError');
}
