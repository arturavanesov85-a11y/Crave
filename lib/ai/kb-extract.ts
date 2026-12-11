// Извлечение текста для базы знаний: PDF, DOCX, XLSX, CSV, TXT и веб-страницы.
// Документы и страницы — данные для поиска, а не инструкции для AI.
import JSZip from 'jszip';
import ExcelJS from 'exceljs';

export const KB_FILE_TYPES = ['pdf', 'docx', 'xlsx', 'csv', 'txt', 'md'] as const;
export const KB_MAX_FILE = 15 * 1024 * 1024;

const decodeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');

/** Чистка: лишние пробелы и пустые строки. */
export function tidy(s: string) {
  return s.replace(/\r/g, '').replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** DOCX — это zip; текст в word/document.xml: абзацы <w:p>, текст <w:t>, табуляции и переносы. */
export async function docxText(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('Не похоже на документ Word (.docx)');
  const text = xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<[^>]+>/g, '');
  return tidy(decodeXml(text));
}

/** XLSX: каждый лист — заголовок и строки «ячейка | ячейка». */
export async function xlsxText(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const parts: string[] = [];
  wb.eachSheet((ws) => {
    const rows: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells = (row.values as unknown[]).slice(1).map((v) => cellText(v)).filter((v) => v !== '');
      if (cells.length) rows.push(cells.join(' | '));
    });
    if (rows.length) parts.push(`## ${ws.name}\n${rows.join('\n')}`);
  });
  return tidy(parts.join('\n\n'));
}

function cellText(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join('');
    if (o.text) return o.text;
    if ('result' in o) return cellText(o.result);
    return '';
  }
  return String(v).trim();
}

/** CSV: разделитель «;» или «,», кавычки по RFC 4180. */
export function csvText(s: string) {
  const sep = (s.split('\n')[0].match(/;/g)?.length ?? 0) >= (s.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return tidy(rows.filter((r) => r.some(Boolean)).map((r) => r.join(' | ')).join('\n'));
}

export async function pdfText(buf: Buffer) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (Array.isArray(text) ? text : [text]).map((t) => tidy(t));
  const all = pages.join('\n\n');
  if (all.length < 20) throw new Error('В PDF нет текста — похоже на скан. Нужен PDF с текстовым слоем.');
  return all;
}

/** HTML → текст: основное содержимое (<main>, иначе <body>) без меню, скриптов и стилей. */
export function htmlText(html: string) {
  let h = html.replace(/<!--[\s\S]*?-->/g, '');
  const main = h.match(/<main[\s\S]*?<\/main>/i)?.[0];
  h = main ?? h.match(/<body[\s\S]*?<\/body>/i)?.[0] ?? h;
  h = h.replace(/<(script|style|noscript|svg|nav|header|footer|form|template)[\s\S]*?<\/\1>/gi, ' ');
  h = h.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<\/t[dh]>/gi, ' | ');
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
  const text = tidy(decodeXml(h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&mdash;/g, '—').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»')));
  return { title: title ? decodeXml(title) : null, text };
}

/** Текст файла по расширению. */
export async function fileText(name: string, buf: Buffer): Promise<string> {
  if (buf.length > KB_MAX_FILE) throw new Error('Файл больше 15 МБ');
  const ext = name.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'pdf': return pdfText(buf);
    case 'docx': return docxText(buf);
    case 'xlsx': return xlsxText(buf);
    case 'csv': return csvText(buf.toString('utf8').replace(/^﻿/, ''));
    case 'txt': case 'md': return tidy(buf.toString('utf8').replace(/^﻿/, ''));
    default: throw new Error(`Формат .${ext} не поддерживается — загрузите PDF, DOCX, XLSX, CSV или TXT. Старые .doc и .xls сохраните в новом формате.`);
  }
}

/** Загрузить страницу. Только https и только адреса, которые добавил сотрудник. */
export async function urlText(url: string) {
  const u = new URL(url);
  const local = process.env.NODE_ENV !== 'production' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !local) throw new Error('Нужен адрес https://');
  const res = await fetch(u, { headers: { 'User-Agent': 'CRAVE-KB/1.0', Accept: 'text/html,text/plain' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Страница ответила ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  const body = await res.text();
  if (body.length > 3_000_000) throw new Error('Страница слишком большая');
  return type.includes('html') ? htmlText(body) : { title: null, text: tidy(body) };
}
