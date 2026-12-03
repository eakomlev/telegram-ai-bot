import assert from 'node:assert/strict';
import test from 'node:test';
import { AiJobs } from '../src/core/ai-jobs.js';

test('AI work queues instead of dropping, keeps one job per chat, and drains on shutdown', async () => {
  const jobs = new AiJobs(2);
  let finish!: () => void;
  const blocked = new Promise<void>((resolve) => { finish = resolve; });
  const order: string[] = [];

  assert.equal(jobs.enqueue(1, async () => { await blocked; order.push('first'); }), 'started');
  assert.equal(jobs.enqueue(1, async () => { order.push('same-chat'); }), 'queued');
  assert.equal(jobs.enqueue(2, async () => { await blocked; order.push('other'); }), 'started');
  assert.equal(jobs.enqueue(3, async () => { order.push('third'); }), 'queued');
  await Promise.resolve();
  assert.deepEqual(order, []);

  const draining = jobs.stop();
  assert.equal(jobs.enqueue(4, async () => { order.push('late'); }), false, 'no new work during shutdown');
  finish();
  await draining;
  assert.deepEqual(order, ['first', 'other', 'same-chat', 'third']);
});
