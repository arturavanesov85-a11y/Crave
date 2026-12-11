'use server';

// Действия раздела «AI-менеджер»: аварийная остановка, модели, режимы, лимиты, ссылки, проверка подключения.
import { revalidatePath } from 'next/cache';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { can, Forbidden, type Perm } from '@/lib/permissions';
import { audit } from '@/lib/orders';
import { AI_CHANNELS, AI_MODES, AI_SUBTYPES, setAiSetting, type AiMode, type ProviderName } from '@/lib/ai/settings';
import { ping } from '@/lib/ai/llm';
import { retryJob } from '@/lib/ai/jobs';
import { json } from '@/lib/db';
import { redirect } from 'next/navigation';
import { approveDraft, handleReply, ingest, rejectDraft, releaseToAi, takeOver, type ReplyTrace } from '@/lib/ai/engine';
import { addDoc, addFile, addUrl, deleteDoc, embedMissing, resyncUrl, sitePages, updateDoc } from '@/lib/ai/kb';
import { DIRECTION_URLS } from '@/lib/site';
import { rollbackPrompt, savePrompt, type PromptScope, type PromptSection } from '@/lib/ai/prompts';

type ActionState = { error?: string; ok?: string } | undefined;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const num = (fd: FormData, k: string) => {
  const n = Number(str(fd, k).replace(',', '.').replace(/\s/g, ''));
  if (!Number.isFinite(n) || n < 0) throw new Error('Проверьте числа в форме');
  return n;
};

async function run(perm: Perm | Perm[], fn: (userId: string) => Promise<string>): Promise<ActionState> {
  try {
    const user = await currentUser();
    if (!user) throw new Forbidden('Сессия истекла — войдите снова');
    if (!(Array.isArray(perm) ? perm : [perm]).some((p) => can(user, p))) throw new Forbidden();
    const ok = await fn(user.id);
    revalidatePath('/crm/ai', 'layout');
    return { ok };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Не удалось сохранить' };
  }
}

/** Аварийная остановка: AI перестаёт отправлять ответы во всех каналах, анализ и заявки продолжаются. */
export async function aiStopAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const on = str(fd, 'on') === '1';
    await setAiSetting('stop', { on, by: uid, at: new Date().toISOString(), reason: on ? str(fd, 'reason') || null : null }, uid);
    return on ? 'Автоматические ответы остановлены во всех каналах' : 'Автоматические ответы снова включены';
  });
}

export async function aiModelsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const provider = str(fd, 'provider') as ProviderName;
    const fallback = str(fd, 'fallback');
    const temperature = num(fd, 'temperature');
    const pick = (p: ProviderName) => ({ reply: str(fd, `${p}.reply`), analyze: str(fd, `${p}.analyze`), embed: str(fd, `${p}.embed`) });
    const openai = pick('openai'), yandex = pick('yandex');
    if ([...Object.values(openai), ...Object.values(yandex)].some((v) => !v)) throw new Error('Заполните названия всех моделей');
    await setAiSetting('models', { provider, fallback: fallback === 'openai' || fallback === 'yandex' ? fallback : null, openai, yandex, temperature }, uid);
    return 'Модели сохранены';
  });
}

export async function aiModesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const modes: Record<string, AiMode> = {};
    for (const ch of Object.keys(AI_CHANNELS)) {
      for (const sub of Object.keys(AI_SUBTYPES)) {
        const v = str(fd, `${ch}.${sub}`);
        if (v in AI_MODES) modes[`${ch}.${sub}`] = v as AiMode;
      }
    }
    await setAiSetting('modes', modes, uid);
    return 'Режимы сохранены';
  });
}

export async function aiLimitsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    await setAiSetting('limits', {
      dayKop: Math.round(num(fd, 'dayRub') * 100),
      monthKop: Math.round(num(fd, 'monthRub') * 100),
      repliesPerConversationHour: Math.max(1, Math.round(num(fd, 'repliesPerConversationHour'))),
      clientMessagesPerMinute: Math.max(1, Math.round(num(fd, 'clientMessagesPerMinute'))),
    }, uid);
    await setAiSetting('timing', { debounceSec: Math.min(120, num(fd, 'debounceSec')), typing: fd.get('typing') === 'on' }, uid);
    return 'Лимиты сохранены';
  });
}

export async function aiPricesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    // Строки «модель; ₽ за 1 млн входящих токенов; ₽ за 1 млн исходящих».
    const prices: Record<string, { inKop: number; outKop: number }> = {};
    for (const line of str(fd, 'prices').split('\n').map((l) => l.trim()).filter(Boolean)) {
      const [model, a, b] = line.split(/[;\t]/).map((x) => x.trim());
      const inRub = Number((a ?? '').replace(',', '.').replace(/\s/g, '')), outRub = Number((b ?? '0').replace(',', '.').replace(/\s/g, ''));
      if (!model || !Number.isFinite(inRub) || !Number.isFinite(outRub)) throw new Error(`Не разобрал строку: «${line}»`);
      prices[model] = { inKop: Math.round(inRub * 100), outKop: Math.round(outRub * 100) };
    }
    await setAiSetting('prices', prices, uid);
    return 'Цены сохранены';
  });
}

export async function aiLinksAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const links = { sales: str(fd, 'sales'), rental: str(fd, 'rental'), order: str(fd, 'order'), service: str(fd, 'service'), lead: str(fd, 'lead') };
    for (const v of Object.values(links)) if (v && !/^https:\/\/\S+$/.test(v)) throw new Error(`Ссылка должна начинаться с https://: ${v}`);
    await setAiSetting('links', links, uid);
    return 'Ссылки сохранены';
  });
}

export async function aiPingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const p = str(fd, 'provider') === 'yandex' ? 'yandex' : 'openai';
    try {
      const r = await ping(p);
      await audit(db, uid, 'ai.ping', 'ai', p, { ok: true, r });
      return `Связь есть — ${r}`;
    } catch (e) {
      await audit(db, uid, 'ai.ping', 'ai', p, { ok: false, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  });
}

export async function aiRetryJobAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const id = str(fd, 'id');
    await retryJob(id);
    await audit(db, uid, 'ai.job.retry', 'ai_job', id);
    return 'Задача снова в очереди';
  });
}

export async function aiAlertCloseAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.dialogs', async (uid) => {
    const id = str(fd, 'id');
    await db.aiAlert.update({ where: { id }, data: { status: 'closed', closedBy: uid, closedAt: new Date() } });
    await audit(db, uid, 'ai.alert.close', 'ai_alert', id);
    return 'Закрыто';
  });
}


// ---------- Песочница: переписка с AI внутри CRM, без отправки клиентам и без записи заявок ----------

export async function aiSandboxNewAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(['ai.dialogs', 'ai.manage'], async (uid) => {
    const emulate = str(fd, 'emulate') === 'ig' ? 'ig' : 'tg';
    const subtype = str(fd, 'subtype') === 'comment' ? 'comment' : 'direct';
    const post = str(fd, 'post');
    const contact = await db.aiContact.upsert({ where: { channel_externalId: { channel: 'test', externalId: uid } }, create: { channel: 'test', externalId: uid, name: 'Тестовый клиент' }, update: {} });
    // Каждый тест начинается с чистой памяти о клиенте.
    await db.aiContact.update({ where: { id: contact.id }, data: { memory: null, phone: null, consentAt: null, name: 'Тестовый клиент' } });
    const conv = await db.aiConversation.create({ data: { contactId: contact.id, channel: 'test', subtype, threadKey: `test:${uid}:${Date.now()}`, source: JSON.stringify({ emulate, ...(post ? { post } : {}) }) } });
    return `go:${conv.id}`;
  }).then((r) => {
    if (r?.ok?.startsWith('go:')) redirect(`/crm/ai/sandbox?c=${r.ok.slice(3)}`);
    return r;
  });
}

export async function aiSandboxSendAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(['ai.dialogs', 'ai.manage'], async (uid) => {
    const conv = await db.aiConversation.findUniqueOrThrow({ where: { id: str(fd, 'c') }, include: { contact: true } });
    if (conv.channel !== 'test' || conv.contact.externalId !== uid) throw new Forbidden();
    const text = str(fd, 'text');
    if (!text) throw new Error('Напишите сообщение');
    await ingest({ channel: 'test', subtype: conv.subtype as 'direct' | 'comment', threadKey: conv.threadKey, contact: { externalId: uid }, message: { externalId: `t${Date.now()}`, text }, source: json<Record<string, unknown>>(conv.source, {}) }, { noQueue: true });
    const trace = await handleReply(conv.id, { dryRun: true }).catch((e: unknown) => ({ status: 'error', error: e instanceof Error ? e.message : String(e) }) as ReplyTrace);
    if (trace.status !== 'sent') {
      const why = trace.status === 'skip' ? 'AI решил не отвечать' : trace.status === 'error' ? `Ошибка: ${trace.error}` : `Ответа нет (${trace.status})`;
      await db.aiMessage.create({ data: { conversationId: conv.id, role: 'system', text: why, meta: JSON.stringify({ trace }) } });
      if (trace.status === 'error') throw new Error(trace.error ?? 'Ошибка');
    }
    return 'Готово';
  });
}

// ---------- Инструкции ----------

export async function aiPromptSaveAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const v = await savePrompt(str(fd, 'section') as PromptSection, str(fd, 'scope') as PromptScope, String(fd.get('text') ?? ''), uid);
    return `Сохранено, версия ${v}`;
  });
}

export async function aiPromptRollbackAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const v = await rollbackPrompt(str(fd, 'section') as PromptSection, str(fd, 'scope') as PromptScope, Number(str(fd, 'version')), uid);
    return `Восстановлено как версия ${v}`;
  });
}

// ---------- Диалоги: черновики, перехват ----------

export async function aiDraftAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.dialogs', async (uid) => {
    const id = str(fd, 'id');
    if (str(fd, 'do') === 'reject') {
      await rejectDraft(id, uid);
      return 'Черновик отклонён';
    }
    await approveDraft(id, String(fd.get('text') ?? ''), uid);
    return 'Отправляется';
  });
}

export async function aiTakeoverAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.dialogs', async (uid) => {
    const id = str(fd, 'id');
    if (str(fd, 'do') === 'release') {
      await releaseToAi(id, uid);
      return 'Диалог возвращён AI';
    }
    await takeOver(id, uid);
    return 'Диалог у вас — AI не отвечает';
  });
}

// ---------- База знаний ----------

const dateOrNull = (v: string) => (v ? new Date(`${v}T00:00:00+03:00`) : null);

export async function kbAddAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const kind = str(fd, 'kind');
    const opts = { title: str(fd, 'title') || undefined, priority: Math.round(num(fd, 'priority') || 0), reviewAt: dateOrNull(str(fd, 'reviewAt')) };
    if (kind === 'url') {
      await addUrl(str(fd, 'url'), opts, uid);
      return 'Страница загружена';
    }
    if (kind === 'file') {
      const files = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
      if (!files.length) throw new Error('Выберите файл');
      const errors: string[] = [];
      for (const f of files) {
        try {
          await addFile(f.name, Buffer.from(await f.arrayBuffer()), files.length > 1 ? { ...opts, title: undefined } : opts, uid);
        } catch (e) {
          errors.push(`${f.name}: ${e instanceof Error ? e.message : e}`);
        }
      }
      if (errors.length) throw new Error(`Загружено ${files.length - errors.length} из ${files.length}. ${errors.join('; ')}`);
      return files.length > 1 ? `Загружено файлов: ${files.length}` : 'Файл загружен';
    }
    if (!opts.title) throw new Error('Укажите название');
    await addDoc({ title: opts.title, kind: 'manual', text: String(fd.get('text') ?? ''), priority: opts.priority, reviewAt: opts.reviewAt }, uid);
    return 'Добавлено';
  });
}

export async function kbEditAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const id = str(fd, 'id');
    const doc = str(fd, 'do');
    if (doc === 'delete') {
      await deleteDoc(id, uid);
      return 'Удалено';
    }
    if (doc === 'resync') {
      await resyncUrl(id, uid);
      return 'Страница обновлена';
    }
    await updateDoc(id, { title: str(fd, 'title'), priority: Math.round(num(fd, 'priority') || 0), reviewAt: dateOrNull(str(fd, 'reviewAt')), ...(fd.has('text') ? { text: String(fd.get('text') ?? '') } : {}) }, uid);
    return 'Сохранено';
  });
}

export async function kbSitePagesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run('ai.manage', async (uid) => {
    const origin = (base: string) => (base.startsWith('http') ? base.replace(/\/$/, '') : `${str(fd, 'origin')}${base}`.replace(/\/$/, ''));
    const pages = sitePages({ rental: origin(DIRECTION_URLS.rental), sales: origin(DIRECTION_URLS.sales), service: origin(DIRECTION_URLS.service) });
    const have = new Set((await db.kbDoc.findMany({ where: { kind: 'url' }, select: { source: true } })).map((d) => d.source));
    let added = 0;
    const errors: string[] = [];
    for (const p of pages.filter((p) => !have.has(p.url))) {
      try {
        await addUrl(p.url, { title: p.title, priority: p.priority }, uid);
        added++;
      } catch (e) {
        errors.push(`${p.title}: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (errors.length) throw new Error(`Добавлено ${added}. Не получилось: ${errors.join('; ')}`);
    return added ? `Добавлено страниц: ${added}` : 'Все страницы уже в базе';
  });
}

export async function kbEmbedAction(_: ActionState, _fd: FormData): Promise<ActionState> {
  return run('ai.manage', async () => `Смысловой поиск: обработано фрагментов ${await embedMissing({ limit: 2000 })}`);
}

// ---------- Оценка ответов в песочнице ----------

/** Оценить ответ AI в тесте: автор теста или сотрудник с правом «Настройки AI» (разбор). */
export async function aiRateAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(['ai.dialogs', 'ai.manage'], async (uid) => {
    const user = await currentUser();
    const msg = await db.aiMessage.findUniqueOrThrow({ where: { id: str(fd, 'id') }, include: { conversation: true } });
    if (msg.role !== 'ai' || msg.conversation.channel !== 'test') throw new Forbidden();
    if (!msg.conversation.threadKey.startsWith(`test:${uid}:`) && !(user && can(user, 'ai.manage'))) throw new Forbidden();
    const r = str(fd, 'rating');
    const rating = r === 'good' || r === 'bad' ? r : null;
    const note = String(fd.get('note') ?? '').trim().slice(0, 2000) || null;
    await db.aiMessage.update({ where: { id: msg.id }, data: { rating, ratingNote: rating === 'bad' ? note : null, ratedById: rating ? uid : null, ratedAt: rating ? new Date() : null } });
    await audit(db, uid, 'ai.test.rate', 'ai_message', msg.id, { rating, note });
    return rating === 'good' ? 'Отмечено: хороший ответ' : rating === 'bad' ? 'Отмечено: плохой ответ' : 'Оценка снята';
  });
}
