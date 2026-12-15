// Вебхук чатов Авто.ру («Добавить свой» канал). ChatId — секрет из AUTORU_CHAT_ID.
// По документации Авто.ру добавляет ?chat_id=<ChatId>, но на деле (2026-12-15) прислал запрос без параметров,
// поэтому ChatId записан прямо в «URL для webhooks» (?key=…), а ещё принимается из chat_id/token, заголовка или тела.
import { timingSafeEqual } from 'node:crypto';
import { autoruChatConfigured, autoruChatId, handleAutoruMessage, type AutoruIncoming } from '@/lib/autoru-chat';

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function POST(req: Request) {
  if (!autoruChatConfigured()) return new Response('forbidden', { status: 403 });
  const secret = autoruChatId();
  const q = new URL(req.url).searchParams;
  const raw = await req.text();
  let body: AutoruIncoming & { chat_id?: unknown; chatId?: unknown; token?: unknown } = {};
  let broken = false;
  try { const j = raw ? JSON.parse(raw) : {}; body = j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { broken = true; /* проверим ключ, потом ответим 400 */ }
  const candidates = [
    ...['key', 'chat_id', 'chatId', 'token'].map((k) => q.get(k)),
    ...[...req.headers.values()],
    body.chat_id, body.chatId, body.token,
  ].filter((v): v is string => typeof v === 'string');
  if (!candidates.some((v) => same(v.replace(/^Bearer\s+/i, '').trim(), secret))) {
    // Для разбора: только имена заголовков и полей, без значений.
    console.warn('[autoru-chat] отклонён запрос без ChatId', JSON.stringify({ query: [...q.keys()], headers: [...req.headers.keys()], body: Object.keys(body) }));
    return new Response('forbidden', { status: 403 });
  }
  if (broken) return new Response('bad request', { status: 400 });
  try {
    await handleAutoruMessage(body);
  } catch (e) {
    console.error('[autoru-chat]', e instanceof Error ? e.message : e);
    return new Response('error', { status: 500 }); // Авто.ру повторит — повтор отсеется по id сообщения
  }
  return Response.json({ ok: true });
}
