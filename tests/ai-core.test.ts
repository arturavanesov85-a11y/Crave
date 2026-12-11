// AI-менеджер, этап 1: телефоны, режимы, настройки, очередь задач, подключение моделей.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { displayPhone, extractPhones, maskPhones, normalizeAnyPhone } from '@/lib/ai/phone';
import { AI_DEFAULTS, aiSetting, resolveMode, setAiSetting } from '@/lib/ai/settings';
import { MAX_ATTEMPTS, PermanentError, backoffMs, debounce, enqueue, onJob, runQueue } from '@/lib/ai/queue';
import { complete, costKop, responseText } from '@/lib/ai/llm';

beforeAll(() => {
  process.env.AI_QUEUE_INLINE = '0'; // очередь запускаем вручную
});

describe('телефоны', () => {
  it('нормализует российские номера в любом написании', () => {
    for (const raw of ['+7 (916) 123-45-67', '8 916 123 45 67', '89161234567', '9161234567', '7-916-123-45-67']) expect(normalizeAnyPhone(raw)).toBe('79161234567');
  });
  it('принимает международные номера с + или 00', () => {
    expect(normalizeAnyPhone('+971 50 123 4567')).toBe('971501234567');
    expect(normalizeAnyPhone('00 49 151 23456789')).toBe('4915123456789');
    expect(normalizeAnyPhone('+7 701 123 45 67')).toBe('77011234567');
  });
  it('не принимает короткие и странные числа', () => {
    expect(normalizeAnyPhone('12345')).toBeNull();
    expect(normalizeAnyPhone('1234567890')).toBeNull();
  });
  it('находит номер в тексте и не путает его с ценой, датой и VIN', () => {
    expect(extractPhones('Мой номер 8 (916) 123-45-67, звоните после 18')).toEqual(['79161234567']);
    expect(extractPhones('Бюджет 12 500 000, приеду 12.12.2026')).toEqual([]);
    expect(extractPhones('VIN XTA21099012345678')).toEqual([]);
    expect(extractPhones('+971501234567 или +7 916 123 45 67')).toEqual(['971501234567', '79161234567']);
  });
  it('скрывает номер перед отправкой в модель', () => {
    expect(maskPhones('пишите на +7 916 123-45-67 после обеда')).toBe('пишите на [телефон] после обеда');
    expect(maskPhones('цена 12 500 000')).toBe('цена 12 500 000');
  });
  it('показывает номер в привычном виде', () => {
    expect(displayPhone('79161234567')).toBe('+7 (916) 123-45-67');
    expect(displayPhone('971501234567')).toBe('+971501234567');
  });
});

describe('режимы работы', () => {
  const s = { stop: { on: false }, modes: { 'tg.direct': 'auto' as const, ig: 'analyze' as const } };
  it('берёт режим канала и типа, затем канала, затем по умолчанию — подтверждение сотрудником', () => {
    expect(resolveMode(s, 'tg', 'direct')).toBe('auto');
    expect(resolveMode(s, 'ig', 'comment')).toBe('analyze');
    expect(resolveMode(s, 'tg', 'discussion')).toBe('approve');
  });
  it('перехват сотрудником выключает AI в диалоге', () => {
    expect(resolveMode(s, 'tg', 'direct', { handoffBy: 'u1' })).toBe('manual');
  });
  it('режим диалога важнее режима канала', () => {
    expect(resolveMode(s, 'tg', 'direct', { mode: 'approve' })).toBe('approve');
  });
  it('аварийная остановка оставляет только анализ, ручной режим не меняет', () => {
    const stopped = { ...s, stop: { on: true } };
    expect(resolveMode(stopped, 'tg', 'direct')).toBe('analyze');
    expect(resolveMode(stopped, 'tg', 'direct', { mode: 'manual' })).toBe('manual');
  });
});

describe('настройки', () => {
  it('пустая база — значения по умолчанию', async () => {
    expect(await aiSetting('limits')).toEqual(AI_DEFAULTS.limits);
  });
  it('сохраняет с проверкой и пишет в журнал', async () => {
    const before = await db.auditLog.count({ where: { action: 'ai.settings.timing' } });
    await setAiSetting('timing', { debounceSec: 3, typing: false }, null);
    expect(await aiSetting('timing')).toEqual({ debounceSec: 3, typing: false });
    expect(await db.auditLog.count({ where: { action: 'ai.settings.timing' } })).toBe(before + 1);
  });
  it('не сохраняет неверное значение', async () => {
    await expect(setAiSetting('timing', { debounceSec: 999, typing: true }, null)).rejects.toThrow();
  });
  it('повреждённое значение в базе — работаем по умолчанию', async () => {
    await db.aiSetting.upsert({ where: { key: 'limits' }, create: { key: 'limits', value: '{"dayKop":"много"}' }, update: { value: '{"dayKop":"много"}' } });
    expect(await aiSetting('limits')).toEqual(AI_DEFAULTS.limits);
    await db.aiSetting.delete({ where: { key: 'limits' } });
  });
});

describe('очередь задач', () => {
  beforeEach(async () => {
    await db.aiJob.deleteMany();
  });
  afterEach(async () => {
    await db.aiJob.deleteMany();
    await db.aiAlert.deleteMany();
  });

  it('одно событие ставится один раз (повторный вебхук)', async () => {
    expect(await enqueue('t.noop', {}, { dedupe: 'tg:upd:1' })).not.toBeNull();
    expect(await enqueue('t.noop', {}, { dedupe: 'tg:upd:1' })).toBeNull();
    expect(await db.aiJob.count()).toBe(1);
  });

  it('задачи одного диалога выполняются по порядку, разные диалоги не мешают друг другу', async () => {
    const seen: string[] = [];
    onJob('t.order', async (p: { n: string }) => {
      seen.push(p.n);
    });
    await enqueue('t.order', { n: 'a1' }, { key: 'A' });
    await enqueue('t.order', { n: 'b1' }, { key: 'B' });
    await enqueue('t.order', { n: 'a2' }, { key: 'A' });
    await runQueue();
    expect(seen.filter((x) => x.startsWith('a'))).toEqual(['a1', 'a2']);
    expect(seen).toHaveLength(3);
  });

  it('сбой — повтор позже с нарастающей паузой; ключ диалога ждёт', async () => {
    let calls = 0;
    onJob('t.flaky', async () => {
      calls++;
      throw new Error('CRM недоступна');
    });
    const job = await enqueue('t.flaky', {}, { key: 'C' });
    await enqueue('t.order', { n: 'c2' }, { key: 'C' });
    await runQueue();
    expect(calls).toBe(1);
    const j = await db.aiJob.findUniqueOrThrow({ where: { id: job!.id } });
    expect(j.status).toBe('pending');
    expect(j.error).toBe('CRM недоступна');
    expect(j.runAt.getTime()).toBeGreaterThan(Date.now() + 10_000);
    // Следующая задача того же диалога не обогнала упавшую.
    expect(await db.aiJob.count({ where: { key: 'C', status: 'done' } })).toBe(0);
    expect(backoffMs(1)).toBe(15_000);
    expect(backoffMs(3)).toBe(240_000);
  });

  it('после исчерпания попыток — ошибка и сигнал в CRM', async () => {
    onJob('t.dead', async () => {
      throw new Error('нет связи');
    });
    const job = await enqueue('t.dead', {});
    await db.aiJob.update({ where: { id: job!.id }, data: { attempts: MAX_ATTEMPTS - 1 } });
    await runQueue();
    expect((await db.aiJob.findUniqueOrThrow({ where: { id: job!.id } })).status).toBe('failed');
    expect(await db.aiAlert.count({ where: { kind: 'error' } })).toBe(1);
  });

  it('неповторяемая ошибка — сразу в ошибки', async () => {
    onJob('t.perm', async () => {
      throw new PermanentError('платформа запретила отправку');
    });
    const job = await enqueue('t.perm', {});
    await runQueue();
    expect((await db.aiJob.findUniqueOrThrow({ where: { id: job!.id } })).status).toBe('failed');
  });

  it('склейка: новое сообщение сдвигает ответ, задача одна', async () => {
    await debounce('t.reply', 'D', { last: 1 }, 5000);
    await debounce('t.reply', 'D', { last: 2 }, 5000);
    const jobs = await db.aiJob.findMany({ where: { key: 'D' } });
    expect(jobs).toHaveLength(1);
    expect(JSON.parse(jobs[0].payload)).toEqual({ last: 2 });
  });

  it('задача, зависшая «в работе» после падения процесса, возвращается в очередь', async () => {
    const seen: number[] = [];
    onJob('t.stale', async () => {
      seen.push(1);
    });
    const job = await enqueue('t.stale', {});
    await db.aiJob.update({ where: { id: job!.id }, data: { status: 'running', lockedAt: new Date(Date.now() - 10 * 60_000) } });
    await runQueue();
    expect(seen).toHaveLength(1);
  });
});

describe('модели', () => {
  const realFetch = globalThis.fetch;
  afterEach(async () => {
    globalThis.fetch = realFetch;
    delete process.env.OPENAI_API_KEY;
    delete process.env.YANDEX_API_KEY;
    delete process.env.YANDEX_FOLDER_ID;
    await db.aiUsage.deleteMany();
    await db.aiSetting.deleteMany();
  });

  const okBody = (text: string) => ({ output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 1000, output_tokens: 200 } });

  it('собирает текст ответа Responses API', () => {
    expect(responseText(okBody('Добрый день!'))).toBe('Добрый день!');
    expect(responseText({ output_text: 'кратко' })).toBe('кратко');
  });

  it('считает стоимость по ценам модели', () => {
    expect(costKop({ m: { inKop: 19_000, outKop: 95_000 } }, 'm', 1_000_000, 100_000)).toBe(28_500);
    expect(costKop({}, 'unknown', 1000, 1000)).toBe(0);
  });

  it('при сбое OpenAI отвечает резервная модель Яндекса и расход записывается', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.YANDEX_API_KEY = 'ya-test';
    process.env.YANDEX_FOLDER_ID = 'b1gtest';
    const calls: { url: string; body: any; headers: any }[] = [];
    globalThis.fetch = vi.fn(async (url: any, init: any) => {
      calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
      if (String(url).startsWith('https://api.openai.com')) return new Response(JSON.stringify({ error: { message: 'unsupported_country_region_territory' } }), { status: 403 });
      return new Response(JSON.stringify(okBody('Здравствуйте!')), { status: 200 });
    }) as any;
    const r = await complete({ purpose: 'reply', instructions: 'Ты менеджер', input: [{ role: 'user', content: 'Привет' }] });
    expect(r.provider).toBe('yandex');
    expect(r.text).toBe('Здравствуйте!');
    // 403 не повторяется — сразу резерв.
    expect(calls.filter((c) => c.url.includes('openai'))).toHaveLength(1);
    const ya = calls.find((c) => c.url.includes('yandex'))!;
    expect(ya.body.model).toBe('gpt://b1gtest/yandexgpt/latest');
    expect(ya.headers.Authorization).toBe('Api-Key ya-test');
    expect(ya.body.store).toBe(false);
    const usage = await db.aiUsage.findFirstOrThrow();
    expect(usage).toMatchObject({ provider: 'yandex', calls: 1, tokensIn: 1000, tokensOut: 200 });
  });

  it('временную ошибку (429) повторяет, потом отвечает', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    let n = 0;
    globalThis.fetch = vi.fn(async () => (++n === 1 ? new Response('{}', { status: 429 }) : new Response(JSON.stringify(okBody('ок')), { status: 200 }))) as any;
    await setAiSetting('models', { ...AI_DEFAULTS.models, fallback: null }, null);
    const r = await complete({ purpose: 'analyze', instructions: 'x', input: [{ role: 'user', content: 'y' }] });
    expect(r.text).toBe('ок');
    expect(r.model).toBe(AI_DEFAULTS.models.openai.analyze);
    expect(n).toBe(2);
  });

  it('дневной лимит расходов останавливает запросы', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    globalThis.fetch = vi.fn() as any;
    await setAiSetting('limits', { ...AI_DEFAULTS.limits, dayKop: 100 }, null);
    const { mskDay } = await import('@/lib/ai/llm');
    await db.aiUsage.create({ data: { day: mskDay(), provider: 'openai', model: 'x', purpose: 'reply', channel: '', costKop: 150 } });
    await expect(complete({ purpose: 'reply', instructions: 'x', input: [] })).rejects.toThrow('дневной лимит');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('без ключей — понятная ошибка, а не падение', async () => {
    await expect(complete({ purpose: 'reply', instructions: 'x', input: [] })).rejects.toThrow('не задан ключ');
  });
});
