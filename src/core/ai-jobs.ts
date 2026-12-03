import type { Context } from 'grammy';

type AiJob = {
  chatId: number;
  work: () => Promise<void>;
};

/**
 * Background model calls.
 * Up to `maxConcurrent` jobs run at once, but only one per chat, so replies
 * from the same chat stay in arrival order. Everything else waits in the queue.
 */
export class AiJobs {
  private readonly active = new Set<Promise<void>>();
  private readonly activeChats = new Set<number>();
  private readonly queue: AiJob[] = [];
  private closing = false;

  constructor(private readonly maxConcurrent = 3) {}

  /** `false` only while the process is stopping. Otherwise the job is running or waiting. */
  enqueue(chatId: number, work: () => Promise<void>): 'started' | 'queued' | false {
    if (this.closing) return false;
    const job: AiJob = { chatId, work };
    this.queue.push(job);
    this.pump();
    return this.queue.includes(job) ? 'queued' : 'started';
  }

  private pump() {
    while (this.active.size < this.maxConcurrent) {
      const index = this.queue.findIndex((job) => !this.activeChats.has(job.chatId));
      if (index < 0) return;
      const job = this.queue.splice(index, 1)[0]!;
      this.activeChats.add(job.chatId);
      const task = Promise.resolve()
        .then(job.work)
        .catch(() => {
          console.error('Background AI request failed', { chatId: job.chatId });
        })
        .finally(() => {
          this.active.delete(task);
          this.activeChats.delete(job.chatId);
          this.pump();
        });
      this.active.add(task);
    }
  }

  async stop() {
    this.closing = true;
    while (this.active.size > 0 || this.queue.length > 0) {
      this.pump();
      if (this.active.size === 0) break;
      await Promise.allSettled([...this.active]);
    }
  }
}

export const aiJobs = new AiJobs();

export async function enqueueAi(ctx: Context, work: () => Promise<void>) {
  if (!ctx.chat) return false;
  const accepted = aiJobs.enqueue(ctx.chat.id, work);
  if (accepted === false) {
    await ctx.reply('Бот останавливается. Попробуйте чуть позже.').catch(() => {});
    return false;
  }
  if (accepted === 'queued') {
    await ctx.reply('Запрос в очереди. Отвечу, как дойдёт ход.').catch(() => {});
  }
  return true;
}
