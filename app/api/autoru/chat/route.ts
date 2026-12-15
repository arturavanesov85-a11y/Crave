// Вебхук чатов Авто.ру («Добавить свой» канал). Авто.ру добавляет к адресу ?chat_id=<ChatId>;
// ChatId — секрет из AUTORU_CHAT_ID, без него запрос отклоняется.
import { timingSafeEqual } from 'node:crypto';
import { autoruChatConfigured, autoruChatId, handleAutoruMessage, type AutoruIncoming } from '@/lib/autoru-chat';

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(req: Request) {
  const q = new URL(req.url).searchParams;
  const got = q.get('chat_id') ?? q.get('token') ?? q.get('chatId') ?? '';
  if (!autoruChatConfigured() || !same(got, autoruChatId())) return new Response('forbidden', { status: 403 });
  let body: AutoruIncoming;
  try { body = (await req.json()) as AutoruIncoming; } catch { return new Response('bad request', { status: 400 }); }
  try {
    await handleAutoruMessage(body);
  } catch (e) {
    console.error('[autoru-chat]', e instanceof Error ? e.message : e);
    return new Response('error', { status: 500 }); // Авто.ру повторит — повтор отсеется по id сообщения
  }
  return Response.json({ ok: true });
}
