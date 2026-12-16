// AI-сводка по заявке: переписка → модель (через llm.complete) → сводка в заявке; телефоны скрыты; поля сотрудника не перезаписываются.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';

process.env.AI_QUEUE_INLINE = '0';
const calls: { instructions: string; input: { content: string }[] }[] = [];
vi.mock('@/lib/ai/llm', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/llm')>()),
  complete: vi.fn(async (req: { instructions: string; input: { content: string }[] }) => {
    calls.push(req);
    return {
      text: JSON.stringify({
        summary: 'Хочет BMW M5, готов приехать в субботу.', need: 'Купить BMW M5',
        facts: { car: 'BMW M5 2023', budget: 'до 15 млн ₽', timing: 'в этом месяце', payment: null, trade_in: null, other: 'звонить +7 916 123-45-67' },
        priority: 'hot', next_action: 'Позвонить и пригласить на осмотр в субботу', draft: 'Здравствуйте! Будем рады показать BMW M5 в субботу. Удобно созвониться?',
      }),
      provider: 'openai', model: 'test-model', tokensIn: 10, tokensOut: 10, costKop: 0, ms: 1,
    };
  }),
}));

const { runLeadBrief, parseBrief, leadBriefOf } = await import('@/lib/ai/lead-brief');
const tag = `test-brief-${Date.now()}`;

describe('AI-сводка по заявке', () => {
  afterAll(async () => { await db.lead.deleteMany({ where: { name: tag } }); await db.saleCar.deleteMany({ where: { slug: tag } }); });

  it('сводка из переписки Авто.ру: сохранена в заявке, пустой автомобиль заполнен, следующее действие сотрудника не тронуто', async () => {
    const car = await db.saleCar.create({ data: { slug: tag, status: 'published', supply: 'stock', make: 'BMW', model: 'M5', title: 'BMW M5', year: 2023, price: 1_450_000_000 } });
    const lead = await db.lead.create({ data: { direction: 'sales', site: 'autoru', channel: 'autoru', kind: 'autoru_message', name: tag, phone: '', saleCarId: car.id, nextAction: 'Перезвонить' } });
    await db.leadNote.createMany({ data: [
      { leadId: lead.id, kind: 'autoru_in', text: 'Здравствуйте, M5 ещё продаётся? Мой номер 8 916 123-45-67' },
      { leadId: lead.id, kind: 'autoru_out', text: 'Здравствуйте! Да, в наличии.' },
      { leadId: lead.id, kind: 'autoru_in', text: 'Можно посмотреть в субботу?' },
    ] });
    const b = await runLeadBrief(lead.id);
    expect(b?.priority).toBe('hot');
    expect(b?.messages).toBe(3);

    const input = calls.at(-1)!.input[0].content;
    expect(input).toContain('Клиент (');
    expect(input).toContain('CRAVE (');
    expect(input).toMatch(/14\s500\s000/); // цена — из CRM
    expect(input).not.toMatch(/916/); // номер скрыт от модели
    expect(input).toContain('[телефон]');

    const saved = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    const brief = leadBriefOf(saved.payload)!;
    expect(brief.summary).toContain('BMW M5');
    expect(brief.facts.other).not.toMatch(/916/); // телефон из ответа модели тоже скрыт
    expect(saved.carInfo).toBe('BMW M5 2023');
    expect(saved.nextAction).toBe('Перезвонить');
  });

  it('без переписки — модель не вызывается', async () => {
    const lead = await db.lead.create({ data: { direction: 'sales', site: 'crm', channel: 'crm', kind: 'purchase', name: tag, phone: '' } });
    const n = calls.length;
    expect(await runLeadBrief(lead.id)).toBeNull();
    expect(calls.length).toBe(n);
  });

  it('мусор от модели — безопасные значения', () => {
    const b = parseBrief('```json\n{"priority":"urgent","facts":{"car":"  "},"summary":5}\n```', 2);
    expect(b.priority).toBe('none');
    expect(b.facts).toEqual({});
    expect(b.summary).toBe('');
    expect(b.draft).toBeNull();
  });
});
