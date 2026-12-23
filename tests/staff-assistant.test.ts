// AI-помощник сотрудника в боте: инструменты с правами, КП и напоминания — только после кнопки «Да», один раз.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import type { SessionUser } from '@/lib/permissions';

process.env.AI_QUEUE_INLINE = '0';
const sentFiles: { chatId: string; name: string; caption?: string }[] = [];
const albums: { chatId: string; count: number; caption: string }[] = [];
const docs: { chatId: string; name: string; caption?: string }[] = [];
vi.mock('@/lib/kp-pdf', () => ({ buildKp: vi.fn(async () => Buffer.from('%PDF')), kpFileName: () => 'kp.pdf' }));
vi.mock('@/lib/telegram', async (orig) => ({
  ...(await orig<typeof import('@/lib/telegram')>()),
  sendDocument: vi.fn(async (chatId: string, _f: Buffer, name: string, caption?: string) => { docs.push({ chatId, name, caption }); return 'ok'; }),
  sendFile: vi.fn(async (_b: string, chatId: string, _f: Buffer, name: string, _m: string, caption?: string) => { sentFiles.push({ chatId, name, caption }); return { ok: true, result: {} }; }),
  sendPhotos: vi.fn(async (_b: string, chatId: string, p: Buffer[], caption: string) => { albums.push({ chatId, count: p.length, caption }); return p.length; }),
  sendMessage: vi.fn(async () => ({ ok: true, result: {} })),
}));
// Модель: первый шаг — инструмент из очереди сценария, затем ответ.
const script: string[] = [];
vi.mock('@/lib/ai/llm', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/llm')>()),
  complete: vi.fn(async () => ({ text: script.shift() ?? JSON.stringify({ action: 'reply', tool: '', args_json: '{}', text: 'Готово' }), provider: 'openai', model: 'm', tokensIn: 1, tokensOut: 1, costKop: 0, ms: 1 })),
}));

vi.mock('@/lib/car-media', async (orig) => ({
  ...(await orig<typeof import('@/lib/car-media')>()),
  readCarPhoto: vi.fn(async () => Buffer.from('jpg')),
  readCarFile: vi.fn(async () => Buffer.from('%PDF')),
}));

const { askAssistant, confirmPending, deliver, STAFF_TOOLS } = await import('@/lib/ai/staff-assistant');
const tag = `test-sa-${Date.now()}`;
const user = (perms: string[], id = `${tag}-u`): SessionUser => ({ id, email: `${id}@x`, fullName: 'Анна', role: 'staff', perms: perms as SessionUser['perms'], directions: null });
const step = (tool: string, args: unknown) => JSON.stringify({ action: 'tool', tool, args_json: JSON.stringify(args), text: '' });

describe('AI-помощник сотрудника', () => {
  afterAll(async () => {
    await db.carFile.deleteMany({ where: { uploadedBy: tag } });
    await db.saleCar.deleteMany({ where: { slug: { startsWith: tag } } });
    await db.lead.deleteMany({ where: { name: tag } });
    await db.aiJob.deleteMany({ where: { kind: { in: ['staff.pending', 'staff.remind'] } } });
  });

  it('КП: цена и НДС из CRM, отправка только после «Да», повторное нажатие не шлёт второй раз, чужой сотрудник не может', async () => {
    const car = await db.saleCar.create({ data: { slug: `${tag}-z`, status: 'published', make: 'Zeekr', model: '8X', title: 'Zeekr 8X', year: 2026, price: 1_310_000_000, priceVat: false } });
    const anna = user(['tg.app']);
    script.push(step('prepare_kp', { carId: car.id }));
    const r = await askAssistant(anna, `${tag}-chat`, 'сделай кп на zeekr');
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].label).toMatch(/Zeekr 8X, 2026 · 13\s100\s000\s₽$/);
    expect(docs).toHaveLength(0); // без подтверждения ничего не ушло

    expect(await confirmPending(user(['tg.app'], `${tag}-other`), r.pending[0].id, true)).toMatch(/другого сотрудника/);
    expect(await confirmPending(anna, r.pending[0].id, true)).toBe('КП отправлено');
    expect(await confirmPending(anna, r.pending[0].id, true)).toBe('Уже выполнено или отменено');
    expect(docs).toHaveLength(1);
    expect(docs[0].chatId).toBe(`${tag}-chat`);
  });

  it('КП без права «Салон» — отказ инструмента; черновики видны только с правом', async () => {
    const car = await db.saleCar.create({ data: { slug: `${tag}-d`, status: 'draft', make: 'Audi', model: 'Q8', title: 'Audi Q8', year: 2025 } });
    const noApp = user(['leads.sales']);
    const res = await STAFF_TOOLS.prepare_kp.run({ carId: car.id }, { user: noApp, chatId: 'c', pending: [] });
    expect(res).toMatchObject({ error: expect.stringMatching(/Салон/) });
    const list = (await STAFF_TOOLS.find_sale_cars.run({ query: 'Audi Q8' }, { user: user(['tg.app']), chatId: 'c', pending: [] })) as { found: number };
    expect(list.found).toBe(0);
    const withDrafts = (await STAFF_TOOLS.find_sale_cars.run({ query: 'Audi Q8' }, { user: user(['tg.app', 'tg.drafts']), chatId: 'c', pending: [] })) as { found: number };
    expect(withDrafts.found).toBe(1);
  });

  it('фото и документы: приходят тому, кто попросил; без фото с госномером; документы — по праву CRM и только этой машины', async () => {
    const mk = (n: string) => db.saleCar.create({ data: { slug: `${tag}-${n}`, status: 'published', make: 'Porsche', model: '911', title: `Porsche ${n}`, year: 2021, platePhoto: true, photos: JSON.stringify(['/media/1.webp', '/media/2.webp', '/media/plate.webp']) } });
    const car = await mk('p1'), other = await mk('p2');
    const file = (carId: string, kind: string, title: string) => db.carFile.create({ data: { carType: 'salecar', carId, kind, title, path: 'cars/x.pdf', mime: 'application/pdf', size: 1, uploadedBy: tag } });
    const auto = await file(car.id, 'report', 'Автотека 911'), dkp = await file(car.id, 'contract', 'Договор Иванов.pdf'), foreign = await file(other.id, 'pts', 'ПТС');
    const manager = user(['tg.app', 'sales.catalog']), chat = `${tag}-files`;

    script.push(step('send_car_photos', { carType: 'sale', carId: car.id, count: 40 }), step('car_documents', { carType: 'sale', carId: car.id }), step('send_car_documents', { carType: 'sale', carId: car.id, fileIds: [auto.id, foreign.id] }));
    const r = await askAssistant(manager, chat, 'скинь все фото и автотеку на 911');
    expect(r.steps[0].result).toMatchObject({ willSend: 2 });
    expect(JSON.stringify(r.steps[1].result)).toContain('"kind":"Автотека"');
    expect(JSON.stringify(r.steps[1].result)).not.toContain('Иванов'); // имена из подписей модели не отдаём
    expect(JSON.stringify(r.steps[1].result)).toContain(dkp.id);
    await deliver(manager, chat, r.outgoing);
    expect(albums).toEqual([{ chatId: chat, count: 2, caption: 'Porsche p1, 2021' }]);
    expect(sentFiles).toEqual([{ chatId: chat, name: 'Автотека 911.pdf', caption: 'Porsche p1, 2021 · Автотека' }]);

    const ctx = (perms: string[], chatId = 'c') => ({ user: user(perms), chatId, pending: [] });
    expect(await STAFF_TOOLS.car_documents.run({ carType: 'sale', carId: car.id }, ctx(['tg.app']))).toMatchObject({ error: expect.stringMatching(/Нет права/) });
    expect(await STAFF_TOOLS.send_car_documents.run({ carType: 'sale', carId: car.id, fileIds: [auto.id] }, ctx(['leads.sales']))).toMatchObject({ error: expect.stringMatching(/Нет права/) });
    expect(await STAFF_TOOLS.send_car_documents.run({ carType: 'sale', carId: car.id, fileIds: [auto.id] }, ctx(['sales.catalog'], '-100'))).toMatchObject({ error: expect.stringMatching(/личный чат/) });
    expect(await STAFF_TOOLS.send_car_photos.run({ carType: 'sale', carId: car.id }, ctx(['leads.rental']))).toMatchObject({ error: expect.any(String) });
    await db.saleCar.update({ where: { id: car.id }, data: { status: 'draft' } });
    expect(await STAFF_TOOLS.send_car_photos.run({ carType: 'sale', carId: car.id }, ctx(['tg.app']))).toMatchObject({ error: expect.any(String) });
  });

  it('напоминание по заявке: следующее действие в заявке и отложенное сообщение; «Отмена» ничего не меняет', async () => {
    const lead = await db.lead.create({ data: { direction: 'sales', site: 'crm', channel: 'crm', kind: 'purchase', name: tag, phone: '' } });
    const anna = user(['leads.sales']);
    const ctx = { user: anna, chatId: `${tag}-chat`, pending: [] as { id: string; label: string }[] };
    expect(await STAFF_TOOLS.prepare_reminder.run({ text: 'Позвонить', at: '2020-01-01T10:00', leadId: lead.id }, ctx)).toMatchObject({ error: expect.any(String) });
    await STAFF_TOOLS.prepare_reminder.run({ text: 'Позвонить', at: '2099-01-10T11:00', leadId: lead.id }, ctx);
    await STAFF_TOOLS.prepare_reminder.run({ text: 'Не надо', at: '2099-01-10T12:00' }, ctx);
    expect(await confirmPending(anna, ctx.pending[1].id, false)).toBe('Отменено');
    expect(await confirmPending(anna, ctx.pending[0].id, true)).toMatch(/^Напомню/);
    const saved = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(saved.nextAction).toBe('Позвонить');
    const jobs = await db.aiJob.findMany({ where: { kind: 'staff.remind' } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].runAt.toISOString()).toBe('2099-01-10T08:00:00.000Z'); // 11:00 по Москве
  });

  it('заявки — только по направлениям сотрудника', async () => {
    await db.lead.create({ data: { direction: 'rental', site: 'crm', channel: 'crm', kind: 'booking_request', name: tag, phone: '' } });
    const r = (await STAFF_TOOLS.find_leads.run({ query: tag }, { user: user(['leads.sales']), chatId: 'c', pending: [] })) as { leads: { direction: string }[] };
    expect(r.leads.every((l) => l.direction === 'продажи')).toBe(true);
    expect(await STAFF_TOOLS.find_leads.run({}, { user: user(['tg.app']), chatId: 'c', pending: [] })).toMatchObject({ error: expect.any(String) });
  });
});
