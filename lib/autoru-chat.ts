// Чаты Авто.ру → заявки «Продажи». Подключение в кабинете Авто.ру: Настройки → Чаты → «Добавить свой»:
// «URL для webhooks» — https://<сайт салона>/api/autoru/chat, «ChatId» — AUTORU_CHAT_ID из .env (он же секрет:
// Авто.ру присылает его в каждом запросе, чужие запросы без него отклоняются).
// Документация: yandex.ru/dev/autoru/doc/ru/reference/chats/basic/chats-user-message (входящее)
// и …/chats-operator-message (ответ: POST /aggregators/auto/hook?token=<ChatId>).
// Историю переписки Авто.ру через этот канал не отдаёт — храним её сами в заметках заявки (autoru_in / autoru_out).
import { AVITO_AUTOREPLY } from './avito-api';
import { db, json } from './db';

export type AutoruIncoming = {
  sender?: { id?: string; name?: string; photo?: string; url?: string; title?: string };
  message?: { type?: string; id?: string; text?: string; file?: string; thumb?: string };
};

export const autoruChatId = () => process.env.AUTORU_CHAT_ID?.trim() || '';
export const autoruChatConfigured = () => autoruChatId().length >= 16;

/** Номер объявления из ссылки Авто.ру: …/1097255222-276b1ca9/ → 1097255222-276b1ca9. */
export const autoruOfferId = (url?: string | null) => (url?.match(/\/(\d{5,}-[0-9a-f]+)\/?(?:[?#]|$)/i) ?? [])[1] ?? null;

const msgText = (m: NonNullable<AutoruIncoming['message']>) =>
  (m.text?.trim() || (m.file ? (m.type === 'image' || /\.(jpe?g|png|webp|heic)(\?|$)/i.test(m.file) ? '[фото]' : '[файл]') : `[${m.type || 'сообщение'}]`)).slice(0, 3000);

/** «Mercedes-Benz E-Класс V (W213), 1670000 руб» → цена в рублях. */
const titlePrice = (t?: string) => Number((t?.match(/(\d[\d\s]{4,})\s*(руб|₽)/) ?? [])[1]?.replace(/\s/g, '') || 0);

/** Машина салона, к объявлению которой пришло сообщение: по сохранённой ссылке, иначе по марке и цене из заголовка. */
async function findCar(url: string | null, title: string | undefined) {
  const id = autoruOfferId(url);
  const cars = await db.saleCar.findMany({ where: { avito: { contains: '"autoru"' } }, select: { id: true, title: true, make: true, price: true, avito: true } });
  if (id) {
    const byUrl = cars.find((c) => c.avito?.includes(id));
    if (byUrl) return { car: byUrl, linked: true };
  }
  const price = titlePrice(title);
  const t = (title ?? '').toLowerCase();
  const same = cars.filter((c) => {
    const a = json<{ autoru?: { on?: boolean } }>(c.avito, {}).autoru;
    return a?.on && price && c.price && Math.round(c.price / 100) === price && t.includes(c.make.toLowerCase());
  });
  return same.length === 1 ? { car: same[0], linked: false } : null;
}

/** Ключ уже использован — сообщение обработано раньше (Авто.ру может прислать его повторно). */
async function claim(key: string) {
  try { await db.notification.create({ data: { key } }); return true; } catch { return false; }
}

/** Автоответ — тот же текст, что и на Авито. */
export const AUTORU_AUTOREPLY = AVITO_AUTOREPLY;

/** Автоответ и уведомление идут после ответа Авто.ру «200», чтобы вебхук не ждал внешних запросов. Тесты ждут их здесь. */
export const inflight = new Set<Promise<unknown>>();
function later(fn: () => Promise<unknown>) {
  const p = fn().catch((e) => console.error('[autoru-chat]', e instanceof Error ? e.message : e)).finally(() => inflight.delete(p));
  inflight.add(p);
}

/** AI-сводка по заявке после паузы (lib/ai/lead-brief.ts). */
async function briefLater(leadId: string) {
  const { scheduleLeadBrief } = await import('./ai/lead-brief');
  await scheduleLeadBrief(leadId).catch((e) => console.warn('[lead-brief]', e instanceof Error ? e.message : e));
}

/** Входящее сообщение из чата Авто.ру: новая заявка (один покупатель + одно объявление = одна заявка) или заметка в существующей. */
export async function handleAutoruMessage(body: AutoruIncoming): Promise<'lead' | 'note' | 'skip'> {
  const s = body.sender ?? {}, m = body.message ?? {};
  if (!s.id || (!m.text && !m.file)) return 'skip';
  if (m.id && !(await claim(`autoru-msg:${m.id}`))) return 'skip';
  const buyer = (s.name || 'Покупатель с Авто.ру').slice(0, 120);
  const text = msgText(m);
  const url = s.url && /^https:\/\/([a-z]+\.)?auto\.ru\//.test(s.url) ? s.url.split(/[?#]/)[0] : null;
  const offer = autoruOfferId(url);
  const key = `autoru-chat:${s.id}:${offer ?? 'none'}`;
  const { notifyAutoruMessage } = await import('./notify');
  const existing = await db.lead.findUnique({ where: { idempotencyKey: key } });
  if (existing) {
    await db.leadNote.create({ data: { leadId: existing.id, kind: 'autoru_in', text } });
    // Закрытая заявка снова в работе — покупатель написал ещё раз.
    await db.lead.update({ where: { id: existing.id }, data: { viewedAt: null, ...(['converted', 'rejected', 'spam'].includes(existing.status) && !existing.orderId ? { status: 'new', stage: 'new', closedAt: null } : {}) } });
    later(async () => { await notifyAutoruMessage(existing.id, buyer, s.title ?? null, text, false, url); await briefLater(existing.id); });
    return 'note';
  }
  const found = await findCar(url, s.title);
  // Ссылка на объявление сохраняется в карточке машины сама — по ней «Авто.ру» в списке машин становится ссылкой.
  if (found && !found.linked && url) {
    const cur = json<Record<string, unknown> & { autoru?: Record<string, unknown> }>(found.car.avito, {});
    if (cur.autoru && !cur.autoru.url) await db.saleCar.update({ where: { id: found.car.id }, data: { avito: JSON.stringify({ ...cur, autoru: { ...cur.autoru, url } }) } });
  }
  // Карточка клиента: один покупатель Авто.ру — один клиент (телефон Авто.ру не передаёт), как на Авито.
  const customer = (await db.customer.findFirst({ where: { autoruUserId: s.id } }))
    ?? (await db.customer.create({ data: { fullName: buyer, phone: null, channel: 'autoru', autoruUserId: s.id, directions: { create: { direction: 'sales' } } } }));
  await db.customerDirection.upsert({ where: { customerId_direction: { customerId: customer.id, direction: 'sales' } }, update: {}, create: { customerId: customer.id, direction: 'sales' } });
  const lead = await db.lead.create({
    data: {
      direction: 'sales', site: 'autoru', channel: 'autoru', kind: 'autoru_message', name: buyer, phone: '', message: text.slice(0, 2000),
      idempotencyKey: key, saleCarId: found?.car.id ?? null, carInfo: s.title?.slice(0, 300) ?? found?.car.title ?? null, customerId: customer.id,
      payload: JSON.stringify({ autoruUserId: s.id, autoruOfferId: offer, itemUrl: url, photo: s.photo ?? null }),
    },
  });
  await db.leadNote.create({ data: { leadId: lead.id, kind: 'autoru_in', text } });
  // Автоответ на первое сообщение в новом чате — как на Авито.
  later(async () => {
    try {
      await sendAutoruMessage(s.id!, AUTORU_AUTOREPLY);
      await db.leadNote.create({ data: { leadId: lead.id, kind: 'autoru_out', text: AUTORU_AUTOREPLY } });
    } catch (e) {
      await db.leadNote.create({ data: { leadId: lead.id, kind: 'system', text: `Автоответ в Авто.ру не отправлен: ${e instanceof Error ? e.message.slice(0, 200) : e}` } });
    }
    await notifyAutoruMessage(lead.id, buyer, s.title ?? null, text, true, url);
    await briefLater(lead.id);
  });
  return 'lead';
}

// В документации два адреса для ответа. Проверено 2026-12-15: chat-api-ext.vertis.yandex.net принимает запрос по ChatId
// без ключа (на выдуманного получателя отвечает «Chat room … not found»), apiauto.ru без отдельной авторизации — 401/404.
const HOOKS = ['https://chat-api-ext.vertis.yandex.net/api/1.x/aggregators/auto/hook', 'https://apiauto.ru/1.0/aggregators/auto/hook'];

/** Сообщение покупателю в чат Авто.ру от имени CRAVE. recipient — id пользователя Авто.ру из входящего сообщения. */
export async function sendAutoruMessage(recipient: string, text: string) {
  const token = autoruChatId();
  if (!token) throw new Error('Чаты Авто.ру не подключены: нет AUTORU_CHAT_ID');
  const body = JSON.stringify({ sender: { name: 'CRAVE' }, recipient: { id: recipient }, message: { type: 'text', id: `crave-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, text } });
  const headers = { 'content-type': 'application/json', accept: 'application/json' };
  const errors: string[] = [];
  for (const url of HOOKS) {
    try {
      const r = await fetch(`${url}?token=${encodeURIComponent(token)}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
      if (r.ok) return;
      errors.push(`${new URL(url).hostname}: ${r.status} ${(await r.text()).slice(0, 150)}`);
      if (r.status < 500) break; // запрос дошёл, но не принят — второй адрес не поможет
    } catch (e) { errors.push(`${new URL(url).hostname}: ${e instanceof Error ? e.message : e}`); }
  }
  throw new Error(`Авто.ру не принял сообщение (${errors.join('; ')})`);
}

/** Данные чата Авто.ру из заявки. */
export function leadAutoruChat(payload: string | null) {
  const p = json<{ autoruUserId?: string; itemUrl?: string | null }>(payload, {});
  return p.autoruUserId ? { user: p.autoruUserId, item: p.itemUrl ?? null } : null;
}
