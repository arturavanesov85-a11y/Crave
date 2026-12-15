// Яндекс Бизнес: прайс-лист карточки компании (Карты и Поиск) в формате YML.
// Аренда и продажа — две категории одного файла. Берутся только данные, которые уже открыты на сайтах.
// Правила Яндекса: точная цена (без «от»), в текстах нет телефонов и ссылок, одно фото.
import type { Platform } from '@/components/crm/PlatformTags';
import type { PublicVehicle } from './catalog';
import { rub } from './money';
import { DRIVER_MIN_HOURS, tierLabel } from './pricing';
import type { publicSaleCars } from './sales';
import { rulesText } from './customers';
import { BODY_LABEL } from './site';

type SaleCar = Awaited<ReturnType<typeof publicSaleCars>>[number];
export type YandexOffer = { id: string; category: 1 | 2; available: boolean; name: string; vendor: string; price: number; url: string; picture: string | null; short: string; description: string; /** единица цены — есть только в Excel-шаблоне Яндекса */ unit: 'день' | 'час' | null };

/** Почему машина салона не попадёт в прайс-лист. */
export const saleYandexProblem = (c: { price: number | null; supply: string }) => (c.supply !== 'stock' ? 'Яндексу отдаём только машины в наличии' : !c.price ? 'нет цены' : null);

export function yandexPlatform(on: boolean, problem: string | null, card?: string | null): Platform | null {
  if (!on) return null;
  const href = card || undefined;
  return problem
    ? { name: 'Яндекс', label: 'Яндекс: не уходит', title: problem, bad: true, href }
    : { name: 'Яндекс', title: href ? 'В прайс-листе. Открыть карточку компании в Яндексе' : 'В прайс-листе для Яндекс Бизнеса. Ссылку на карточку можно указать в «Площадки → Яндекс»', href };
}

export const CATEGORIES = { 1: 'Аренда автомобилей', 2: 'Продажа автомобилей' } as const;
const UTM = 'utm_source=yandex_maps&utm_medium=card';

const esc = (s: string | number) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`);
/** «Porsche Cayenne S Cayenne S» → «Porsche Cayenne S». */
export const noRepeat = (s: string) => s.replace(/(\s)(\S.{3,}?)\s+\2$/i, '$1$2');
/** Строки с телефонами, ссылками и никами Яндекс не пропускает. */
export const allowed = (l: string) => !/(https?:|www\.|t\.me|@\w|\b[\w-]+\.(ru|com|рф)\b|(\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3})/i.test(l);

export const isHead = (l: string) => l.endsWith(':') || (/[А-ЯЁ]{4}/.test(l) && l === l.toUpperCase());

/** Условия аренды, затем описание и комплектация из CRM. Лимит Яндекса — 3000 знаков: лишнее отрезается целыми строками. */
export function rentalText(terms: string[], description: string | null, equipment: string[], limit = 3000) {
  const clean = (a: string[]) => a.map((l) => l.trim()).filter((l) => l && allowed(l));
  const eq = clean(equipment);
  const out: string[] = clean(terms);
  const add = (a: string[]) => a.forEach((l, i) => out.push(...(i === 0 || isHead(l) ? ['', l] : [l])));
  add(clean((description ?? '').split('\n')));
  add(eq.length && !isHead(eq[0]) ? ['Комплектация:', ...eq] : eq);
  while (out.join('\n').length > limit || !out[out.length - 1] || isHead(out[out.length - 1])) out.pop();
  return out.join('\n');
}

/** Условия аренды построчно; первая строка — что означает цена. */
export function rentalTerms(v: PublicVehicle) {
  const tiers = [...v.tariff.tiers].sort((a, b) => a.minDays - b.minDays);
  const terms = v.hourly
    ? `Цена за 1 час с водителем, минимальный заказ — ${DRIVER_MIN_HOURS} часа.`
    : `Цена за сутки при аренде на ${tiers[1] ? tierLabel(tiers[0].minDays, tiers) : 'любой срок'}.${tiers.length > 1 ? ' Чем дольше срок, тем ниже цена.' : ''}`;
  return [
    terms,
    ...(v.hourly ? [] : tiers.slice(1).map((t) => `${tierLabel(t.minDays, tiers)} — ${rub(t.dailyRate)} в сутки`)),
    v.hourly ? '' : `Включено ${v.tariff.includedKmPerDay} км в сутки.`,
    v.tariff.deposit ? `Залог от ${rub(v.tariff.deposit)}, возвращается после аренды.` : '',
    `${v.year} год, ${v.powerHp} л.с., привод ${v.drive}, ${v.fuel}.`,
    rulesText(v),
  ];
}

/** Сутки, а если машина сдаётся только с водителем — час. */
export const rentPrice = (v: PublicVehicle) => (v.hourly ? v.tariff.driverPerHour : v.shortRate) ?? 0;

export function rentalOffer(v: PublicVehicle, base: string, photoUrl: (p: string) => string): YandexOffer | null {
  const price = rentPrice(v);
  if (!price) return null;
  const lines = rentalTerms(v);
  return {
    id: `rent${v.id}`, category: 1, unit: v.hourly ? 'час' : 'день', available: true, vendor: v.make, price: price / 100,
    name: cut(`Аренда ${noRepeat(v.title)}, ${v.year}, ${v.hourly ? 'с водителем, 1 час' : '1 сутки'}`, 250),
    // У скрытой с сайта машины своей страницы нет.
    url: `${base}/avtopark${v.published ? `/${v.slug}` : ''}?${UTM}&utm_campaign=rental`,
    picture: v.photos[0] ? photoUrl(v.photos[0]) : null,
    short: cut(`${lines[0]} ${v.powerHp} л.с., ${v.year} год.`, 250),
    description: rentalText(lines, v.description, v.equipment),
  };
}

export function saleOffer(c: SaleCar, base: string, photoUrl: (p: string) => string, onSite = true): YandexOffer | null {
  if (!c.price) return null; // «цена по запросу» Яндекс не публикует
  const specs = [
    `${c.year} год`, c.mileageKm ? `пробег ${c.mileageKm.toLocaleString('ru-RU')} км` : 'без пробега', BODY_LABEL[c.bodyType]?.toLowerCase(),
    c.engine, c.powerHp ? `${c.powerHp} л.с.` : null, c.transmission, c.drive ? `привод ${c.drive}` : null, c.color ? `цвет ${c.color}` : null,
  ].filter(Boolean).join(', ');
  // Вступление о компании одинаково у всех машин — в прайс-лист идёт только то, что после него.
  const start = c.equipment.findIndex((l) => /^информация об автомобиле/i.test(l.trim()));
  const text = [...(c.description ?? '').split('\n'), ...c.equipment.slice(start + 1)].map((l) => l.trim()).filter((l) => l && allowed(l));
  return {
    id: `sale${c.id}`, category: 2, unit: null, available: c.status !== 'reserved', vendor: c.make, price: Math.round(c.price / 100),
    name: cut(`${noRepeat(c.title)}, ${c.year}`, 250),
    url: `${base}/${onSite ? c.slug : ''}?${UTM}&utm_campaign=sale`,
    picture: c.photos[0] ? photoUrl(c.photos[0]) : null,
    short: cut(`В наличии. ${specs}.${c.priceVat ? ' Цена с НДС.' : ''}`, 250),
    description: cut([`${specs}.`, c.priceVat ? 'Цена указана с НДС.' : '', ...text].filter(Boolean).join('\n'), 3000),
  };
}

/** Забронированные машины помечаются available="unknown": Яндекс скрывает их, пока бронь не снята. */
export function yandexYml(offers: YandexOffer[]) {
  const cats = ([1, 2] as const).filter((c) => offers.some((o) => o.category === c));
  const body = offers.map((o) => [
    `<offer id="${esc(o.id)}"${o.available ? '' : ' available="unknown"'}>`,
    `<name>${esc(o.name)}</name>`, `<vendor>${esc(o.vendor)}</vendor>`,
    `<price>${o.price}</price>`, '<currencyId>RUB</currencyId>', `<categoryId>${o.category}</categoryId>`,
    o.picture ? `<picture>${esc(o.picture)}</picture>` : '',
    `<description>${esc(o.description)}</description>`, `<shortDescription>${esc(o.short)}</shortDescription>`, `<url>${esc(o.url)}</url>`, '</offer>',
  ].join(''));
  // Состав и порядок элементов — как в образце из справки Яндекс Бизнеса: без даты, магазина и валют из формата Маркета.
  return `<?xml version="1.0" encoding="UTF-8"?>\n<yml_catalog>\n<shop>\n<categories>${cats.map((c) => `<category id="${c}">${CATEGORIES[c]}</category>`).join('')}</categories>\n`
    + `<offers>\n${body.join('\n')}\n</offers>\n</shop>\n</yml_catalog>\n`;
}
