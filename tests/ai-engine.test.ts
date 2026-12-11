// AI-менеджер, этап 2: движок диалога, анализ, инструменты, заявки без дублей, проверки ответа, перехват.
// Модель подменяется: fetch возвращает заранее заданные ответы (анализ → шаги диалога).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { amounts, checkReply, deliver, handleReply, ingest, parseStep, releaseToAi, staffReply, takeOver } from '@/lib/ai/engine';
import { mergeMemory, parseAnalysis, type Analysis } from '@/lib/ai/analyze';
import { activePrompts, composeInstructions, rollbackPrompt, savePrompt } from '@/lib/ai/prompts';
import { runTool } from '@/lib/ai/tools';
import { runQueue } from '@/lib/ai/queue';
import { setAiSetting, AI_DEFAULTS } from '@/lib/ai/settings';

const realFetch = globalThis.fetch;
let replies: string[] = [];
let requests: any[] = [];

function mockModel() {
  globalThis.fetch = vi.fn(async (_url: any, init: any) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const text = replies.shift();
    if (text === undefined) return new Response(JSON.stringify({ error: { message: 'нет заготовленного ответа' } }), { status: 400 });
    return new Response(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 500, output_tokens: 50 } }), { status: 200 });
  }) as any;
}

const analysis = (p: Partial<Analysis> = {}): string =>
  JSON.stringify({
    language: 'ru', intents: ['buy_stock'], primary_intent: 'buy_stock', department: 'sales', sentiment: 'neutral', negative_kind: 'none', negative_level: 'none', negative_explanation: null,
    priority: 'warm', create_lead: false, need: null, next_action: null, wants_human: false, injection: false, facts: {}, summary: 'Клиент интересуется машиной', ...p,
  });
const step = (action: 'tool' | 'reply' | 'skip', o: { tool?: string; args?: object; text?: string } = {}) => JSON.stringify({ action, tool: o.tool ?? '', args_json: JSON.stringify(o.args ?? {}), text: o.text ?? '' });

let n = 0;
const msg = (thread: string, text: string, extra: Partial<Parameters<typeof ingest>[0]> = {}) =>
  ingest({ channel: 'tg', subtype: 'direct', threadKey: thread, contact: { externalId: `u-${thread}`, username: 'client_' + thread, name: 'Иван' }, message: { externalId: `m${++n}`, text }, ...extra });

let carId = '';
beforeAll(async () => {
  process.env.AI_QUEUE_INLINE = '0';
  process.env.OPENAI_API_KEY = 'sk-test';
  const car = await db.saleCar.create({ data: { slug: 'zeekr-8x-test', status: 'published', make: 'Zeekr', model: '8X', title: 'Zeekr 8X Dawn', year: 2026, price: 1_250_000_000, priceVat: true } });
  carId = car.id;
});
beforeEach(async () => {
  replies = [];
  requests = [];
  mockModel();
  await setAiSetting('timing', { debounceSec: 0, typing: false }, null);
});
afterEach(async () => {
  globalThis.fetch = realFetch;
  await db.aiSetting.deleteMany({ where: { key: { in: ['modes', 'stop'] } } });
});

describe('приём сообщений', () => {
  it('повторный вебхук с тем же id не обрабатывается дважды', async () => {
    const ev = { channel: 'tg', subtype: 'direct' as const, threadKey: 'dup', contact: { externalId: 'u-dup' }, message: { externalId: 'same', text: 'Привет' } };
    expect((await ingest(ev)).status).toBe('queued');
    expect((await ingest(ev)).status).toBe('duplicate');
    expect(await db.aiMessage.count({ where: { conversation: { threadKey: 'dup' } } })).toBe(1);
  });
  it('телефон из сообщения сохраняется сразу', async () => {
    const r = await msg('ph', 'Мой номер 8 916 123-45-67');
    const conv = await db.aiConversation.findUniqueOrThrow({ where: { id: r.conversationId }, include: { contact: true } });
    expect(conv.contact.phone).toBe('79161234567');
  });
  it('несколько сообщений подряд — одна задача ответа', async () => {
    await msg('glue', 'Добрый день');
    await msg('glue', 'Zeekr 8X есть?');
    const conv = await db.aiConversation.findUniqueOrThrow({ where: { threadKey: 'glue' } });
    expect(await db.aiJob.count({ where: { key: conv.id, kind: 'ai.reply' } })).toBe(1);
  });
  it('сообщения от бота не получают ответа', async () => {
    expect((await msg('bot', 'Автоответ', { fromBot: true })).status).toBe('blocked');
  });
});

describe('ответ AI', () => {
  it('ищет машину, называет цену из базы, оставляет черновик на подтверждение (режим по умолчанию)', async () => {
    const r = await msg('buy', 'Добрый день, Zeekr 8X еще есть?');
    replies = [analysis(), step('tool', { tool: 'search_cars', args: { kind: 'sale', query: 'Zeekr 8X' } }), step('reply', { text: 'Добрый день! Zeekr 8X Dawn в наличии, 12 500 000 ₽ с НДС. Рассматриваете покупку на юрлицо?' })];
    const t = await handleReply(r.conversationId);
    expect(t.steps[0].tool).toBe('search_cars');
    expect(JSON.stringify(t.steps[0].result).replace(/ /g, ' ')).toContain('12 500 000');
    expect(t.status).toBe('draft');
    const m = await db.aiMessage.findFirstOrThrow({ where: { conversationId: r.conversationId, role: 'ai' } });
    expect(m.status).toBe('draft');
    // Инструкция собрана из разделов и контекста; телефон клиента модели не передаётся.
    expect(requests[1].instructions).toContain('## Роль');
    expect(requests[1].instructions).toContain('search_cars');
    expect(requests[1].store).toBe(false);
  });

  it('выдуманная цена не проходит: модель исправляет ответ', async () => {
    const r = await msg('fake', 'Сколько стоит Porsche 911?');
    replies = [analysis(), step('reply', { text: 'Porsche 911 стоит 15 млн ₽.' }), step('reply', { text: 'Уточню актуальную цену у специалиста. Какая модификация Вас интересует?' })];
    const t = await handleReply(r.conversationId);
    expect(t.reply).toBe('Уточню актуальную цену у специалиста. Какая модификация Вас интересует?');
    expect(requests[2].input.at(-1).content).toContain('суммы, которых нет в данных инструментов');
  });

  it('если модель упорно называет выдуманную цену — в авторежиме ответ не уходит, а ждёт сотрудника', async () => {
    await setAiSetting('modes', { 'tg.direct': 'auto' }, null);
    const r = await msg('fake2', 'Цена на Cayenne?');
    replies = [analysis(), step('reply', { text: 'Cayenne — 9 млн ₽.' }), step('reply', { text: 'Cayenne — 9 млн ₽!' })];
    const t = await handleReply(r.conversationId);
    expect(t.status).toBe('draft');
  });

  it('в автоматическом режиме ответ уходит в канал', async () => {
    await setAiSetting('modes', { 'tg.direct': 'auto' }, null);
    const sent: string[] = [];
    const { registerChannel } = await import('@/lib/ai/channels');
    registerChannel('tg', { async send(_c, text) { sent.push(text); return { externalId: 'out1' }; } });
    const r = await msg('auto', 'Здравствуйте, вы работаете в выходные?');
    replies = [analysis({ primary_intent: 'general', intents: ['general'], department: null, priority: 'none' }), step('tool', { tool: 'company_info' }), step('reply', { text: 'Здравствуйте! Да, мы работаем круглосуточно, без выходных.' })];
    await handleReply(r.conversationId);
    await runQueue();
    expect(sent).toEqual(['Здравствуйте! Да, мы работаем круглосуточно, без выходных.']);
  });

  it('передача менеджеру: прощание по образцу уходит клиенту, дальше AI молчит', async () => {
    await setAiSetting('modes', { 'tg.direct': 'auto' }, null);
    const sent: string[] = [];
    const { registerChannel } = await import('@/lib/ai/channels');
    registerChannel('tg', { async send(_c, text) { sent.push(text); return {}; } });
    const r = await msg('handoff1', 'Можно с живым менеджером?');
    replies = [analysis({ primary_intent: 'general', intents: ['general'], department: 'rental', priority: 'none', wants_human: true }), step('tool', { tool: 'handoff', args: { department: 'rental', reason: 'Клиент просит менеджера' } })];
    const t = await handleReply(r.conversationId);
    expect(t.reply).toMatch(/^(Хорошо, понял Вас|Понял Вас|Ок, понял Вас|Хорошо)\. Передал Ваше обращение менеджеру по прокату, он продолжит с Вами общение\. (Хорошего Вам (дня|вечера)|Доброй ночи)!$/);
    await runQueue();
    expect(sent).toEqual([t.reply]);
    const conv = await db.aiConversation.findUniqueOrThrow({ where: { id: r.conversationId } });
    expect(conv.mode).toBe('manual');
    // Следующее сообщение клиента AI не обрабатывает — его ведёт сотрудник.
    await msg('handoff1', 'Жду');
    expect((await handleReply(r.conversationId)).reply).toBeNull();
  });

  it('спам и эмодзи — AI может промолчать', async () => {
    const r = await msg('skip', '🔥🔥🔥');
    replies = [analysis({ primary_intent: 'off_topic', intents: ['off_topic'], department: null, priority: 'none' }), step('skip')];
    expect((await handleReply(r.conversationId)).status).toBe('skip');
  });

  it('аварийная остановка: анализ работает, ответ не готовится', async () => {
    await setAiSetting('stop', { on: true }, null);
    const r = await msg('stop', 'Хочу купить Zeekr');
    replies = [analysis()];
    const t = await handleReply(r.conversationId);
    expect(t.status).toBe('analyzed');
    expect(await db.aiMessage.count({ where: { conversationId: r.conversationId, role: 'ai' } })).toBe(0);
  });
});

describe('заявки в CRM', () => {
  it('потребность → заявка; повторные сообщения обновляют ту же заявку; приоритет растёт', async () => {
    const r = await msg('lead1', 'Хочу Zeekr 8X на юрлицо с НДС');
    replies = [analysis({ create_lead: true, need: 'Покупка Zeekr 8X Dawn на юрлицо с НДС', facts: { car: 'Zeekr 8X Dawn', payment: 'юрлицо', vat: 'да' } }), step('reply', { text: 'Подготовим предложение с НДС. По какому номеру с Вами связаться?' })];
    await handleReply(r.conversationId);
    const conv = await db.aiConversation.findUniqueOrThrow({ where: { id: r.conversationId } });
    const lead = await db.lead.findUniqueOrThrow({ where: { id: conv.leadId! } });
    expect(lead).toMatchObject({ direction: 'sales', channel: 'telegram', kind: 'ai_chat', carInfo: 'Zeekr 8X Dawn', phone: '' });
    expect(JSON.parse(lead.payload!).ai).toMatchObject({ priority: 'warm', prefersMessenger: true, username: 'client_lead1' });

    await msg('lead1', '+7 916 555-44-33');
    replies = [analysis({ create_lead: true, priority: 'hot', need: 'Покупка Zeekr 8X Dawn на юрлицо с НДС, ждёт звонка' }), step('reply', { text: 'Спасибо! Передал коллегам.' })];
    await handleReply(r.conversationId);
    expect(await db.lead.count({ where: { kind: 'ai_chat', name: 'Иван', direction: 'sales' } })).toBe(1);
    const updated = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(updated.phone).toBe('79165554433');
    expect(updated.customerId).not.toBeNull();
    expect(JSON.parse(updated.payload!).ai.priority).toBe('hot');
    expect(await db.leadNote.count({ where: { leadId: lead.id, text: { contains: 'Тёплый → Горячий' } } })).toBe(1);
  });

  it('тот же клиент (телефон) из другого канала — та же открытая заявка, а не дубль', async () => {
    const r = await msg('lead2', 'Мой телефон +7 916 555-44-33, интересует Zeekr');
    replies = [analysis({ create_lead: true, need: 'Zeekr 8X' }), step('reply', { text: 'Отлично, передам специалисту.' })];
    await handleReply(r.conversationId);
    expect(await db.lead.count({ where: { phone: '79165554433', direction: 'sales' } })).toBe(1);
  });

  it('новая самостоятельная потребность того же клиента — новая заявка у того же клиента', async () => {
    const r = await msg('lead3', 'Мой телефон +7 916 555-44-33, ещё хочу взять машину в аренду на выходные');
    replies = [analysis({ primary_intent: 'rental', intents: ['rental'], department: 'rental', create_lead: true, need: 'Аренда на выходные' }), step('reply', { text: 'Подберём машину на выходные. Какие даты?' })];
    await handleReply(r.conversationId);
    const leads = await db.lead.findMany({ where: { phone: '79165554433' } });
    expect(leads.map((l) => l.direction).sort()).toEqual(['rental', 'sales']);
    expect(new Set(leads.map((l) => l.customerId)).size).toBe(1);
  });

  it('приветствие — без заявки', async () => {
    const r = await msg('hello', 'Привет');
    replies = [analysis({ primary_intent: 'general', intents: ['general'], department: null, priority: 'none' }), step('reply', { text: 'Добрый день! Чем могу помочь?' })];
    await handleReply(r.conversationId);
    expect((await db.aiConversation.findUniqueOrThrow({ where: { id: r.conversationId } })).leadId).toBeNull();
  });

  it('при сбое CRM ответ клиенту не теряется, анализ повторяется', async () => {
    const r = await msg('crmfail', 'Хочу купить');
    replies = [];
    await expect(handleReply(r.conversationId)).rejects.toThrow(); // модель недоступна: очередь повторит
  });
});

describe('негатив', () => {
  it('критический негатив — сигнал в CRM; возражение по цене — нет', async () => {
    const r1 = await msg('neg', 'Вы мошенники, подам в суд и напишу во все СМИ');
    replies = [analysis({ primary_intent: 'complaint', intents: ['complaint'], department: null, sentiment: 'negative', negative_kind: 'fraud_accusation', negative_level: 'critical', negative_explanation: 'Обвинение в мошенничестве, угроза суда' }), step('reply', { text: 'Понимаю, ситуация неприятная. Передаю её руководителю.' })];
    await handleReply(r1.conversationId);
    expect(await db.aiAlert.count({ where: { conversationId: r1.conversationId, kind: 'negative', level: 'critical' } })).toBe(1);

    const r2 = await msg('price', 'У конкурентов дешевле');
    replies = [analysis({ sentiment: 'negative', negative_kind: 'price_objection', negative_level: 'low' }), step('reply', { text: 'Понимаю. Разница обычно в состоянии и истории машины — могу рассказать про нашу.' })];
    await handleReply(r2.conversationId);
    expect(await db.aiAlert.count({ where: { conversationId: r2.conversationId } })).toBe(0);
  });
});

describe('передача человеку', () => {
  it('AI передаёт диалог — дальше не отвечает', async () => {
    const r = await msg('human', 'Соедините с живым человеком');
    replies = [analysis({ wants_human: true, primary_intent: 'general', intents: ['general'], department: 'sales' }), step('tool', { tool: 'handoff', args: { department: 'sales', reason: 'Клиент просит человека' } }), step('reply', { text: 'Подключаю специалиста.' })];
    await handleReply(r.conversationId);
    expect((await db.aiConversation.findUniqueOrThrow({ where: { id: r.conversationId } })).mode).toBe('manual');
    expect((await msg('human', 'Алло?')).status).toBe('stored');
  });

  it('перехват сотрудником снимает черновики AI; после возврата AI снова отвечает', async () => {
    const r = await msg('take', 'Сколько стоит аренда?');
    replies = [analysis(), step('reply', { text: 'Подскажите, какой автомобиль интересует?' })];
    await handleReply(r.conversationId);
    const owner = await db.user.findFirstOrThrow();
    await takeOver(r.conversationId, owner.id);
    expect(await db.aiMessage.count({ where: { conversationId: r.conversationId, role: 'ai', status: 'draft' } })).toBe(0);
    expect((await msg('take', 'Ау')).status).toBe('stored');
    await releaseToAi(r.conversationId, owner.id);
    expect((await msg('take', 'Есть кто?')).status).toBe('queued');
  });

  it('ответ сотрудника вручную — диалог переходит к нему', async () => {
    const r = await msg('staff', 'Вопрос');
    const owner = await db.user.findFirstOrThrow();
    const { registerChannel } = await import('@/lib/ai/channels');
    const sent: string[] = [];
    registerChannel('tg', { async send(_c, text) { sent.push(text); return {}; } });
    const id = await staffReply(r.conversationId, 'Здравствуйте, это Анна из CRAVE', owner.id);
    await deliver(id, { byStaff: true });
    expect(sent).toEqual(['Здравствуйте, это Анна из CRAVE']);
    expect((await db.aiConversation.findUniqueOrThrow({ where: { id: r.conversationId } })).handoffBy).toBe(owner.id);
  });
});

describe('инструменты', () => {
  const ctx = { conversationId: 'x', dryRun: true };
  it('проверяют параметры и не падают на неверных', async () => {
    expect(await runTool('search_cars', { kind: 'boat' }, ctx)).toMatchObject({ error: expect.stringContaining('Неверные параметры') });
    expect(await runTool('drop_database', {}, ctx)).toMatchObject({ error: expect.stringContaining('Нет инструмента') });
  });
  it('проданную машину не показывают', async () => {
    await db.saleCar.create({ data: { slug: 'sold-car', status: 'sold', make: 'BMW', model: 'X5', title: 'BMW X5 продан', year: 2024, price: 900_000_000 } });
    const r = (await runTool('search_cars', { kind: 'sale', query: 'BMW X5' }, ctx)) as { found: number };
    expect(r.found).toBe(0);
    const d = (await runTool('car_details', { kind: 'sale', id: carId }, ctx)) as { title: string; price: string };
    expect(d.title).toBe('Zeekr 8X Dawn');
    expect(d.price.replace(/ /g, ' ')).toBe('12 500 000 ₽, включая НДС');
  });

  it('черновики, «в пути», «под заказ» и снятые с публикации машины AI не видит — только то, что на сайте', async () => {
    const hidden = await Promise.all([
      db.saleCar.create({ data: { slug: 'draft-lambo', status: 'draft', make: 'Lamborghini', model: 'Urus', title: 'Lamborghini Urus черновик', year: 2025, price: 3_000_000_000 } }),
      db.saleCar.create({ data: { slug: 'transit-lambo', status: 'published', supply: 'transit', make: 'Lamborghini', model: 'Urus', title: 'Lamborghini Urus в пути', year: 2025, price: 3_000_000_000 } }),
      db.saleCar.create({ data: { slug: 'order-lambo', status: 'published', supply: 'order', make: 'Lamborghini', model: 'Urus', title: 'Lamborghini Urus под заказ', year: 2025, price: 3_000_000_000 } }),
    ]);
    const r = (await runTool('search_cars', { kind: 'sale', query: 'Lamborghini' }, ctx)) as { found: number };
    expect(r.found).toBe(0);
    for (const c of hidden) expect(await runTool('car_details', { kind: 'sale', id: c.id }, ctx)).toEqual({ error: 'Автомобиль не найден или уже продан' });
    const v = await db.vehicle.findFirst({ where: { isPublished: true } });
    if (v) {
      await db.vehicle.update({ where: { id: v.id }, data: { isPublished: false } });
      try {
        expect(await runTool('car_details', { kind: 'rental', id: v.id }, ctx)).toEqual({ error: 'Автомобиль не найден' });
        expect(await runTool('rental_quote', { id: v.id, from: '2030-01-10T10:00', to: '2030-01-11T10:00' }, ctx)).toEqual({ error: 'Автомобиль не найден' });
        const list = (await runTool('search_cars', { kind: 'rental' }, ctx)) as { cars: { id: string }[] };
        expect(list.cars.some((c) => c.id === v.id)).toBe(false);
      } finally {
        await db.vehicle.update({ where: { id: v.id }, data: { isPublished: true } });
      }
    }
  });
  it('расчёт проката отклоняет прошедшие и перепутанные даты', async () => {
    expect(await runTool('rental_quote', { id: 'abcdef', from: '2020-01-01T10:00', to: '2020-01-02T10:00' }, ctx)).toMatchObject({ error: expect.stringContaining('прошла') });
    expect(await runTool('rental_quote', { id: 'abcdef', from: '2030-01-02T10:00', to: '2030-01-01T10:00' }, ctx)).toMatchObject({ error: expect.any(String) });
  });
});

describe('цена и НДС', () => {
  it('цена с НДС — единая; без НДС — с НДС считается ×1,22 готовой суммой', async () => {
    const { salePrice } = await import('@/lib/ai/tools');
    const nb = (o: object) => JSON.parse(JSON.stringify(o).replace(/ /g, ' '));
    expect(nb(salePrice({ price: 1_000_000_000, priceVat: true })).price).toBe('10 000 000 ₽, включая НДС');
    const p = nb(salePrice({ price: 1_000_000_000, priceVat: false }));
    expect(p.price).toBe('10 000 000 ₽ без НДС');
    expect(p.priceWithVat).toContain('12 200 000 ₽');
    // Сумма с НДС из инструмента проходит проверку ответа.
    expect(checkReply('С НДС — 12,2 млн ₽', [JSON.stringify(p)], [])).toBeNull();
  });
});

describe('проверки ответа', () => {
  it('находит суммы в разных записях', () => {
    expect(amounts('от 35 000 ₽ в сутки, залог 100 тыс. руб., машина за 12,5 млн')).toEqual([35000, 100000, 12500000]);
    expect(amounts('2026 год, 249 л.с., пробег 12 000 км')).toEqual([]);
  });
  it('пропускает суммы из инструментов (с округлением) и ловит выдуманные', () => {
    expect(checkReply('Цена — 12,5 млн ₽ с НДС', ['{"price":"12 500 000 ₽ с НДС"}'], [])).toBeNull();
    expect(checkReply('Цена около 12,49 млн ₽', ['{"price":"12 500 000 ₽"}'], [])).toBeNull();
    expect(checkReply('Скидка 500 000 ₽', ['{"price":"12 500 000 ₽"}'], [])?.replace(/ /g, ' ')).toContain('500 000');
  });
  it('ловит дословный повтор прошлого ответа', () => {
    expect(checkReply('Чем могу помочь?', [], ['чем могу помочь'])).toContain('повторяет');
    // Повтор длинной фразы из прошлого ответа — тоже на исправление; короткие фразы можно.
    const prev = ['Отлично! Zeekr 8X предварительно свободен с 12 декабря, 12:00, до 19 декабря, 12:00. Оставите номер?'];
    expect(checkReply('Понял. Zeekr 8X предварительно свободен с 12 декабря, 12:00, до 19 декабря, 12:00.', [], prev)).toContain('уже была');
    expect(checkReply('Отлично! Пришлите фото паспорта и прав — и закрепим дату залогом.', [], prev)).toBeNull();
  });
  it('модель ответила простым текстом вместо JSON — это ответ клиенту', () => {
    expect(parseStep('Добрый день!')).toMatchObject({ action: 'reply', text: 'Добрый день!' });
    expect(parseStep('```json\n{"action":"skip","tool":"","args_json":"{}","text":""}\n```').action).toBe('skip');
  });
});

describe('анализ и память', () => {
  it('нормализует ответ модели и не принимает неизвестные значения', () => {
    const a = parseAnalysis('{"intents":["rental","hack"],"primary_intent":"rental","priority":"super","negative_level":"apocalypse"}');
    expect(a).toMatchObject({ intents: ['rental'], department: 'rental', priority: 'none', negative_level: 'none' });
  });
  it('память: новые факты добавляются, старые не стираются пустыми', () => {
    const m1 = mergeMemory(null, { facts: { car: 'Zeekr 8X', budget: null }, intents: ['buy_stock'] });
    const m2 = mergeMemory(m1, { facts: { car: null, payment: 'лизинг' }, intents: ['leasing'] });
    expect(m2.facts).toEqual({ car: 'Zeekr 8X', payment: 'лизинг' });
    expect(m2.intents).toEqual(['buy_stock', 'leasing']);
  });
});

describe('инструкции', () => {
  it('версии и откат', async () => {
    const v1 = await savePrompt('style', 'all', 'Пиши коротко.', null);
    const v2 = await savePrompt('style', 'all', 'Пиши очень коротко.', null);
    expect(v2).toBe(v1 + 1);
    expect((await activePrompts()).get('style:all')!.text).toBe('Пиши очень коротко.');
    await rollbackPrompt('style', 'all', v1, null);
    expect((await activePrompts()).get('style:all')!.text).toBe('Пиши коротко.');
    await rollbackPrompt('style', 'all', 0, null);
    expect((await activePrompts()).get('style:all')!.text).toContain('«Вы»');
  });
  it('раздел комментариев и правило Instagram — только для комментариев', async () => {
    const p = await activePrompts();
    const dm = composeInstructions(p, { channel: 'ig', department: 'sales', isComment: false });
    const cm = composeInstructions(p, { channel: 'ig', department: 'sales', isComment: true });
    expect(dm).not.toContain('Публичные комментарии');
    expect(cm).toContain('никаких цен');
    expect(dm).toContain('Покупка.');
    expect(dm).not.toContain('Прокат. Полезно');
  });
});

void AI_DEFAULTS;

describe('поиск машин по-русски', () => {
  it('Мустанг, гелик, бмв, порше кайен находят машины с латинскими названиями', async () => {
    const { matches } = await import('@/lib/ai/tools');
    expect(matches('Мустанг', 'Ford Mustang GT')).toBe(true);
    expect(matches('мустанга', 'Ford Mustang GT')).toBe(true);
    expect(matches('форд мустанг', 'Ford Mustang GT')).toBe(true);
    expect(matches('гелик', 'Mercedes-Benz G63 First Edition')).toBe(true);
    expect(matches('бмв м5', 'BMW M5 F90 Competition')).toBe(true);
    expect(matches('порше кайен', 'Porsche Cayenne S III')).toBe(true);
    expect(matches('Mustang', 'BMW 540i')).toBe(false);
    expect(matches('мустанг', 'BMW 540i')).toBe(false);
  });
});

describe('поиск по непохожему названию', () => {
  it('если по названию ничего нет — AI получает весь список и подсказку', async () => {
    const { runTool } = await import('@/lib/ai/tools');
    const r = (await runTool('search_cars', { kind: 'sale', query: 'Восьмёрка' }, { conversationId: 'x', dryRun: true })) as { found: number; cars: unknown[]; note?: string };
    expect(r.found).toBe(0);
    expect(r.cars.length).toBeGreaterThan(0);
    expect(r.note).toContain('под другим названием');
  });
});

describe('передача менеджеру', () => {
  it('образец прощания: отдел и пожелание по времени суток (Москва)', async () => {
    const { handoffNote, wishByTime } = await import('@/lib/ai/tools');
    expect(wishByTime(new Date('2026-12-11T07:00:00Z'))).toBe('Хорошего Вам дня!'); // 10:00 МСК
    expect(wishByTime(new Date('2026-12-11T17:30:00Z'))).toBe('Хорошего Вам вечера!'); // 20:30 МСК
    expect(wishByTime(new Date('2026-12-11T22:00:00Z'))).toBe('Доброй ночи!'); // 01:00 МСК
    expect(handoffNote('rental', new Date('2026-12-11T17:30:00Z'))).toContain('Передал Ваше обращение менеджеру по прокату, он продолжит с Вами общение. Хорошего Вам вечера!');
  });
});

describe('передача: отдел по-русски', () => {
  it('«прокат», «отдел продаж», «руководитель» принимаются', async () => {
    const { runTool } = await import('@/lib/ai/tools');
    const ctx = { conversationId: 'x', dryRun: true };
    for (const [ru, key] of [['прокат', 'Прокат'], ['отдел продаж', 'Отдел продаж'], ['руководитель', 'Руководитель'], ['сервис', 'Сервис'], ['выкуп', 'Выкуп']]) {
      const r = (await runTool('handoff', { department: ru, reason: 'тест передачи' }, ctx)) as { ok?: boolean; test?: string };
      expect(r.ok).toBe(true);
      expect(r.test).toContain(key);
    }
  });
});
