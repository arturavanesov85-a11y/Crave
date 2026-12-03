import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { PublicVehicle } from '@/lib/catalog';
import { fillPricing, guessVehicle, parseRange } from '@/lib/yandex-prokat';

const tiers = (a: number[]) => [1, 3, 7, 14, 30].map((minDays, i) => ({ minDays, dailyRate: a[i] * 100 }));
const car = (id: string, make: string, title: string, rates: number[], hourly = false) => ({ id, make, title, hourly, tariff: { tiers: tiers(rates) } }) as unknown as PublicVehicle;
const cars = [
  car('m5', 'BMW', 'BMW M5 F90 Competition Stage 1', [40000, 38000, 36000, 32000, 28000]),
  car('amg', 'Mercedes-Benz', 'Mercedes-AMG GT63 S 4-door', [45000, 42000, 38000, 34000, 30000]),
  car('trx', 'Dodge', 'Dodge RAM TRX', [50000, 47500, 45000, 40500, 35000]),
  car('540', 'BMW', 'BMW 540i', [1, 1, 1, 1, 1]),
];

async function template() {
  const wb = new ExcelJS.Workbook();
  const add = (name: string, h: string[], rows: (string | number)[][]) => wb.addWorksheet(name).addRows([['Default rates', '', ''], ['', '', ''], ['Price category', ...h], ...rows, ['', '', ''], ['Summer', '', ''], ['Price category', ...h], rows[0]]);
  add('Daily Rates', ['1–2 дней', '3–365 дней', '366+ дней'], [['BMW M5 F90 Competition 2020', 45000, '', ''], ['Toyota Land Cruiser 300 2021', 30000, '', '']]);
  add('Weekly Rates', ['1–4 недели', '5+ недель'], [['BMW M5 F90 Competition 2020', 1, 5]]);
  add('Monthly Rates', ['1–12 месяцев', '13+ месяцев'], [['BMW M5 F90 Competition 2020 monthly', 1, '']]);
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

describe('цены для кабинета проката Яндекса', () => {
  it('сроки из заголовков', () => {
    expect(parseRange('1–365 дней')).toEqual({ unit: 1, days: 1, open: false });
    expect(parseRange('5+ недель')).toEqual({ unit: 7, days: 35, open: true });
    expect(parseRange('Комментарий')).toBeNull();
  });

  it('узнаёт машины по названиям из кабинета', () => {
    expect(guessVehicle('Mercedes AMG GT 63s 4-Door Coupe 2019 monthly', cars)).toBe('amg');
    expect(guessVehicle('Dodge RAM TRX Supercharged 2021', cars)).toBe('trx');
    expect(guessVehicle('BMW M5 F90 Competition 2020', cars)).toBe('m5');
    expect(guessVehicle('Toyota Land Cruiser 300 2021', cars)).toBe('');
  });

  it('проставляет цены, не трогает чужие строки, сезонные блоки и закрытые сроки', async () => {
    const r = await fillPricing(await template(), cars, {});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.file as unknown as ExcelJS.Buffer);
    const row = (s: string, n: number) => [2, 3, 4].map((c) => wb.getWorksheet(s)!.getRow(n).getCell(c).value || null);
    expect(row('Daily Rates', 4)).toEqual([40000, 38000, null]);
    expect(row('Daily Rates', 5)).toEqual([30000, null, null]);
    expect(row('Daily Rates', 9)).toEqual([45000, null, null]);
    expect(row('Weekly Rates', 4)).toEqual([252000, 28000 * 7, null]);
    expect(row('Monthly Rates', 4)).toEqual([840000, null, null]);
    expect(r.categories.map((c) => [c.name, c.vehicleId])).toEqual([['BMW M5 F90 Competition 2020', 'm5'], ['Toyota Land Cruiser 300 2021', '']]);
    await expect(fillPricing(await template(), cars, { 'BMW M5 F90 Competition 2020': '' })).resolves.toMatchObject({ categories: [{ changes: [] }, { changes: [] }] });
  });

  it('в файле кабинета меняются только числа', async () => {
    const src = await template();
    const [a, b] = await Promise.all([JSZip.loadAsync(src), JSZip.loadAsync((await fillPricing(src, cars, {})).file)]);
    const strip = (x: string) => x.replace(/<v>[0-9]+<.v>/g, '<v/>').replace(/ t="s"/g, '');
    expect(Object.keys(b.files).sort()).toEqual(Object.keys(a.files).sort());
    for (const f of Object.values(a.files).filter((x) => !x.dir)) {
      const [x, y] = await Promise.all([f.async('string'), b.file(f.name)!.async('string')]);
      if (f.name.includes('worksheets/')) expect(strip(y)).toBe(strip(x)); else expect(y).toBe(x);
    }
  });
});
