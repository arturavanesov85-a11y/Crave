// Описание машины в продаже. Готовый текст нигде не хранится: он собирается из полей карточки,
// «Главных опций», «Комплектации» и общего блока о компании — поэтому правка одного поля не сдвигает остальное.
// Файл без обращений к базе: им же пользуется предпросмотр в форме.

/** «Porsche 911 Carrera 4S Carrera 4S» → без повтора в конце. */
export const noRepeat = (s: string) => s.replace(/(\s)(\S.{3,}?)\s+\2$/i, '$1$2');

export const SALE_BRAND = 'CRAVE. DRIVE YOUR EMOTIONS';
/** Только для машин на учёте: признак — заполненный госномер в карточке. */
export const AUTOTEKA_NOTE = 'Напишите нам, и мы вышлем вам Автотеку на данный автомобиль';
export const isRegistered = (c: { plate?: string | null }) => !!c.plate?.trim();
export const SALE_DIVIDER = '━'.repeat(20);
export const DEFAULT_COMPANY = [
  'Премиальные автомобили в наличии и под заказ',
  'CRAVE — продажа и индивидуальный подбор автомобилей премиум-класса с полным сопровождением сделки',
  '✓ Автомобили в наличии и поставка под заказ',
  '✓ Лизинг и автокредитование',
  '✓ Страхование ОСАГО и КАСКО',
  '✓ Прокат премиальных автомобилей',
  '✓ Сервисное обслуживание',
  'CRAVE — ваш автомобильный партнер',
].join('\n\n');

export type Group = { title: string | null; items: string[] };
type TextCar = { title: string; adTitle?: string | null; color: string | null; colorInterior: string | null; highlights?: string | null; equipment: string | null; price?: number | null; priceVat?: boolean; plate?: string | null; registered?: boolean };

const parse = (raw: string | null | undefined): string[] => { try { const v = raw ? JSON.parse(raw) : []; return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
const isDivider = (l: string) => /^[━─—_=-]{5,}$/.test(l);
const isBrand = (l: string) => /^CRAVE\W+DRIVE YOUR EMOTIONS$/i.test(l);
/** Заголовок группы: двоеточие на конце или строка заглавными («САЛОН И КОМФОРТ»). */
const isHead = (l: string) => /:$/.test(l) || ((l.match(/[А-ЯЁ]/g) ?? []).length >= 6 && l === l.toUpperCase());

/** Строка без маркеров списка, невидимых знаков и висящей запятой. */
const cleanLine = (l: string) => l.replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim().replace(/^(?:[•·●▪*]\s*|[-–—]\s+)/, '').replace(/[,;]$/, '').trim();

/** Комплектация из любого текста: вставили старое описание целиком — вступление и блок о компании отбрасываются. */
export function cleanEquipment(lines: string[]): string[] {
  let l = lines.map((x) => (isDivider(x.trim()) ? SALE_DIVIDER : cleanLine(x)));
  const info = l.findIndex((x) => /^информация об автомобиле:?$/i.test(x));
  const cut = info >= 0 ? info : l.some(isBrand) ? Math.max(l.lastIndexOf(SALE_DIVIDER), l.findIndex(isBrand)) : -1;
  l = l.slice(cut + 1).filter((x) => /[\p{L}\p{N}]/u.test(x) && !isBrand(x));
  return l.map((x) => (isHead(x) && !x.endsWith(':') ? `${x}:` : x));
}

/** Главные опции: до 12 строк, без маркеров и повторов. */
export function cleanHighlights(lines: string[]): string[] {
  return [...new Set(lines.map(cleanLine).filter((x) => /[\p{L}\p{N}]/u.test(x)))].slice(0, 12);
}

export const carHighlights = (c: { highlights?: string | null }) => cleanHighlights(parse(c.highlights));
export const carEquipment = (c: { equipment: string | null }) => cleanEquipment(parse(c.equipment));

/** Строки комплектации по группам; пустые группы пропускаются. */
export function equipmentGroups(lines: string[]): Group[] {
  const out: Group[] = [];
  for (const l of cleanEquipment(lines)) {
    if (l.endsWith(':')) out.push({ title: l.replace(/\s*:$/, ''), items: [] });
    else {
      if (!out.length) out.push({ title: null, items: [] });
      out[out.length - 1].items.push(l);
    }
  }
  return out.filter((g) => g.items.length);
}

/** Группы для КП и приложения «Салон»: сначала главные опции, затем комплектация. */
export function optionGroups(c: { highlights?: string | null; equipment: string | null }): Group[] {
  const top = carHighlights(c);
  return [...(top.length ? [{ title: 'Главные опции', items: top }] : []), ...equipmentGroups(parse(c.equipment))];
}

const lower = (s: string) => (/^[А-ЯЁ][а-яё]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** Начало описания: машина (как написал менеджер) и цвета, пустая строка, главные опции, для машин на учёте — фраза про Автотеку. */
export function carLines(c: TextCar, vat = false): string[] {
  const car = [
    c.adTitle?.trim() || noRepeat(c.title.trim()),
    c.color?.trim() ? `Цвет кузова: ${lower(c.color.trim())}` : '',
    c.colorInterior?.trim() ? `Цвет салона: ${lower(c.colorInterior.trim())}` : '',
  ].filter(Boolean);
  const options = [...carHighlights(c), ...(vat && c.price && c.priceVat ? ['Цена указана с НДС'] : [])];
  return [...car, ...(options.length ? ['', ...options] : []), ...(c.registered ?? isRegistered(c) ? ['', AUTOTEKA_NOTE] : [])];
}

/** Блок о компании: не больше одной пустой строки подряд. */
export const companyLines = (company: string) => company.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i > 0 && a[i - 1])).join('\n').trim().split('\n');

export type SaleLine = { text: string; head?: boolean };

/** Полное описание по строкам: пустая строка — отступ, head — заголовок группы. */
export function saleLines(c: TextCar, company: string, vat = false): SaleLine[] {
  const groups = equipmentGroups(parse(c.equipment));
  const t = (text: string): SaleLine => ({ text });
  return [
    t(SALE_BRAND), t(''),
    ...carLines(c, vat).map(t), t(''),
    ...companyLines(company).map(t),
    ...(groups.length ? [t(''), t(SALE_DIVIDER)] : []),
    ...groups.flatMap((g) => [t(''), ...(g.title ? [{ text: g.title.toUpperCase(), head: true }] : []), ...g.items.map(t)]),
  ];
}

export const saleText = (c: TextCar, company: string, vat = false) => saleLines(c, company, vat).map((l) => l.text).join('\n');
