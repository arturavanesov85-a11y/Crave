import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PublicVehicle } from '@/lib/catalog';
import { DEFAULT_TERMS, rentAdXml, rentProblems, rentTitle, type RentCar } from '@/lib/avito-rental';

const v = {
  id: 'v1', slug: 'mustang', title: 'Ford Mustang', make: 'Ford', year: 2019, powerHp: 310, drive: 'задний', fuel: 'бензин', hourly: false, shortRate: 2500000,
  description: 'Купе & мощь', equipment: ['Камера'], photos: Array.from({ length: 12 }, (_, i) => `/m/${i}.webp`),
  tariff: { deposit: 5000000, includedKmPerDay: 250, overmileagePerKm: 5000, driverPerHour: 0, tiers: [{ minDays: 1, dailyRate: 2500000 }] },
} as unknown as PublicVehicle;
const c: RentCar = { on: true, make: 'Ford', model: 'Mustang', generation: 'VI рестайлинг (2017—2023)', modification: '2.3 AT (310 л.с.)', body: 'Купе', cls: 'Премиум', extra: ['Парктроник'], avitoId: '' };
const t = { ...DEFAULT_TERMS, insurance: 'ОСАГО', depositPay: ['Наличные', 'Перевод'] };

describe('Авито: прокат', () => {
  it('название не длиннее 50 знаков, год отбрасывается первым', () => {
    expect(rentTitle('Ford Mustang', 2019)).toBe('Аренда Ford Mustang, 2019');
    const long = rentTitle('Mercedes-AMG GT63 S 4-door Coupe Edition', 2020);
    expect(long.length).toBeLessThanOrEqual(50);
    expect(long).not.toContain('2020');
  });

  it('без условий и модификации машина в файл не идёт', async () => {
    const p = (await rentProblems(v, { ...c, modification: '' }, { ...DEFAULT_TERMS, insurance: '', depositPay: ['Перевод'] })).join('; ');
    expect(p).toContain('модификация');
    expect(p).toContain('страховка');
    expect(p).toContain('залог');
  });

  // Каталог Авито хранится на сервере, не в репозитории.
  it.skipIf(!existsSync('storage/avito-catalog.json'))('объявление: кузов из каталога, залог, лимит пробега, 10 фото', async () => {
    expect(await rentProblems(v, c, t)).toEqual([]);
    const xml = await rentAdXml(v, c, t, (p) => `https://x${p}`);
    for (const s of ['<BodyType>Купе</BodyType>', '<Price>25000</Price>', '<PledgeAmount>50000</PledgeAmount>', '<DepositPaymentMethod><Option>Наличные</Option></DepositPaymentMethod>', '<IncludedMileage>250</IncludedMileage>', '<OverLimitMileageCost>50</OverLimitMileageCost>', 'Купе &amp; мощь']) expect(xml).toContain(s);
    expect(xml.match(/<Image /g)).toHaveLength(10);
    expect(xml).not.toContain('стаж от');
    expect(xml).toContain('Способ внесения залога: наличные, перевод.');
    expect(await rentAdXml(v, { ...c, body: 'Кабриолет' }, t, (p) => p)).toContain('<BodyType>Кабриолет</BodyType>');
    expect((await rentProblems({ ...v, year: 2010 }, c, t)).join()).toContain('год 2010');
  });
});
