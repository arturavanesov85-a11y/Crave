// Яндекс Бизнес: прайс-лист карточки компании (Карты и Поиск) в формате YML.
// Аренда и продажа — две категории одного файла. Берутся только данные, которые уже открыты на сайтах.
// Правила Яндекса: точная цена (без «от»), в текстах нет телефонов и ссылок, одно фото.
import type { PublicVehicle } from './catalog';
import { rub } from './money';
import { DRIVER_MIN_HOURS, tierLabel } from './pricing';
import type { publicSaleCars } from './sales';
import { BODY_LABEL } from './site';

type SaleCar = Awaited<ReturnType<typeof publicSaleCars>>[number];
export type YandexOffer = { id: string; category: 1 | 2; available: boolean; name: string; vendor: string; price: number; url: string; picture: string | null; short: string; description: string };

const CATEGORIES = { 1: 'Аренда автомобилей', 2: 'Продажа автомобилей' } as const;
const UTM = 'utm_source=yandex_maps&utm_medium=card';

const esc = (s: string | number) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`);
/** «Porsche Cayenne S Cayenne S» → «Porsche Cayenne S». */
const noRepeat = (s: string) => s.replace(/(\s)(\S.{3,}?)\s+\2$/i, '$1$2');
/** Строки с телефонами, ссылками и никами Яндекс не пропускает. */
const allowed = (l: string) => !/(https?:|www\.|t\.me|@\w|\b[\w-]+\.(ru|com|рф)\b|(\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3})/i.test(l);

export function rentalOffer(v: PublicVehicle, base: string, photoUrl: (p: string) => string): YandexOffer | null {
  const price = v.hourly ? v.tariff.driverPerHour : v.shortRate;
  if (!price) return null;
  const tiers = [...v.tariff.tiers].sort((a, b) => a.minDays - b.minDays);
  const terms = v.hourly
    ? `Цена за 1 час с водителем, минимальный заказ — ${DRIVER_MIN_HOURS} часа.`
    : `Цена за сутки при аренде на ${tiers[1] ? tierLabel(tiers[0].minDays, tiers) : 'любой срок'}.${tiers.length > 1 ? ' Чем дольше срок, тем ниже цена.' : ''}`;
  const lines = [
    terms,
    ...(v.hourly ? [] : tiers.slice(1).map((t) => `${tierLabel(t.minDays, tiers)} — ${rub(t.dailyRate)} в сутки`)),
    v.hourly ? '' : `Включено ${v.tariff.includedKmPerDay} км в сутки.`,
    v.tariff.deposit ? `Залог от ${rub(v.tariff.deposit)}, возвращается после аренды.` : '',
    `${v.year} год, ${v.powerHp} л.с., привод ${v.drive}, ${v.fuel}.`,
    v.description ?? '',
    'Возраст от 20 лет, стаж от 1,5 лет.',
  ];
  return {
    id: `rent-${v.id}`, category: 1, available: true, vendor: v.make, price: price / 100,
    name: cut(`Аренда ${noRepeat(v.title)}, ${v.year}, ${v.hourly ? 'с водителем, 1 час' : '1 сутки'}`, 250),
    url: `${base}/avtopark/${v.slug}?${UTM}&utm_campaign=rental`,
    picture: v.photos[0] ? photoUrl(v.photos[0]) : null,
    short: cut(`${terms} ${v.powerHp} л.с., ${v.year} год.`, 250),
    description: cut(lines.filter((l) => l && allowed(l)).join('\n'), 3000),
  };
}

export function saleOffer(c: SaleCar, base: string, photoUrl: (p: string) => string): YandexOffer | null {
  if (!c.price) return null; // «цена по запросу» Яндекс не публикует
  const specs = [
    `${c.year} год`, c.mileageKm ? `пробег ${c.mileageKm.toLocaleString('ru-RU')} км` : 'без пробега', BODY_LABEL[c.bodyType]?.toLowerCase(),
    c.engine, c.powerHp ? `${c.powerHp} л.с.` : null, c.transmission, c.drive ? `привод ${c.drive}` : null, c.color ? `цвет ${c.color}` : null,
  ].filter(Boolean).join(', ');
  // Вступление о компании одинаково у всех машин — в прайс-лист идёт только то, что после него.
  const start = c.equipment.findIndex((l) => /^информация об автомобиле/i.test(l.trim()));
  const text = [...(c.description ?? '').split('\n'), ...c.equipment.slice(start + 1)].map((l) => l.trim()).filter((l) => l && allowed(l));
  return {
    id: `sale-${c.id}`, category: 2, available: c.status === 'published', vendor: c.make, price: Math.round(c.price / 100),
    name: cut(`${noRepeat(c.title)}, ${c.year}`, 250),
    url: `${base}/${c.slug}?${UTM}&utm_campaign=sale`,
    picture: c.photos[0] ? photoUrl(c.photos[0]) : null,
    short: cut(`В наличии. ${specs}.${c.priceVat ? ' Цена с НДС.' : ''}`, 250),
    description: cut([`${specs}.`, c.priceVat ? 'Цена указана с НДС.' : '', ...text].filter(Boolean).join('\n'), 3000),
  };
}

/** Забронированные машины помечаются available="unknown": Яндекс скрывает их, пока бронь не снята. */
export function yandexYml(offers: YandexOffer[], site: string, now = new Date()) {
  const cats = ([1, 2] as const).filter((c) => offers.some((o) => o.category === c));
  const date = new Date(now.getTime() + 3 * 3600000).toISOString().slice(0, 19) + '+03:00';
  const body = offers.map((o) => [
    `<offer id="${esc(o.id)}" available="${o.available ? 'true' : 'unknown'}">`,
    `<name>${esc(o.name)}</name>`, `<vendor>${esc(o.vendor)}</vendor>`, `<url>${esc(o.url)}</url>`,
    `<price>${o.price}</price>`, '<currencyId>RUB</currencyId>', `<categoryId>${o.category}</categoryId>`,
    o.picture ? `<picture>${esc(o.picture)}</picture>` : '',
    `<shortDescription>${esc(o.short)}</shortDescription>`, `<description>${esc(o.description)}</description>`, '</offer>',
  ].join(''));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<yml_catalog date="${date}"><shop><name>CRAVE</name><company>CRAVE</company><url>${esc(site)}</url>`
    + `<currencies><currency id="RUB" rate="1"/></currencies><categories>${cats.map((c) => `<category id="${c}">${CATEGORIES[c]}</category>`).join('')}</categories>`
    + `<offers>\n${body.join('\n')}\n</offers></shop></yml_catalog>\n`;
}
