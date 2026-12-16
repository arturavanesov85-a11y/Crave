// AI-помощник сотрудника в боте: инструменты с правами, КП и напоминания — только после кнопки «Да», один раз.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import type { SessionUser } from '@/lib/permissions';

process.env.AI_QUEUE_INLINE = '0';
const docs: { chatId: string; name: string; caption?: string }[] = [];
vi.mock('@/lib/kp-pdf', () => ({ buildKp: vi.fn(async () => Buffer.from('%PDF')), kpFileName: () => 'kp.pdf' }));
vi.mock('@/lib/telegram', async (orig) => ({
  ...(await orig<typeof import('@/lib/telegram')>()),
  sendDocument: vi.fn(async (chatId: string, _f: Buffer, name: string, caption?: string) => { docs.push({ chatId, name, caption }); return 'ok'; }),
  sendMessage: vi.fn(async () => ({ ok: true, result: {} })),
}));
// Модель: первый шаг — инструмент из очереди сценария, затем ответ.
const script: string[] = [];
vi.mock('@/lib/ai/llm', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/llm')>()),
  complete: vi.fn(async () => ({ text: script.shift() ?? JSON.stringify({ action: 'reply', tool: '', args_json: '{}', text: 'Готово' }), provider: 'openai', model: 'm', tokensIn: 1, tokensOut: 1, costKop: 0, ms: 1 })),
}));

const { askAssistant, confirmPending, STAFF_TOOLS } = await import('@/lib/ai/staff-assistant');
const tag = `test-sa-${Date.now()}`;
const user = (perms: string[], id = `${tag}-u`): SessionUser => ({ id, email: `${id}@x`, fullName: 'Анна', role: 'staff', perms: perms as SessionUser['perms'], directions: null });
const step = (tool: string, args: unknown) => JSON.stringify({ action: 'tool', tool, args_json: JSON.stringify(args), text: '' });

describe('AI-помощник сотрудника', () => {
  afterAll(async () => {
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
