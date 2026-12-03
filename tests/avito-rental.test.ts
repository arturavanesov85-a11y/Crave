import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PublicVehicle } from '@/lib/catalog';
import { sitePhotos } from '@/lib/sales';
import { DEFAULT_SIGN, DEFAULT_TAGS, rentDescription, rentHtml, rentTags, ruName } from '@/lib/avito-rent-text';
import { avitoPhotos, DEFAULT_TERMS, rentAdXml, rentProblems, rentTitle, type RentCar } from '@/lib/avito-rental';

const v = {
  id: 'v1', slug: 'mustang', title: 'Ford Mustang', bodyType: 'coupe', make: 'Ford', year: 2019, powerHp: 310, drive: 'задний', fuel: 'бензин', hourly: false, shortRate: 2500000, minAge: 25, minExperience: 5,
  description: 'Купе & мощь', equipment: ['Камера'], photos: Array.from({ length: 12 }, (_, i) => `/m/${i}.webp`),
  tariff: { deposit: 5000000, includedKmPerDay: 250, overmileagePerKm: 5000, driverPerHour: 0, tiers: [{ minDays: 1, dailyRate: 2500000 }] },
} as unknown as PublicVehicle;
const c: RentCar = { on: true, make: 'Ford', model: 'Mustang', generation: 'VI рестайлинг (2017—2023)', modification: '2.3 AT (310 л.с.)', body: 'Купе', cls: 'Премиум', extra: ['Парктроник'], avitoId: '', text: '' };
const t = { ...DEFAULT_TERMS, insurance: 'ОСАГО', depositPay: ['Наличные', 'Перевод'] };

describe('Авито: прокат', () => {
  it('название: марка и модель, не длиннее 50 знаков', () => {
    expect(rentTitle('BMW', 'M5')).toBe('Аренда BMW M5');
    expect(rentTitle('Zeekr', '009', true)).toBe('Аренда Zeekr 009 с водителем');
    expect(rentTitle('Mercedes-Benz', 'Очень длинное название модели автомобиля', true)).toMatch(/^Аренда Mercedes-Benz .{1,20} с водителем$/);
  });

  it('фото с госномером: на сайте нет, на Авито есть даже при 12 фото', () => {
    const own = { photos: JSON.stringify(v.photos), platePhoto: true };
    expect(sitePhotos(own)).toEqual(v.photos.slice(0, 11));
    expect(avitoPhotos(own)).toEqual([...v.photos.slice(0, 9), '/m/11.webp']);
    expect(avitoPhotos({ ...own, platePhoto: false })).toEqual(v.photos.slice(0, 10));
  });

  it('порядок: описание, условия, комплектация, подпись и фразы', () => {
    const d = rentDescription({ ...v, tariff: { ...v.tariff, tiers: [{ minDays: 1, dailyRate: 7500000 }, { minDays: 3, dailyRate: 7100000 }] } } as PublicVehicle, c, t).join('\n');
    const at = ['Купе & мощь', 'Стоимость аренды без водителя:', '1–2 суток: 75', 'от 3 суток: 71', 'Лимит пробега: 250 км/сут. Перепробег: 50', 'Залог: от 50', 'Возраст: от 25 лет', 'Комплектация:', 'Камера', DEFAULT_SIGN, 'Аренда Ford Mustang, прокат'].map((s) => d.indexOf(s));
    expect(at).not.toContain(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('фразы: своя модель, без обещаний, которых нет', () => {
    const s = rentTags(v, c, DEFAULT_TAGS);
    expect(s).toContain('аренда Форд Мустанг Москва');
    expect(s).not.toMatch(/Zeekr|без залога|Stage|тюнинг|электро|гибрид|с водителем|\{/);
    expect(rentTags({ ...v, fuel: 'гибрид', bodyType: 'suv', title: 'Zeekr 8X Stage 1' }, { make: 'Zeekr', model: '8X', text: '' }, DEFAULT_TAGS)).toMatch(/аренда Зикр 8X Stage 1.*прокат гибридного внедорожника/);
    expect(rentTags(v, c, '')).toBe('');
    expect(rentTags(v, { make: '', model: '', text: '' }, 'аренда {модель}')).toBe('Аренда Ford Mustang.');
    expect(rentTags({ ...v, equipment: ['прошивка до 900 л.с.'] }, c, 'аренда {модель} с тюнингом, аренда {рус} Stage 1')).toBe('Аренда Ford Mustang с тюнингом.');
    expect(ruName('BMW M5')).toBe('БМВ M5');
  });

  it('длинная комплектация обрезается, условия и подпись остаются', () => {
    const d = rentDescription({ ...v, equipment: Array.from({ length: 200 }, (_, i) => `Пункт комплектации номер ${i}`) }, c, t);
    expect(rentHtml(d).length).toBeLessThanOrEqual(7300);
    expect(d).toContain(DEFAULT_SIGN);
    expect(d).toContain('Возраст: от 25 лет');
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
    const xml = await rentAdXml(v, c, t, v.photos.slice(0, 10), (p) => `https://x${p}`);
    for (const s of ['<BodyType>Купе</BodyType>', '<Price>25000</Price>', '<PledgeAmount>50000</PledgeAmount>', '<DepositPaymentMethod><Option>Наличные</Option></DepositPaymentMethod>', '<IncludedMileage>250</IncludedMileage>', '<Age>25</Age>', '<DrivingExperience>5</DrivingExperience>', '<OverLimitMileageCost>50</OverLimitMileageCost>', 'Купе &amp; мощь']) expect(xml).toContain(s);
    expect(xml.match(/<Image /g)).toHaveLength(10);
    expect(xml).toContain('<p><strong>Требования к арендатору:</strong></p><p>Возраст: от 25 лет</p><p>Стаж вождения: от 5 лет</p>');
    expect(xml).toContain('Способ внесения залога: наличные, перевод<');
    expect(await rentAdXml(v, { ...c, body: 'Кабриолет' }, t, v.photos.slice(0, 10), (p) => p)).toContain('<BodyType>Кабриолет</BodyType>');
    const own = await rentAdXml(v, { ...c, text: 'Первая строка\n\nВторая & третья' }, t, v.photos.slice(0, 10), (p) => p);
    expect(own).toContain('<![CDATA[<p>Первая строка</p><br><p>Вторая &amp; третья</p><br><p><strong>Стоимость аренды без водителя:');
    const driver = { ...v, hourly: true, shortRate: 0, tariff: { ...v.tariff, driverPerHour: 400000, tiers: [] } } as PublicVehicle;
    expect(await rentProblems(driver, c, t)).toEqual([]);
    const dx = await rentAdXml(driver, c, t, v.photos.slice(0, 10), (p) => p);
    for (const s of ['<Title>Аренда Ford Mustang с водителем</Title>', '<Price>4000</Price>', '<LimitMileage>Нет</LimitMileage>', '/час, минимальный заказ — 4 часа']) expect(dx).toContain(s);
    expect((await rentProblems({ ...v, year: 2010 }, c, t)).join()).toContain('год 2010');
  });
});
