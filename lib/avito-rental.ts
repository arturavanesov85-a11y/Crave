// Авито, аккаунт проката: файл автозагрузки в «Услуги → Автосервис, аренда → Аренда авто → Авто для личного использования».
// Поля и значения — из справочника Авито (API autoload/v1/user-docs, узел avto_dlja_lichnogo_ispolzovanija).
// Марка и модификация берутся из каталога Авито: названия машин на сайте проката свои («RAM TRX», «GT63 S 4-door»).
import { AVITO_DEFAULT_ADDRESS, avitoCatalog, avitoExtra } from './avito';
import { allVehicles, type PublicVehicle } from './catalog';
import { db, json } from './db';
import { DEFAULT_SIGN, DEFAULT_TAGS, rentDescription, rentHtml } from './avito-rent-text';
import { rentPrice } from './yandex';

export const INSURANCE = ['Нет страховки', 'ОСАГО', 'КАСКО', 'ОСАГО и КАСКО'];
/** Авито знает только первые два способа; «Перевод» попадает в текст объявления. */
export const DEPOSIT_PAY = ['Наличные', 'Банковская карта', 'Перевод'];
export const avitoPay = (pay: string[]) => pay.filter((x) => x !== 'Перевод');
export const CAR_CLASS = ['Бюджетные', 'Комфорт', 'Премиум'];
// «Cиденья с подогревом» в справочнике Авито начинается с латинской C — значение должно совпадать буква в букву.
export const EXTRA = ['Кондиционер', 'Аудиосистема', 'Cиденья с подогревом', 'Круиз-контроль', 'Парктроник', 'Камера заднего вида'];
export const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

/** Общие условия — одинаковы для всех машин проката. */
export type RentTerms = { insurance: string; depositPay: string[]; depositDays: number; minDays: number; from: string; to: string; address: string; phone: string; /** строка под каждым объявлением */ sign: string; /** ключевые фразы через запятую; пусто — не добавлять */ tags: string };
export const DEFAULT_TERMS: RentTerms = { insurance: 'ОСАГО и КАСКО', depositPay: DEPOSIT_PAY, depositDays: 21, minDays: 1, from: '00:00', to: '23:59', address: AVITO_DEFAULT_ADDRESS, phone: '', sign: DEFAULT_SIGN, tags: DEFAULT_TAGS };
/** Настройки одной машины: выгружать ли и чему она соответствует в каталоге Авито. */
export type RentCar = { on: boolean; /** когда нажали «Отправить на Авито» */ since?: string; make: string; model: string; generation: string; modification: string; body: string; cls: string; extra: string[]; avitoId: string; /** Описание для Авито вместо описания с сайта; условия, комплектация и подпись добавляются всегда. */ text: string };

export const TERMS_KEY = 'avitoRental.terms';
export const carKey = (id: string) => `avitoRental.car.${id}`;

/** У купе и кабриолета модификации называются одинаково, поэтому кузов — часть ключа. */
export async function rentModification(c: Pick<RentCar, 'make' | 'model' | 'generation' | 'modification' | 'body'>) {
  const r = (await avitoCatalog())?.rows.find((x) => x[0] === c.make && x[1] === c.model && x[2] === c.generation && x[3] === c.modification && (!c.body || x[6] === c.body));
  return r ? { body: r[6], doors: r[7], fuel: r[8], drive: r[9], transmission: r[10], from: r[4], to: r[5] } : null;
}

/** Все машины с тарифом, в том числе скрытые с сайта: на Авито машина остаётся, пока её не снимут кнопкой. */
export async function rentalAvito() {
  const [vehicles, rows, raw] = await Promise.all([
    allVehicles(),
    db.siteSetting.findMany({ where: { key: { startsWith: 'avitoRental.' } } }),
    db.vehicle.findMany({ select: { id: true, model: true, avito: true, photos: true, platePhoto: true } }),
  ]);
  const get = <T,>(key: string) => json<T | null>(rows.find((r) => r.key === key)?.value ?? null, null);
  const terms: RentTerms = { ...DEFAULT_TERMS, ...get<Partial<RentTerms>>(TERMS_KEY) };
  const cars = await Promise.all(vehicles.map(async (v) => {
    const own = raw.find((x) => x.id === v.id)!;
    const x = avitoExtra(own);
    const blank: RentCar = { on: false, make: '', model: '', generation: '', modification: '', body: '', cls: 'Премиум', extra: [], avitoId: '', text: '' };
    // Если модификация уже выбрана в карточке машины — подставляем её.
    const base = x.modification ? { ...blank, make: v.make, model: own.model, generation: x.generation, modification: x.modification } : blank;
    const set: RentCar = { ...base, ...get<Partial<RentCar>>(carKey(v.id)) };
    return { v, set, photos: avitoPhotos(own), problems: await rentProblems(v, set, terms) };
  }));
  return { terms, cars };
}

/** На Авито уходят все фото, но не больше 10. Фото с госномером — последнее, поэтому при обрезке его сохраняем. */
export function avitoPhotos(own: { photos: string | null; platePhoto: boolean }) {
  const all = json<string[]>(own.photos, []);
  return own.platePhoto && all.length > 10 ? [...all.slice(0, 9), ...all.slice(-1)] : all.slice(0, 10);
}

export async function rentProblems(v: PublicVehicle, c: RentCar, t: RentTerms) {
  const p: string[] = [];
  const mod = c.modification ? await rentModification(c) : null;
  if (!c.modification) p.push('не выбрана модификация по каталогу Авито');
  else if (!mod) p.push('модификации нет в каталоге Авито — выберите заново');
  else if ((mod.from && v.year < mod.from) || (mod.to && v.year > mod.to)) p.push(`год ${v.year} не подходит к выбранной модификации`);
  if (!rentPrice(v)) p.push(v.hourly ? 'нет цены за час с водителем' : 'нет цены за сутки');
  if (!v.photos.length) p.push('нет фото');
  if (!t.insurance) p.push('в общих условиях не указана страховка');
  if (v.tariff.deposit && !avitoPay(t.depositPay).length) p.push('в общих условиях не указано, как вносится залог');
  return p;
}

const esc = (s: string | number) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (k: string, v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '' : `<${k}>${esc(v)}</${k}>`);
const options = (k: string, v: string[]) => (v.length ? `<${k}>${v.map((x) => `<Option>${esc(x)}</Option>`).join('')}</${k}>` : '');
const rubles = (kop: number) => Math.round(kop / 100);

/** «Аренда» + марка и модель по каталогу Авито, до 50 знаков; почасовые — «… с водителем». */
export function rentTitle(make: string, model: string, driver = false) {
  const tail = driver ? ' с водителем' : '';
  return `Аренда ${`${make} ${model}`.slice(0, 50 - 'Аренда '.length - tail.length).trim()}${tail}`;
}

const isManual = (mod: { transmission: string } | null) => /механ/i.test(mod?.transmission ?? '');

/** Текст объявления таким, каким он уйдёт на Авито, — для просмотра в карточке. */
export const rentPreview = async (v: PublicVehicle, c: RentCar, t: RentTerms) => rentDescription(v, c, t, isManual(await rentModification(c))).join('\n');

export async function rentAdXml(v: PublicVehicle, c: RentCar, t: RentTerms, photos: string[], photoUrl: (p: string) => string) {
  const mod = await rentModification(c);
  if (!mod) return '';
  const { deposit, includedKmPerDay: km, overmileagePerKm: over } = v.tariff;
  const html = rentHtml(rentDescription(v, c, t, isManual(mod)));
  return [
    '<Ad>',
    tag('Id', `rent-${v.id}`), tag('AvitoId', c.avitoId), tag('ListingFee', 'Package'),
    tag('ContactMethod', 'По телефону и в сообщениях'), tag('ContactPhone', t.phone), tag('Address', t.address),
    tag('Category', 'Предложение услуг'), tag('ServiceType', 'Автосервис, аренда'), tag('ServiceSubtype', 'Аренда авто'), tag('CarRentCategory', 'Авто для личного использования'),
    tag('Title', rentTitle(c.make, c.model, v.hourly)), tag('Price', rubles(rentPrice(v))),
    tag('Make', c.make), tag('Model', c.model), tag('Generation', c.generation), tag('Modification', c.modification), tag('Year', v.year),
    tag('BodyType', mod.body), tag('Doors', mod.doors), tag('FuelType', mod.fuel), tag('DriveType', mod.drive), tag('Transmission', mod.transmission), tag('WheelType', 'Левый'),
    tag('Class', c.cls), options('Extra', c.extra),
    tag('Age', v.minAge), tag('DrivingExperience', v.minExperience),
    tag('Deposit', deposit ? 'Да' : 'Нет'),
    ...(deposit ? [tag('PledgeAmount', rubles(deposit)), options('DepositPaymentMethod', avitoPay(t.depositPay)), tag('ReturnOfDeposit', t.depositDays)] : []),
    tag('InsuranceConditions', t.insurance), tag('MinimumRentalPeriod', t.minDays),
    ...(km && !v.hourly ? [tag('LimitMileage', 'Да'), tag('IncludedMileage', km), tag('OverLimitMileageCost', rubles(over))] : [tag('LimitMileage', 'Нет')]),
    tag('WorkTimeFrom', t.from), tag('WorkTimeTo', t.to),
    `<Description><![CDATA[${html.replace(/]]>/g, ']]]]><![CDATA[>')}]]></Description>`,
    `<Images>${photos.map((p) => `<Image url="${esc(photoUrl(p))}"/>`).join('')}</Images>`,
    '</Ad>',
  ].join('');
}
