import type { Context } from 'grammy';
import { suggestGifReaction } from '../ai/ai.js';
import { resolveChatSettings } from '../chat/chat-settings.js';
import { config } from '../config.js';
import { pool, recordOpenAiUsage, selectRecentHumanMessages } from '../core/db.js';
import { prepareMessages } from '../summary/summary.js';
import { pickRandomUrl, searchGiphyAnimations } from './giphy.js';

export async function runGifReaction(ctx: Context) {
  if (config.GIF_ENABLED !== 'true') {
    await ctx.reply('Команда /gif сейчас выключена.');
    return;
  }
  if (!config.GIPHY_API_KEY.trim()) {
    await ctx.reply('Для /gif нужен GIPHY_API_KEY в настройках бота (ключ на developers.giphy.com).');
    return;
  }

  const chatId = ctx.chat!.id;
  const settings = await resolveChatSettings(chatId);

  if (settings.summaryAdminOnly) {
    if (!ctx.from || ctx.msg?.sender_chat) {
      await ctx.reply('Для /gif отправьте команду от своего аккаунта администратора.');
      return;
    }
    const member = await ctx.getChatMember(ctx.from.id);
    if (!['creator', 'administrator'].includes(member.status)) {
      await ctx.reply('/gif могут запрашивать только администраторы группы.');
      return;
    }
  }

  const status = await ctx.reply('⏳ Смотрю переписку и ищу смешную GIF…');
  const failText = 'Не удалось подобрать GIF. Попробуйте позже.';
  const connection = await pool.connect();
  let released = false;
  try {
    const rows = await selectRecentHumanMessages(
      chatId,
      ctx.msg!.message_id,
      config.GIF_LOOKBACK_MINUTES,
      config.GIF_MAX_MESSAGE_COUNT,
      connection,
    );
    if (!rows.length) {
      await ctx.api.editMessageText(chatId, status.message_id, 'За последние 10 минут нет сохранённых сообщений. Проверьте Privacy Mode в @BotFather, если в чате только что писали.');
      return;
    }
    connection.release();
    released = true;
    const prepared = prepareMessages(rows, config.GIF_MAX_INPUT_CHARS);
    if (!prepared.count) throw new Error('Input cannot fit text budget');

    const reaction = await suggestGifReaction(prepared.json, settings.sarcasmLevel, settings.responseTone, settings.generation);
    await recordOpenAiUsage(chatId, {
      kind: 'gif',
      model: reaction.usage.model,
      promptTokens: reaction.usage.promptTokens,
      completionTokens: reaction.usage.completionTokens,
      imageCount: reaction.usage.imageCount,
      estimatedCostUsd: reaction.usage.estimatedCostUsd,
    }).catch(() => console.error('OpenAI usage record failed', { chatId, kind: 'gif' }));

    let urls = await searchGiphyAnimations(reaction.query);
    if (!urls.length) urls = await searchGiphyAnimations('funny reaction');
    const animationUrl = pickRandomUrl(urls);
    if (!animationUrl) {
      await ctx.api.editMessageText(chatId, status.message_id, `${reaction.caption}\n\n(GIF не нашлась, осталась только подпись.)`);
      return;
    }

    const caption = reaction.caption.slice(0, config.TELEGRAM_MAX_CAPTION_LENGTH);
    await ctx.api.deleteMessage(chatId, status.message_id).catch(() => {});
    await ctx.replyWithAnimation(animationUrl, { caption });
  } catch {
    console.error('GIF reaction failed', { chatId });
    await ctx.api.editMessageText(chatId, status.message_id, failText).catch(() => ctx.reply(failText));
  } finally {
    if (!released) connection.release();
  }
}
