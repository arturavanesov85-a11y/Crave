// Текст объявления проката для Авито: описание → условия аренды → комплектация → подпись и ключевые фразы.
// Цены, пробег, залог и требования к водителю берутся из тарифа и карточки машины.
import type { PublicVehicle } from './catalog';
import { yearsFrom } from './customers';
import { rub } from './money';
import { DRIVER_MIN_HOURS, tierLabel } from './pricing';
import { allowed, isHead, noRepeat } from './yandex';

export const DEFAULT_SIGN = 'Пишите или звоните в любом мессенджере — консультация и бронь 24/7!';
/** Подстановки: {модель} — Zeekr 8X, {рус} — Зикр 8X, {название} — как на сайте, {кузова} — внедорожника. */
export const DEFAULT_TAGS = [
  'аренда {модель}', 'прокат {модель}', 'аренда {рус} Москва', 'прокат {название}', 'аренда {модель} с тюнингом', 'прокат премиум {кузова} Москва', 'аренда {рус} Stage 1',
  'аренда спортивного {кузова} Москва', 'аренда премиум авто Москва', 'аренда авто без водителя Москва', 'аренда авто с водителем Москва', 'прокат элитных авто Москва', 'аренда авто на свадьбу',
  'аренда авто для фотосессии', 'аренда авто на мероприятие', 'снять {модель} Москва', 'аренда авто бизнес класса Москва', 'аренда {кузова} посуточно', 'аренда авто премиум класса',
  'прокат дорогих авто Москва', 'аренда авто на сутки Москва', '{модель} аренда', '{модель} прокат', '{рус} аренда Москва', 'CRAVE аренда авто Москва', 'аренда премиального электромобиля Москва',
  'прокат гибридного {кузова}', 'аренда {модель} на выходные', 'аренда {модель} для свидания', 'аренда {модель} на день рождения', 'прокат {модель} без залога', 'аренда {кузова} с автоматом',
].join(', ');

const BODY_GEN: Record<string, string> = { sedan: 'седана', suv: 'внедорожника', coupe: 'купе', pickup: 'пикапа', minivan: 'минивэна', wagon: 'универсала' };
const RU: [string, string][] = [
  ['Mercedes-Benz', 'Мерседес'], ['Land Cruiser', 'Ленд Крузер'], ['AMG GT', 'АМГ ГТ'], ['G-класс', 'Г-класс'], ['Zeekr', 'Зикр'], ['BMW', 'БМВ'], ['Porsche', 'Порше'], ['Cayenne', 'Кайен'], ['Ford', 'Форд'],
  ['Mustang', 'Мустанг'], ['Dodge', 'Додж'], ['RAM', 'Додж Рам'], ['Toyota', 'Тойота'], ['Bentley', 'Бентли'], ['Bentayga', 'Бентайга'], ['Audi', 'Ауди'], ['Lamborghini', 'Ламборгини'], ['Urus', 'Урус'],
  ['Ferrari', 'Феррари'], ['Rolls-Royce', 'Роллс-Ройс'], ['Range Rover', 'Рендж Ровер'], ['серия', 'серия'],
];
/** Как машину ищут по-русски: известные слова переводятся, остальное (8X, M5) остаётся как есть. */
export const ruName = (name: string) => RU.reduce((s, [a, b]) => s.replace(new RegExp(`(^|\\s)${a}(?=\\s|$)`, 'i'), `$1${b}`), name);

type Car = { make: string; model: string; text: string };

/** Фразы, которые к этой машине не относятся, выбрасываются: объявление не должно обещать того, чего нет. */
export function rentTags(v: PublicVehicle, c: Car, tags: string, manual = false) {
  const title = noRepeat(v.title).replace(/ stage *[0-9]*/i, '');
  const model = c.model ? `${c.make} ${c.model}` : title; // ещё не настроена по каталогу Авито
  const about = [v.title, v.description, ...v.equipment].join(' ');
  const wrong = (p: string) => (/электромобил/i.test(p) && v.fuel !== 'электро') || (/гибрид/i.test(p) && v.fuel !== 'гибрид') || (/тюнинг/i.test(p) && !/stage|тюнинг|прошивк/i.test(about)) || (/stage/i.test(p) && !/stage/i.test(about))
    || (/без залога/i.test(p) && !!v.tariff.deposit) || (/с водителем/i.test(p) && !v.tariff.driverPerHour) || (/без водителя|посуточно|на сутки|на выходные/i.test(p) && v.hourly) || (/с автоматом/i.test(p) && manual)
    || (/\{кузова\}/.test(p) && !BODY_GEN[v.bodyType]);
  const names: Record<string, string> = { модель: model, рус: ruName(model), название: title, кузова: BODY_GEN[v.bodyType] ?? '' };
  const seen = new Set<string>();
  const list = tags.split(/[,\n]/).map((p) => p.trim().replace(/\.$/, '')).filter((p) => p && !wrong(p))
    .map((p) => p.replace(/\{([а-я]+)\}/gi, (m, k: string) => names[k.toLowerCase()] ?? m))
    .filter((p) => { const k = p.toLowerCase(); return !seen.has(k) && !!seen.add(k); });
  const s = list.join(', ');
  return s ? `${s[0].toUpperCase()}${s.slice(1)}.` : '';
}

/** Условия аренды построчно; пустая строка — отступ. */
export function rentConditions(v: PublicVehicle, depositPay: string[]) {
  const t = v.tariff;
  const tiers = [...t.tiers].sort((a, b) => a.minDays - b.minDays);
  const deposit = t.deposit ? [`Залог: от ${rub(t.deposit)}`, ...(depositPay.length ? [`Способ внесения залога: ${depositPay.join(', ').toLowerCase()}`] : [])] : [];
  if (v.hourly) return ['Стоимость аренды с водителем:', `${rub(t.driverPerHour)}/час, минимальный заказ — ${DRIVER_MIN_HOURS} часа`, ...(deposit.length ? ['', ...deposit] : [])];
  return [
    'Стоимость аренды без водителя:',
    ...tiers.map((x) => `${tierLabel(x.minDays, tiers)}: ${rub(x.dailyRate)}/сут.`),
    '',
    ...(t.includedKmPerDay ? [`Лимит пробега: ${t.includedKmPerDay} км/сут. Перепробег: ${rub(t.overmileagePerKm)}/км.`] : []),
    ...deposit,
    ...(t.driverPerHour ? [`Аренда с водителем: ${rub(t.driverPerHour)}/час, от ${DRIVER_MIN_HOURS} часов`] : []),
    '',
    'Требования к арендатору:',
    `Возраст: от ${yearsFrom(v.minAge)}`,
    `Стаж вождения: от ${yearsFrom(v.minExperience)}`,
  ];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const rentHtml = (lines: string[]) => lines.map((l) => (!l ? '<br>' : isHead(l) ? `<p><strong>${esc(l)}</strong></p>` : `<p>${esc(l)}</p>`)).join('');

/** Лимит Авито — 7500 знаков вместе с разметкой. Если не влезает, укорачивается комплектация, а не условия. */
export function rentDescription(v: PublicVehicle, c: Car, t: { depositPay: string[]; sign: string; tags: string }, manual = false) {
  const clean = (s: string) => s.split('\n').map((l) => l.trim());
  const desc = clean(c.text.trim() || (v.description ?? '').trim()).filter((l, i, a) => allowed(l) && (l || a[i - 1]));
  const eq = v.equipment.map((l) => l.trim()).filter((l) => l && allowed(l)).flatMap((l, i) => (i && isHead(l) ? ['', l] : [l]));
  if (eq.length && !isHead(eq[0])) eq.unshift('Комплектация:');
  const tail = [...clean(t.sign.trim()), '', rentTags(v, c, t.tags, manual)];
  const build = () => [desc, rentConditions(v, t.depositPay), eq, tail].map((b) => b.join('\n').trim()).filter(Boolean).join('\n\n').split('\n');
  while (eq.length && (rentHtml(build()).length > 7300 || !eq[eq.length - 1] || isHead(eq[eq.length - 1]))) eq.pop();
  return build();
}
