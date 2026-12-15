// Чаты Авто.ру: вебхук → заявка, повтор не дублирует, ответ уходит на /aggregators/auto/hook с ChatId.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { autoruAdUrl } from '@/lib/autoru';
import { yandexCardUrl } from '@/lib/yandex-card';

vi.mock('@/lib/notify', () => ({ notifyAutoruMessage: vi.fn() }));
process.env.AUTORU_CHAT_ID = 'test-chat-id-1234567890';
const sent: { url: string; body: { recipient: { id: string }; message: { text: string } } }[] = [];
vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => { sent.push({ url, body: JSON.parse(init.body) }); return new Response('', { status: 200 }); }));

const { POST } = await import('@/app/api/autoru/chat/route');
const { AUTORU_AUTOREPLY, autoruOfferId, inflight, sendAutoruMessage } = await import('@/lib/autoru-chat');
const { AVITO_AUTOREPLY } = await import('@/lib/avito-api');
const settle = () => Promise.all([...inflight]);
const uid = `test-${Date.now()}`;
const hook = (chatId: string, body: unknown) => POST(new Request(`http://x/api/autoru/chat?chat_id=${chatId}`, { method: 'POST', body: JSON.stringify(body) }));
const msg = (id: string, text: string) => ({ sender: { id: uid, name: 'ivan', url: 'https://auto.ru/cars/used/sale/bmw/m5/1097255222-276b1ca9/', title: 'BMW M5, 1670000 руб' }, message: { type: 'text', id, text } });

describe('чаты Авто.ру', () => {
  const clean = async () => { await db.lead.deleteMany({ where: { idempotencyKey: { startsWith: `autoru-chat:${uid}` } } }); await db.customer.deleteMany({ where: { autoruUserId: uid } }); };
  beforeAll(clean);
  afterAll(clean);

  it('ChatId в адресе как ?key= (так шлёт настоящий Авто.ру — без chat_id)', async () => {
    const r = await POST(new Request(`http://x/api/autoru/chat?key=${process.env.AUTORU_CHAT_ID}`, { method: 'POST', body: '{}' }));
    expect(r.status).toBe(200);
    expect((await POST(new Request('http://x/api/autoru/chat', { method: 'POST', body: '{}' }))).status).toBe(403);
  });

  it('без верного ChatId — 403', async () => {
    expect((await hook('wrong', msg(`${uid}-0`, 'привет'))).status).toBe(403);
  });

  it('первое сообщение — заявка «Продажи» с автоответом, повтор и второе сообщение — в ту же заявку', async () => {
    expect((await hook(process.env.AUTORU_CHAT_ID!, msg(`${uid}-1`, 'Машина в наличии?'))).status).toBe(200);
    await settle();
    const lead = await db.lead.findFirstOrThrow({ where: { idempotencyKey: `autoru-chat:${uid}:1097255222-276b1ca9` }, include: { notes: true } });
    expect(lead).toMatchObject({ direction: 'sales', channel: 'autoru', name: 'ivan', carInfo: 'BMW M5, 1670000 руб' });
    expect(lead.notes.map((n) => n.kind).sort()).toEqual(['autoru_in', 'autoru_out']);
    expect(AUTORU_AUTOREPLY).toBe(AVITO_AUTOREPLY);
    expect(sent[0].body.message.text).toBe(AVITO_AUTOREPLY);
    const customer = await db.customer.findFirstOrThrow({ where: { autoruUserId: uid } });
    expect(lead.customerId).toBe(customer.id);
    expect(customer.channel).toBe('autoru');
    expect(sent[0].url).toContain('/aggregators/auto/hook?token=test-chat-id-1234567890');
    expect(sent[0].body.recipient.id).toBe(uid);
    await hook(process.env.AUTORU_CHAT_ID!, msg(`${uid}-1`, 'Машина в наличии?')); // повтор того же сообщения
    await hook(process.env.AUTORU_CHAT_ID!, msg(`${uid}-2`, 'А торг?'));
    await settle();
    expect(sent.length).toBe(1); // автоответ — только на первое сообщение
    expect(await db.lead.count({ where: { idempotencyKey: { startsWith: `autoru-chat:${uid}` } } })).toBe(1);
    expect(await db.leadNote.count({ where: { leadId: lead.id, kind: 'autoru_in' } })).toBe(2);
  });

  it('ответ сотрудника уходит покупателю', async () => {
    await sendAutoruMessage(uid, 'Да, в наличии');
    expect(sent.at(-1)!.body.message.text).toBe('Да, в наличии');
  });

  it('ссылки: номер объявления, проверка адресов Авто.ру и Яндекса', () => {
    expect(autoruOfferId('https://auto.ru/cars/used/sale/bmw/m5/1097255222-276b1ca9/')).toBe('1097255222-276b1ca9');
    expect(autoruAdUrl('https://m.auto.ru/cars/used/sale/bmw/m5/1097255222-276b1ca9/?utm=1')).toBe('https://auto.ru/cars/used/sale/bmw/m5/1097255222-276b1ca9/');
    expect(autoruAdUrl('https://evil.ru/x')).toBeNull();
    expect(autoruAdUrl('')).toBe('');
    expect(yandexCardUrl('https://yandex.ru/maps/org/crave/123456/?ll=1')).toBe('https://yandex.ru/maps/org/crave/123456/');
    expect(yandexCardUrl('http://yandex.ru/maps/org/1')).toBeNull();
  });
});
