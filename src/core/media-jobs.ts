import type { Context } from 'grammy';
import { config } from '../config.js';

type MediaJob = {
  chatId: number;
  work: () => Promise<void>;
};

const active = new Set<Promise<void>>();
const activeChats = new Set<number>();
const queue: MediaJob[] = [];
const controller = new AbortController();
let closing = false;
export const mediaSignal = controller.signal;
export const mediaClosing = () => closing;

function capacity() {
  return config.MEDIA_MAX_CONCURRENT ?? config.VIDEO_MAX_CONCURRENT;
}

function pump() {
  while (!closing && active.size < capacity()) {
    const index = queue.findIndex((job) => !activeChats.has(job.chatId));
    if (index < 0) return;
    const job = queue.splice(index, 1)[0]!;
    activeChats.add(job.chatId);
    const task = Promise.resolve()
      .then(job.work)
      .finally(() => {
        active.delete(task);
        activeChats.delete(job.chatId);
        pump();
      });
    active.add(task);
  }
}

export async function enqueueMedia(ctx: Context, work: () => Promise<void>) {
  if (closing || !ctx.chat) return;
  const job: MediaJob = { chatId: ctx.chat.id, work };
  queue.push(job);
  pump();
  if (!queue.includes(job)) return;
  const thread = ctx.message?.message_thread_id;
  await ctx.reply('Ссылка в очереди. Загружу, как дойдёт ход.', {
    ...(ctx.message
      ? { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } }
      : {}),
    ...(thread ? { message_thread_id: thread } : {}),
  }).catch(() => {});
}

export async function stopMediaJobs() {
  closing = true;
  queue.length = 0;
  controller.abort();
  await Promise.allSettled([...active]);
}
