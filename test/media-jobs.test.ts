import assert from 'node:assert/strict';
import test from 'node:test';
import type { Context } from 'grammy';
import { enqueueMedia } from '../src/core/media-jobs.js';

test('media links queue and run in order when the worker is busy', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls: number[] = [];
  const notices: number[] = [];
  const ctx = (id: number) => ({
    chat: { id },
    reply: async () => { notices.push(id); },
  }) as unknown as Context;

  await enqueueMedia(ctx(1), async () => { await gate; calls.push(1); });
  await enqueueMedia(ctx(2), async () => { calls.push(2); });
  await enqueueMedia(ctx(1), async () => { calls.push(1); });
  assert.deepEqual(calls, []);
  assert.deepEqual(notices, [2, 1]);

  release();
  for (let i = 0; i < 10 && calls.length < 3; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(calls, [1, 2, 1]);
});
