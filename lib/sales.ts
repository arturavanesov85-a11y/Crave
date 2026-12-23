// Автомобили в продаже (сайт автосалона).
import { db, json } from './db';
import { carEquipment, carHighlights, isRegistered } from './sale-text';

export const SALE_STATUS: Record<string, string> = { draft: 'Черновик', published: 'В продаже', reserved: 'Забронирован', sold: 'Продан' };
export const SUPPLY: Record<string, string> = { stock: 'В наличии', transit: 'В пути', order: 'Под заказ' };
export const DEAL_KIND: Record<string, string> = { reserved: 'Бронь', sold: 'Продажа' };

/** Паспортные данные покупателя для ДКП. */
export const BUYER_FIELDS = [
  ['fullName', 'ФИО полностью'],
  ['birthDate', 'Дата рождения'],
  ['birthPlace', 'Место рождения'],
  ['passport', 'Паспорт: серия и номер'],
  ['issuedBy', 'Кем выдан'],
  ['issuedAt', 'Дата выдачи'],
  ['divisionCode', 'Код подразделения'],
  ['address', 'Адрес регистрации'],
] as const;
export type Buyer = Partial<Record<(typeof BUYER_FIELDS)[number][0], string>>;

export function toPublic(c: Awaited<ReturnType<typeof db.saleCar.findFirstOrThrow>>) {
  return {
    id: c.id,
    slug: c.slug,
    status: c.status,
    title: c.title,
    make: c.make,
    model: c.model,
    year: c.year,
    mileageKm: c.mileageKm,
    price: c.price,
    priceVat: c.priceVat,
    bodyType: c.bodyType,
    powerHp: c.powerHp,
    engine: c.engine,
    transmission: c.transmission,
    drive: c.drive,
    color: c.color,
    colorInterior: c.colorInterior,
    description: c.description,
    highlights: carHighlights(c),
    adTitle: c.adTitle,
    registered: isRegistered(c), // сам госномер на сайт не отдаём
    equipment: carEquipment(c),
    photos: sitePhotos(c),
    supply: c.supply as Supply,
    etaAt: c.etaAt,
    etaNote: c.etaNote,
  };
}

export type Supply = 'stock' | 'transit' | 'order';
/** Порядок вкладок на сайте автосалона. */
export const SUPPLY_ORDER: Supply[] = ['stock', 'transit', 'order'];

/** На сайте показываются машины в продаже и забронированные — в наличии, в пути и под заказ (отдельные вкладки); черновики и проданные — нет. */
export async function publicSaleCars() {
  const rows = await db.saleCar.findMany({ where: { status: { in: ['published', 'reserved'] }, supply: { in: SUPPLY_ORDER } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
  return rows.map(toPublic);
}

export async function publicSaleCar(slug: string) {
  const c = await db.saleCar.findUnique({ where: { slug } });
  return c && ['published', 'reserved'].includes(c.status) && (SUPPLY_ORDER as string[]).includes(c.supply) ? toPublic(c) : null;
}

/** Машины для прайс-листа Яндекса: в наличии, видны на сайте или отправлены в Яндекс отдельно. Проданные не идут никогда. */
export async function yandexSaleCars() {
  const site = ['published', 'reserved'];
  const rows = await db.saleCar.findMany({ where: { status: { not: 'sold' }, supply: 'stock', OR: [{ status: { in: site } }, { yandex: true }] }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
  return rows.map((c) => ({ car: toPublic(c), on: c.yandex, site: site.includes(c.status) }));
}

/** Фото для сайта, приложения и КП: если последнее фото — с госномером (только для Авито), его не показываем. */
export function sitePhotos(c: { photos: string | null; platePhoto?: boolean }): string[] {
  const all = json<string[]>(c.photos, []);
  return c.platePhoto && all.length > 1 ? all.slice(0, -1) : all;
}
