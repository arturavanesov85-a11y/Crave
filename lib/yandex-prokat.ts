// Кабинет проката Яндекса (rcadmin.yandex.net): файл pricing_*.xlsx с ценами.
// Файл скачивают из кабинета, CRM проставляет в него цены из тарифов, файл загружают обратно.
// Ценовые категории и диапазоны сроков заводятся только в кабинете: строки и столбцы не добавляем.
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { PublicVehicle } from './catalog';
import { pickTier } from './pricing';

export type PriceChange = { sheet: string; column: string; old: number | null; next: number };
/** Ценовая категория из файла; месячная («… monthly») объединена с основной. */
export type Category = { name: string; vehicleId: string; changes: PriceChange[] };

const UNIT: [RegExp, number][] = [[/дн|day|сут/i, 1], [/недел|week/i, 7], [/месяц|month/i, 30]];

/** «1–365 дней» → от 1 суток; «5+ недель» → от 35 суток, без верхней границы. */
export function parseRange(header: string) {
  const m = header.trim().match(/^(\d+)\s*(?:[–—-]\s*\d+|(\+))?/);
  const unit = UNIT.find(([re]) => re.test(header))?.[1];
  return m && unit ? { unit, days: Number(m[1]) * unit, open: !!m[2] } : null;
}

const base = (name: string) => name.replace(/\s+monthly$/i, '').trim();
const words = (s: string) => s.toLowerCase().split(/[^a-zа-яё0-9]+/).filter((w) => w.length > 1 && !/^(19|20)\d\d$/.test(w));

/** Машина, в названии которой есть большинство слов категории («Mercedes AMG GT 63s…» ↔ «Mercedes-AMG GT63 S…»). */
export function guessVehicle(name: string, vehicles: Pick<PublicVehicle, 'id' | 'title' | 'make'>[]) {
  const w = words(base(name));
  const best = vehicles
    .map((v) => { const t = `${v.make} ${v.title}`.toLowerCase().replace(/[^a-zа-яё0-9]/g, ''); return { id: v.id, score: w.filter((x) => t.includes(x)).length / (w.length || 1) }; })
    .sort((a, b) => b.score - a.score)[0];
  return best && best.score >= 0.6 ? best.id : '';
}

/**
 * Меняет в исходном файле только числа: кабинет разбирает собственную выгрузку, поэтому остальное остаётся байт в байт.
 * Если файл пересохраняли и нужной ячейки в нём нет, возвращает null.
 */
async function patchCells(file: Buffer, cells: { sheet: string; address: string; value: number }[]) {
  const zip = await JSZip.loadAsync(file);
  const read = async (p: string) => (await zip.file(p)?.async('string')) ?? '';
  const attr = (tag: string, k: string) => tag.match(new RegExp(`[ ]${k}="([^"]*)"`))?.[1];
  const sheets = (await read('xl/workbook.xml')).match(/<sheet\s[^>]*>/g) ?? [];
  const rels = (await read('xl/_rels/workbook.xml.rels')).match(/<Relationship\s[^>]*>/g) ?? [];
  for (const name of new Set(cells.map((c) => c.sheet))) {
    const id = attr(sheets.find((t) => attr(t, 'name') === name) ?? '', 'r:id');
    const target = attr(rels.find((t) => attr(t, 'Id') === id) ?? '', 'Target');
    if (!id || !target) return null;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    let xml = await read(path);
    for (const c of cells.filter((x) => x.sheet === name)) {
      const re = new RegExp(`<c r="${c.address}"([^>]*?)(?:/>|>.*?</c>)`, 's');
      if (!re.test(xml)) return null;
      xml = xml.replace(re, (_, a: string) => `<c r="${c.address}"${a.replace(/\s+t="[^"]*"/, '')}><v>${c.value}</v></c>`);
    }
    zip.file(path, xml);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/**
 * Проставляет цены в основной блок «Default rates» каждого листа. Цена столбца — ставка для его наименьшего срока × 1, 7 или 30 суток.
 * Столбцы «366+ дней», «5+ недель» меняются, только если цена в них уже стоит: пустая ячейка там означает, что такой срок не сдаётся.
 */
export async function fillPricing(file: Buffer, vehicles: PublicVehicle[], map: Record<string, string>) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file as unknown as ExcelJS.Buffer);
  const cats = new Map<string, Category>();
  const cells: { sheet: string; address: string; value: number }[] = [];
  for (const ws of wb.worksheets) {
    let section = '';
    let cols: { n: number; header: string; range: NonNullable<ReturnType<typeof parseRange>> }[] | null = null;
    ws.eachRow((row) => {
      const a = row.getCell(1).text.trim();
      if (!a) { cols = null; return; }
      if (a === 'Price category') {
        cols = [];
        for (let n = 2; n <= ws.columnCount; n++) {
          const header = row.getCell(n).text.trim();
          const range = parseRange(header);
          if (range) cols.push({ n, header, range });
        }
        return;
      }
      if (!cols) { section = a; return; }
      if (section !== 'Default rates') return; // сезонные цены, заданные в кабинете, не трогаем
      const name = base(a);
      const cat = cats.get(name) ?? { name, vehicleId: map[name] ?? guessVehicle(name, vehicles), changes: [] };
      cats.set(name, cat);
      const v = vehicles.find((x) => x.id === cat.vehicleId);
      if (!v) { cat.vehicleId = ''; return; }
      if (v.hourly || !v.tariff.tiers.length) return;
      for (const c of cols) {
        const cell = row.getCell(c.n);
        const old = cell.text.trim() && Number.isFinite(Number(cell.value)) ? Number(cell.value) : null;
        if (c.range.open && old === null) continue;
        const next = Math.round((pickTier(c.range.days, v.tariff.tiers).dailyRate * c.range.unit) / 100);
        cell.value = next;
        if (old !== next) cells.push({ sheet: ws.name, address: cell.address, value: next });
        cat.changes.push({ sheet: ws.name, column: c.header, old, next });
      }
    });
  }
  if (!cats.size) throw new Error('В файле нет ценовых категорий. Нужен файл pricing_….xlsx, скачанный из кабинета Яндекса');
  return { categories: [...cats.values()], file: (await patchCells(file, cells)) ?? Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer) };
}
