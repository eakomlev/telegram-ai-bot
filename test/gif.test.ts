import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGifReactionSystemPrompt, chatCompletionModelOptions } from '../src/ai/ai.js';
import { pickRandomUrl } from '../src/gif/giphy.js';

test('gif reaction prompt asks for JSON search query', () => {
  const prompt = buildGifReactionSystemPrompt(0);
  assert.match(prompt, /Giphy/);
  assert.match(prompt, /на английском для Giphy/);
  assert.match(prompt, /query/);
  assert.match(prompt, /caption/);
  assert.match(prompt, /JSON/);
});

test('chatCompletionModelOptions sets reasoning_effort none for gpt-6', () => {
  assert.deepEqual(chatCompletionModelOptions('gpt-6-sol'), {
    model: 'gpt-6-sol',
    reasoning_effort: 'none',
  });
  assert.deepEqual(chatCompletionModelOptions('gpt-4.1-mini'), { model: 'gpt-4.1-mini' });
});

test('pickRandomUrl returns undefined for empty list', () => {
  assert.equal(pickRandomUrl([]), undefined);
  assert.equal(pickRandomUrl(['https://example.com/a.mp4']), 'https://example.com/a.mp4');
});
