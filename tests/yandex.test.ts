import { describe, expect, it } from 'vitest';
import { effectiveBlockedUntil, isOverdue } from '@/lib/booking';
import { addMinutes } from '@/lib/dates';
import { avitoPlatform, findAd } from '@/lib/avito-status';
import { rentalText, saleOffer, yandexPlatform, yandexYml } from '@/lib/yandex';

const car = {
  id: 'c1', slug: 'cayenne', status: 'published', title: 'Porsche Cayenne S Cayenne S', make: 'Porsche', model: 'Cayenne', year: 2023, mileageKm: 12000,
  price: 2899000000, priceVat: true, bodyType: 'suv', powerHp: 440, engine: 'бензин, 2.9 л', transmission: 'автомат', drive: 'полный', color: 'чёрный', colorInterior: null,
  description: null, adTitle: null, registered: false, highlights: ['Доводчики'], equipment: ['Матрица & пневма', 'Звоните +7 495 141 02 20', 'crave-auto.ru'], photos: ['/cars/x/00.webp'], supply: 'stock' as const, etaAt: null, etaNote: null,
};

describe('прайс-лист для Яндекс Бизнеса', () => {
  it('цена в рублях, без повтора в названии, без телефонов и ссылок в тексте', () => {
    const o = saleOffer(car, 'https://a.ru', (p) => p)!;
    expect(o.price).toBe(28990000);
    expect(o.name).toBe('Porsche Cayenne S, 2023');
    expect(o.description).toContain('Матрица & пневма');
    expect(o.description).not.toMatch(/495|crave-auto|CRAVE/);
    expect(yandexYml([o])).toContain('Матрица &amp; пневма');
  });
  it('без цены не выгружается, забронированная скрывается', () => {
    expect(saleOffer({ ...car, price: null }, '', (p) => p)).toBeNull();
    expect(yandexYml([saleOffer({ ...car, status: 'reserved' }, '', (p) => p)!])).toContain('available="unknown"');
  });
});

describe('описание проката', () => {
  it('сначала условия, затем описание и комплектация из CRM', () => {
    expect(rentalText(['Цена', 'Залог'], 'Купе V8', ['Люк', 'Звоните +7 495 141 02 20']).split('\n')).toEqual(['Цена', 'Залог', '', 'Купе V8', '', 'Комплектация:', 'Люк']);
  });
  it('не длиннее 3000 знаков, обрезка по строкам, без повисшего заголовка', () => {
    const t = rentalText(['Цена'], null, ['САЛОН', 'x'.repeat(2970), 'МУЛЬТИМЕДИА', 'y'.repeat(50)]);
    expect(t.length).toBeLessThanOrEqual(3000);
    expect(t.endsWith('x')).toBe(true);
  });
});

describe('просрочка возврата', () => {
  const now = new Date(), endsAt = addMinutes(now, -60), blockedUntil = addMinutes(now, 120);
  const occ = (status: string) => ({ kind: 'rental', endsAt, blockedUntil, order: { status } });
  it('только у выданного заказа; после возврата остаётся обычная подготовка', () => {
    expect(isOverdue(occ('issued'), now)).toBe(true);
    for (const s of ['returned', 'closed']) {
      expect(isOverdue(occ(s), now)).toBe(false);
      expect(effectiveBlockedUntil(occ(s), 180, now)).toEqual(blockedUntil);
    }
  });
});

describe('где размещена машина', () => {
  const ad = (status: string, reason: string | null = null) => ({ id: '1', status, reason });
  const label = (p: Partial<Parameters<typeof avitoPlatform>[0]>) => avitoPlatform({ sent: true, problems: [], ad: ad('active'), ...p })?.label ?? null;
  it('Авито: показывает настоящий статус объявления', () => {
    expect(label({})).toBe('Авито');
    expect(label({ ad: undefined })).toBe('Авито');
    expect(label({ ad: null })).toBe('Авито: ждёт загрузки');
    expect(avitoPlatform({ sent: true, problems: [], ad: ad('blocked', 'Нужны документы') })).toMatchObject({ label: 'Авито: заблокировано', title: 'Нужны документы', bad: true });
    expect(label({ problems: ['нет цены'] })).toBe('Авито: не уходит');
    expect(label({ sent: false })).toBe('Авито: ещё активно');
    expect(label({ sent: false, ad: null })).toBeNull();
  });
  it('проданная: пометка, пока объявление активно, потом пропадает', () => {
    expect(label({ sold: true })).toBe('Авито: ещё активно');
    expect(label({ sold: true, ad: ad('removed') })).toBeNull();
  });
  it('объявление ищется по номеру, а без него — по отчёту автозагрузки', () => {
    const ads = { byId: new Map([['1', ad('active')]]), byAd: new Map([['crave-x', '1']]) };
    expect(findAd(ads, 'crave-x')?.id).toBe('1');
    expect(findAd(ads, 'crave-y')).toBeNull();
    expect(findAd(null, 'crave-x')).toBeUndefined();
  });
  it('Яндекс: снятая с сайта машина остаётся, ссылка ведёт на главную', () => {
    const o = saleOffer({ ...car, status: 'draft' }, 'https://a.ru', (p) => p, false)!;
    expect(o.available).toBe(true);
    expect(o.url).toMatch(/^https:\/\/a\.ru\/\?/);
    expect(yandexPlatform(true, 'нет цены')?.label).toBe('Яндекс: не уходит');
  });
});
