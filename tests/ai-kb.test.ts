// AI-менеджер, этап 3: база знаний — форматы файлов, фрагменты, поиск по словам и по смыслу, устаревание.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { db } from '@/lib/db';
import { csvText, docxText, fileText, htmlText, pdfText, xlsxText } from '@/lib/ai/kb-extract';
import { addDoc, chunkText, cosine, embedMissing, searchKb } from '@/lib/ai/kb';
import { runTool } from '@/lib/ai/tools';

beforeAll(async () => {
  process.env.AI_QUEUE_INLINE = '0';
  delete process.env.OPENAI_API_KEY;
  await db.kbDoc.deleteMany();
});
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.OPENAI_API_KEY;
});

describe('чтение файлов', () => {
  it('DOCX: абзацы и таблицы', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Trade-in</w:t></w:r></w:p><w:p><w:r><w:t>Оценка за 1 день &amp; без комиссии</w:t></w:r></w:p></w:body></w:document>');
    const text = await docxText(await zip.generateAsync({ type: 'nodebuffer' }));
    expect(text).toBe('Trade-in\nОценка за 1 день & без комиссии');
  });
  it('XLSX: листы и строки', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Сервис');
    ws.addRow(['Услуга', 'Цена']);
    ws.addRow(['ТО-1', 25000]);
    const text = await xlsxText(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(text).toBe('## Сервис\nУслуга | Цена\nТО-1 | 25000');
  });
  it('CSV: «;» и кавычки', () => {
    expect(csvText('Вопрос;Ответ\n"Доставка; по Москве";"Да, ""бесплатно"""\n')).toBe('Вопрос | Ответ\nДоставка; по Москве | Да, "бесплатно"');
  });
  it('PDF с текстом', async () => {
    const doc = new PDFDocument();
    const parts: Buffer[] = [];
    doc.on('data', (b: Buffer) => parts.push(b));
    const done = new Promise<void>((r) => doc.on('end', () => r()));
    doc.text('Deposit returned within 14 days after the rental ends.');
    doc.end();
    await done;
    expect(await pdfText(Buffer.concat(parts))).toContain('Deposit returned within 14 days');
  });
  it('страница сайта: только основное содержимое', () => {
    const r = htmlText('<html><head><title>Условия аренды</title><script>x()</script></head><body><header>Меню</header><main><h1>Условия</h1><p>Возраст от 21 года.</p><ul><li>Залог</li></ul></main><footer>©</footer></body></html>');
    expect(r.title).toBe('Условия аренды');
    expect(r.text).toBe('Условия\nВозраст от 21 года.\n• Залог');
  });
  it('неподдерживаемый формат — понятная ошибка', async () => {
    await expect(fileText('old.doc', Buffer.from('x'))).rejects.toThrow('не поддерживается');
  });
});

describe('фрагменты', () => {
  it('режет по абзацам, длинные — по предложениям, ничего не теряет', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Абзац ${i}. ${'Текст правила проката. '.repeat(5)}`).join('\n\n');
    const parts = chunkText(text, 400, 80);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((p) => p.length <= 480)).toBe(true);
    for (let i = 0; i < 30; i++) expect(parts.some((p) => p.includes(`Абзац ${i}.`))).toBe(true);
  });
  it('косинусная близость', () => {
    expect(cosine([1, 0], [1, 0])).toBe(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
  });
});

describe('поиск', () => {
  beforeAll(async () => {
    await addDoc({ title: 'Условия аренды', kind: 'manual', text: 'Выезд за пределы Московской области согласовывается заранее. Доставка автомобиля по Москве — бесплатно в пределах МКАД.' }, null);
    await addDoc({ title: 'Лизинг', kind: 'manual', text: 'Покупка в лизинг через партнёров: аванс от 10%, срок до 5 лет, для юрлиц и ИП.', priority: 2 }, null);
    await addDoc({ title: 'Старая акция', kind: 'manual', text: 'Скидка на сервисное обслуживание для постоянных клиентов.', reviewAt: new Date('2020-01-01') }, null);
  });

  it('без ключа модели — поиск по словам с учётом окончаний', async () => {
    const r = await searchKb('Можно ли поехать в другую область?');
    expect(r.mode).toBe('keywords');
    expect(r.hits[0]?.title).toBe('Условия аренды');
    expect((await searchKb('лизинга для ИП')).hits[0]?.title).toBe('Лизинг');
    expect((await searchKb('погода на марсе')).hits).toEqual([]);
  });

  it('устаревшие сведения помечаются, AI получает предупреждение', async () => {
    const r = (await runTool('kb_search', { query: 'скидка на сервисное обслуживание' }, { conversationId: 'x', dryRun: true })) as { results: { source: string; warning?: string }[] };
    expect(r.results[0].source).toBe('Старая акция');
    expect(r.results[0].warning).toContain('устаревшими');
  });

  it('с ключом модели — эмбеддинги и смысловой поиск', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    // Подменённая модель: «вектор» = есть ли в тексте слова про поездки и про оплату.
    const vec = (t: string) => [/выезд|поех|област|город/i.test(t) ? 1 : 0, /лизинг|аванс|кредит|рассрочк/i.test(t) ? 1 : 0, 0.1];
    globalThis.fetch = vi.fn(async (_u: any, init: any) => {
      const { input } = JSON.parse(init.body);
      return new Response(JSON.stringify({ data: input.map((t: string) => ({ embedding: vec(t) })), usage: { prompt_tokens: 10 } }), { status: 200 });
    }) as any;
    expect(await embedMissing()).toBeGreaterThan(0);
    const r = await searchKb('Можно взять в рассрочку?');
    expect(r.mode).toBe('semantic');
    expect(r.hits[0].title).toBe('Лизинг');
  });
});

describe('сведения CRAVE по умолчанию', () => {
  it('добавляются один раз, удалённые не возвращаются', async () => {
    const { ensureDefaultKb, DEFAULT_KB } = await import('@/lib/ai/kb-defaults');
    expect(await ensureDefaultKb()).toBe(DEFAULT_KB.length);
    expect(await ensureDefaultKb()).toBe(0);
    await db.kbDoc.deleteMany({ where: { source: 'crave:service' } });
    expect(await ensureDefaultKb()).toBe(0);
    delete process.env.OPENAI_API_KEY;
    const r = await searchKb('какие документы нужны для trade-in');
    expect(r.hits[0].title).toBe('Выкуп и trade-in: документы и оценка');
    expect((await searchKb('лизинг аванс')).hits[0].text).toContain('Европлан');
  });
});
