// Авто.ру: каталог, автоподбор модификации и файл выгрузки (фид) для машин салона.
// Модификацию Авто.ру не вводят вручную: CRM подбирает её по уже выбранной модификации Авито
// (марка, модель, поколение, мощность, топливо, привод, коробка, кузов). Если подходят несколько —
// менеджер выбирает одну в карточке, выбор хранится в JSON машины (поле avito, ключ autoru).
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { avitoExtra, findModification, guessColor, type ModInfo } from './avito';

// [марка, модель (папка), модификация, tech_param_id, год с, год по (0 — по н.в.), кузов, комплектации]
export type AutoruRow = [string, string, string, string, number, number, string, string[]];

let cache: { mtime: number; rows: AutoruRow[]; at: string } | null = null;
const FILE = join(process.cwd(), 'storage', 'autoru-catalog.json');

export async function autoruCatalog() {
  const s = await stat(FILE).catch(() => null);
  if (!s) return null;
  if (!cache || cache.mtime !== s.mtimeMs) {
    const data = JSON.parse(await readFile(FILE, 'utf8')) as { at: string; rows: AutoruRow[] };
    cache = { mtime: s.mtimeMs, rows: data.rows, at: data.at };
  }
  return cache;
}

/** Выбор Авто.ру в карточке: on — машина в фиде; pick — tech_param_id, выбранный вручную; url — ссылка на объявление. */
export type AutoruSet = { on?: boolean; since?: string; pick?: string; url?: string };

/** Ссылка на объявление Авто.ру: только auto.ru, без лишнего после адреса объявления. */
export function autoruAdUrl(raw: string) {
  const s = raw.trim();
  if (!s) return '';
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || !/^(m\.|www\.)?auto\.ru$/.test(u.hostname)) return null;
  return `https://auto.ru${u.pathname}`;
}
export function autoruSet(car: { avito: string | null }): AutoruSet {
  try { return (car.avito ? JSON.parse(car.avito).autoru : null) ?? {}; } catch { return {}; }
}

export type AutoruMod = { mark: string; folder: string; modification: string; techParamId: string; body: string; years: string; complectations: string[]; score: number };
const toMod = (r: AutoruRow, score = 0): AutoruMod => ({ mark: r[0], folder: r[1], modification: r[2], techParamId: r[3], body: r[6], years: `${r[4] || '…'}–${r[5] || 'н.в.'}`, complectations: r[7], score });

// ---------- Автоподбор ----------

const low = (s: string) => s.toLowerCase().replace(/ё/g, 'е').trim();
/** Мощность в л.с. из названия модификации Авто.ру: «(450 л.с.)» или «(680 кВт)». */
function power(name: string) {
  const hp = name.match(/\((\d+) л\.с\.\)/);
  if (hp) return Number(hp[1]);
  const kw = name.match(/\((\d+) кВт\)/);
  return kw ? Math.round(Number(kw[1]) * 1.36) : 0;
}
function fuel(name: string) {
  if (/hyb/.test(name)) return 'Гибрид';
  if (/Electro/i.test(name)) return 'Электро';
  if (/\d\.\dd\b/.test(name)) return 'Дизель';
  return 'Бензин';
}
const GEARBOX: Record<string, string> = { Автомат: 'AT', Робот: 'AMT', Вариатор: 'CVT', Механика: 'MT' };
const gearbox = (name: string) => (name.match(/\b(AMT|CVT|MT|AT)\b/) || [])[1] ?? '';
/** Всё, что в названии модификации стоит до объёма двигателя: «Carrera 4S», «Crew Cab TRX», «EWB». */
const prefix = (name: string) => name.split(/\s(?=\d\.\d|Electro)/)[0].replace(/^\d\.\d.*$/, '').trim();
const words = (s: string) => low(s).split(/[^a-zа-я0-9+]+/i).filter(Boolean);

/** Модификации Авто.ру, подходящие к модификации Авито, лучшие первыми. */
export async function autoruCandidates(make: string, model: string, generation: string, year: number, m: ModInfo, complectation = '') {
  const cat = await autoruCatalog();
  if (!cat) return null;
  const mk = low(make);
  // «911 Carrera 4S» на Авито = папка «911, …» + модификация «Carrera 4S …» на Авто.ру
  const rows = cat.rows.filter((r) => low(r[0]) === mk);
  const bases = [...new Set(rows.map((r) => r[1].split(', ')[0]))].filter((b) => low(model) === low(b) || low(model).startsWith(`${low(b)} `));
  const base = bases.sort((a, b) => b.length - a.length)[0];
  if (!base) return [];
  const rest = low(model.slice(base.length));
  const gen = low(generation.split(' (')[0]);
  const genWord = gen.replace('рестайлинг', '').trim();
  const restyled = gen.includes('рестайлинг');
  const out: AutoruMod[] = [];
  for (const r of rows) {
    if (r[1] !== base && !r[1].startsWith(`${base}, `)) continue;
    if (year && (r[4] > year || (r[5] && r[5] < year))) continue;
    if (fuel(r[2]) !== m.fuel || Math.abs(power(r[2]) - m.power) > 3) continue;
    const folder = low(r[1]);
    let s = 0;
    if (genWord && words(folder.split(', ')[1] ?? '').includes(genWord)) s += 3;
    if (folder.includes('рестайлинг') === restyled) s += 1;
    if (/china market/.test(folder)) s -= 1;
    if (low(prefix(r[2])) === rest) s += 2;
    if (r[2].includes('4WD') === (m.drive === 'Полный')) s += 1;
    if (gearbox(r[2]) === GEARBOX[m.transmission]) s += 1;
    if (low(r[6]).startsWith(low(m.body))) s += 1;
    if (complectation && r[7].some((c) => low(c) === low(complectation))) s += 1;
    out.push(toMod(r, s));
  }
  return out.sort((a, b) => b.score - a.score);
}

export type AutoruMatch = { mod: AutoruMod | null; candidates: AutoruMod[]; auto: boolean; reason?: string };

/** Модификация Авто.ру для машины: выбранная вручную или подобранная автоматически. */
export async function autoruMatch(car: { make: string; model: string; year: number; avito: string | null }): Promise<AutoruMatch> {
  const x = avitoExtra(car);
  const cat = await autoruCatalog();
  if (!cat) return { mod: null, candidates: [], auto: false, reason: 'каталог Авто.ру ещё не загружен' };
  if (!x.modification) return { mod: null, candidates: [], auto: false, reason: 'сначала выберите модификацию по каталогу Авито' };
  const m = await findModification(car.make, car.model, x.generation, x.modification);
  if (!m) return { mod: null, candidates: [], auto: false, reason: 'модификации Авито больше нет в каталоге — выберите заново' };
  const candidates = (await autoruCandidates(car.make, car.model, x.generation, car.year, m, x.complectation)) ?? [];
  const pick = autoruSet(car).pick;
  if (pick) {
    const r = cat.rows.find((y) => y[3] === pick);
    if (r) return { mod: toMod(r), candidates, auto: false };
  }
  if (!candidates.length) return { mod: null, candidates, auto: false, reason: 'в каталоге Авто.ру не нашлось такой модификации' };
  if (candidates.length > 1 && candidates[0].score === candidates[1].score) return { mod: null, candidates, auto: false, reason: 'подходят несколько модификаций — выберите одну' };
  return { mod: candidates[0], candidates, auto: true };
}

// ---------- Объявление ----------

type Car = { id: string; make: string; model: string; year: number; mileageKm: number; vin: string | null; price: number | null; priceVat: boolean; color: string | null; description: string | null; equipment: string | null; photos: string | null; avito: string | null; supply: string; status: string; plate?: string | null; platePhoto?: boolean };

const OWNERS: Record<string, string> = { '1': 'Один владелец', '2': 'Два владельца', '3': 'Три владельца', '4+': 'Четыре и более' };
// Цвета Авто.ру — как у Авито, но без «ё».
const autoruColor = (c: string | null) => guessColor(c).replace(/ё/g, 'е');

/** Чего не хватает, чтобы машина ушла на Авто.ру. Пустой список — можно отправлять. */
export function autoruProblems(car: Car, match: AutoruMatch) {
  const p: string[] = [];
  if (!['published', 'reserved'].includes(car.status)) p.push('машина не опубликована на сайте');
  if (!match.mod) p.push(match.reason ?? 'не выбрана модификация Авто.ру');
  if (!car.price || car.price / 100 < 1500) p.push('нет цены');
  if (!car.mileageKm) p.push('пробег 0 км — в «С пробегом» нужен пробег больше 0');
  if (!car.vin || car.vin.length !== 17) p.push('нет VIN (17 знаков)');
  if (!autoruColor(car.color)) p.push('цвет кузова не из списка');
  if (!OWNERS[avitoExtra(car).owners]) p.push('не указано число владельцев');
  if (!JSON.parse(car.photos || '[]').length) p.push('нет фото');
  if (car.plate && !car.platePhoto) p.push('машина на учёте: добавьте последним фото с госномером и отметьте «Последнее фото — только для Авито и Авто.ру»');
  return p;
}

const esc = (s: string | number) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tag = (k: string, v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '' : `<${k}>${esc(v)}</${k}>`);

/** Текст объявления: описание, затем комплектация. Авто.ру принимает до 30 000 знаков простого текста. */
export function autoruDescription(car: Pick<Car, 'description' | 'equipment' | 'price' | 'priceVat'>) {
  let eq: string[] = [];
  try { eq = car.equipment ? JSON.parse(car.equipment) : []; } catch { eq = []; }
  return [car.description ?? '', eq.join('\n')].map((s) => s.trim()).filter(Boolean).join('\n\n').slice(0, 29000);
}

/** Фото для Авто.ру (до 40). Как на Авито: если последнее фото — с госномером, оно всегда попадает в объявление. */
export function autoruPhotos(car: { photos: string | null; platePhoto?: boolean }) {
  const all = JSON.parse(car.photos || '[]') as string[];
  return car.platePhoto && all.length > 40 ? [...all.slice(0, 39), ...all.slice(-1)] : all.slice(0, 40);
}

/** Один элемент <car> фида. photoUrl — абсолютный адрес JPEG для каждого фото. */
export function autoruCarXml(car: Car, mod: AutoruMod, photoUrl: (p: string) => string) {
  const x = avitoExtra(car);
  const doors = Number((mod.body.match(/(\d) дв/) || [])[1]) || 0;
  const photos = autoruPhotos(car);
  return [
    '<car>',
    tag('mark_id', mod.mark), tag('folder_id', mod.folder), tag('modification_id', mod.modification), tag('body_type', mod.body),
    tag('wheel', x.wheel === 'Правый' ? 'Правый' : 'Левый'),
    tag('color', autoruColor(car.color)),
    tag('availability', car.supply === 'stock' ? 'В наличии' : 'На заказ'),
    tag('custom', 'Растаможен'),
    tag('state', 'Отличное'),
    tag('owners_number', OWNERS[x.owners]),
    tag('run', car.mileageKm),
    tag('year', car.year), tag('registry_year', car.year),
    doors ? tag('doors_count', doors) : '',
    tag('currency', 'RUR'),
    tag('vin', car.vin),
    tag('unique_id', `crave-${car.id}`),
    tag('price', car.price ? Math.round(car.price / 100) : 0),
    tag('with_nds', car.priceVat ? 'true' : 'false'),
    tag('description', autoruDescription(car)),
    photos.length ? `<images>${photos.map((p) => tag('image', photoUrl(p))).join('')}</images>` : '',
    '</car>',
  ].filter(Boolean).join('\n');
}
