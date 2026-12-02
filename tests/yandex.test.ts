import { describe, expect, it } from 'vitest';
import { effectiveBlockedUntil, isOverdue } from '@/lib/booking';
import { addMinutes } from '@/lib/dates';
import { saleOffer, yandexYml } from '@/lib/yandex';

const car = {
  id: 'c1', slug: 'cayenne', status: 'published', title: 'Porsche Cayenne S Cayenne S', make: 'Porsche', model: 'Cayenne', year: 2023, mileageKm: 12000,
  price: 2899000000, priceVat: true, bodyType: 'suv', powerHp: 440, engine: 'бензин, 2.9 л', transmission: 'автомат', drive: 'полный', color: 'чёрный', colorInterior: null,
  description: null, equipment: ['CRAVE', 'ИНФОРМАЦИЯ ОБ АВТОМОБИЛЕ', 'Матрица & пневма', 'Звоните +7 495 141 02 20', 'crave-auto.ru'], photos: ['/cars/x/00.webp'],
};

describe('прайс-лист для Яндекс Бизнеса', () => {
  it('цена в рублях, без повтора в названии, без телефонов и ссылок в тексте', () => {
    const o = saleOffer(car, 'https://a.ru', (p) => p)!;
    expect(o.price).toBe(28990000);
    expect(o.name).toBe('Porsche Cayenne S, 2023');
    expect(o.description).toContain('Матрица & пневма');
    expect(o.description).not.toMatch(/495|crave-auto|CRAVE/);
    expect(yandexYml([o], 'https://a.ru')).toContain('Матрица &amp; пневма');
  });
  it('без цены не выгружается, забронированная скрывается', () => {
    expect(saleOffer({ ...car, price: null }, '', (p) => p)).toBeNull();
    expect(yandexYml([saleOffer({ ...car, status: 'reserved' }, '', (p) => p)!], '')).toContain('available="unknown"');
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
