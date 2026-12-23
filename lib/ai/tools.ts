// Инструменты AI-менеджера (п. 17 ТЗ): ограниченный набор типизированных функций.
// Модель только просит вызвать инструмент; параметры проверяются здесь (zod), данные берутся из базы CRM.
// Цены, наличие и даты модель может называть только из результатов этих инструментов.
import { z } from 'zod';
import { db, json } from '@/lib/db';
import { addMinutes, fmtDate, fmtDateTime, parseLocal } from '@/lib/dates';
import { findConflict } from '@/lib/booking';
import { publicVehicles } from '@/lib/catalog';
import { rub } from '@/lib/money';
import { quoteFor } from '@/lib/orders';
import { SUPPLY } from '@/lib/sales';
import { carEquipment, carHighlights } from '@/lib/sale-text';
import { BODY_LABEL, CONTACTS, DIRECTION_URLS } from '@/lib/site';
import { audit } from '@/lib/orders';
import { fire } from '@/lib/notify';
import { esc } from '@/lib/telegram';
import { DEPARTMENTS, type Department } from './intents';
import { normalizeAnyPhone } from './phone';
import { notifyStaff } from './crm';
import { searchKb } from './kb';

export type ToolCtx = {
  conversationId: string;
  /** Песочница и тестовый режим: передача диалога не записывается, только описывается. */
  dryRun: boolean;
  actorId?: string | null;
};

const origin = (base: string) => (base.startsWith('http') ? base.replace(/\/$/, '') : `${process.env.NEXT_PUBLIC_SITE_ORIGIN ?? 'http://localhost:3000'}${base}`.replace(/\/$/, ''));
const saleUrl = (slug: string) => `${origin(DIRECTION_URLS.sales)}/${slug}`;
const rentalUrl = (slug: string) => `${origin(DIRECTION_URLS.rental)}/avtopark/${slug}`;
/** Ставка НДС на продажу автомобилей (с 2026 года — 22%). */
export const VAT_RATE = 0.22;

/**
 * Цена продажи по правилу CRAVE: цена «с НДС» — единая при любой покупке и уже включает НДС;
 * цена «без НДС» — при покупке с НДС умножается на 1,22. AI не считает сам — берёт готовые цифры отсюда.
 */
export function salePrice(c: { price: number | null; priceVat: boolean }) {
  if (c.price == null) return { price: 'цена по запросу' };
  if (c.priceVat) return { price: `${rub(c.price)}, включая НДС`, vat: 'Цена единая при любой форме покупки (физлицо, юрлицо, лизинг) и уже включает НДС.' };
  return { price: `${rub(c.price)} без НДС`, priceWithVat: `${rub(Math.round(c.price * (1 + VAT_RATE)))} — при покупке с НДС (цена × 1,22)` };
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim();

/** Как клиенты пишут марки и модели по-русски. */
const CAR_ALIASES: Record<string, string[]> = {
  мустанг: ['mustang'], форд: ['ford'], мерседес: ['mercedes'], мерс: ['mercedes'], гелик: ['g63', 'g 63', 'g-class'], гелендваген: ['g63', 'g-class'],   бмв: ['bmw'], бэха: ['bmw'], порше: ['porsche'], порш: ['porsche'], кайен: ['cayenne'], тойота: ['toyota'], крузак: ['land cruiser'], крузер: ['cruiser'], ленд: ['land'],
  додж: ['dodge'], рам: ['ram'], зикр: ['zeekr'], зекр: ['zeekr'], лисян: ['li auto', 'lixiang'], ликсян: ['lixiang', 'li auto'], ауди: ['audi'], лексус: ['lexus'], рендж: ['range'], ровер: ['rover'],
  ламборгини: ['lamborghini'], ламба: ['lamborghini'], феррари: ['ferrari'], бентли: ['bentley'], роллс: ['rolls'], майбах: ['maybach'], тесла: ['tesla'], камаро: ['camaro'], шевроле: ['chevrolet'], корвет: ['corvette'],
  кабриолет: ['cabrio', 'convertible', 'кабриолет'], амг: ['amg'], эмка: ['m5', 'm3', 'm4', 'm8'],
};
const TRANSLIT: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ы: 'y', э: 'e', ю: 'yu', я: 'ya' };
const translit = (w: string) => [...w].map((c) => TRANSLIT[c] ?? (c === 'ь' || c === 'ъ' ? '' : c)).join('');

/** Совпадение запроса с названием: каждое слово запроса есть в названии — как есть, по-русски или транслитом («Мустанг» → Mustang). */
export function matches(q: string | undefined, ...fields: (string | null | undefined)[]) {
  if (!q) return true;
  const hay = norm(fields.filter(Boolean).join(' '));
  const hayTight = hay.replace(/ /g, '');
  return norm(q).split(' ').filter((w) => w.length > 1).every((w) => {
    const variants = [w, ...(CAR_ALIASES[w] ?? []), ...(CAR_ALIASES[w.replace(/(а|е|у|ом|ы|и|ов)$/, '')] ?? []), /[а-я]/.test(w) ? translit(w) : ''].filter(Boolean);
    return variants.some((v) => hay.includes(v) || hayTight.includes(v.replace(/[ -]/g, '')));
  });
}

/**
 * Какие машины AI может обсуждать с клиентом — ровно те, что видны на сайте автосалона:
 * опубликованные или забронированные, в наличии. Черновики, проданные, «в пути» и «под заказ» (только для сотрудников) — нет.
 */
const SALE_VISIBLE = { status: { in: ['published', 'reserved'] }, supply: 'stock' };
const saleVisible = (c: { status: string; supply: string }) => ['published', 'reserved'].includes(c.status) && c.supply === 'stock';

const MISSED = (q: string) => `По запросу «${q}» точного совпадения нет — ниже весь доступный список. Проверь, нет ли там нужной машины под другим названием (G-Class = G63, «восьмёрка» = 8X и т.п.). Если нет — скажи клиенту и предложи похожую.`;

const HANDOFF_TO: Record<Department, string> = { rental: 'менеджеру по прокату', sales: 'менеджеру отдела продаж', buyout: 'менеджеру по выкупу', service: 'менеджеру сервиса', head: 'руководителю' };

/** Пожелание по времени суток в Москве. */
export function wishByTime(now = new Date()) {
  const h = new Date(now.getTime() + 3 * 3600_000).getUTCHours();
  return h >= 5 && h < 17 ? 'Хорошего Вам дня!' : h >= 17 && h < 23 ? 'Хорошего Вам вечера!' : 'Доброй ночи!';
}

const HANDOFF_START = ['Хорошо, понял Вас.', 'Понял Вас.', 'Ок, понял Вас.', 'Хорошо.'];

/** Готовый ответ при передаче — если модель сама его не написала. */
export function handoffText(dep: Department, now = new Date()) {
  const start = HANDOFF_START[Math.floor(Math.random() * HANDOFF_START.length)];
  return `${start} Передал Ваше обращение ${HANDOFF_TO[dep] ?? 'специалисту'}, он продолжит с Вами общение. ${wishByTime(now)}`;
}

/** Как AI прощается при передаче диалога сотруднику — по образцу владельца. */
export function handoffNote(dep: Department, now = new Date()) {
  return `Ответь клиенту коротко, по образцу: «Хорошо, понял Вас. Передал Ваше обращение ${HANDOFF_TO[dep]}, он продолжит с Вами общение. ${wishByTime(now)}» Первые слова можно менять по смыслу разговора («Ок», «Хорошо», «Понял Вас», «Спасибо»), остальное сохрани. Ничего больше не добавляй и вопросов не задавай.`;
}

/** Отдел: ключ (rental) или как модель напишет по-русски («прокат», «отдел продаж», «руководитель»). */
const DEP_RU: [RegExp, Department][] = [[/прокат|аренд/, 'rental'], [/выкуп|trade|трейд/, 'buyout'], [/сервис|ремонт|то/, 'service'], [/руковод|директор|жалоб/, 'head'], [/прода|покуп|салон/, 'sales']];
const department = z.preprocess(
  (v) => (typeof v === 'string' && !(v in DEPARTMENTS) ? (DEP_RU.find(([re]) => re.test(v.toLowerCase()))?.[1] ?? v) : v),
  z.enum(Object.keys(DEPARTMENTS) as [Department, ...Department[]]),
);

export const TOOLS = {
  search_cars: {
    description: 'Найти автомобили CRAVE: в продаже (kind=sale) или в прокате (kind=rental). query — марка или модель, например «Zeekr 8X»; можно пусто. Возвращает актуальный список с ценами и ссылками.',
    args: z.object({ kind: z.enum(['sale', 'rental']), query: z.string().max(80).optional(), maxPriceRub: z.number().positive().optional(), body: z.string().max(20).optional() }),
    async run(a: { kind: 'sale' | 'rental'; query?: string; maxPriceRub?: number; body?: string }) {
      if (a.kind === 'sale') {
        const cars = await db.saleCar.findMany({ where: SALE_VISIBLE, orderBy: { sortOrder: 'asc' } });
        const byName = cars.filter((c) => matches(a.query, c.make, c.model, c.title));
        // Клиент мог назвать машину иначе («гелик», «G-Class», «восьмёрка») — тогда покажем весь доступный список.
        const missed = Boolean(a.query) && !byName.length;
        const list = (missed ? cars : byName)
          .filter((c) => !a.maxPriceRub || (c.price != null && c.price / 100 <= a.maxPriceRub))
          .filter((c) => !a.body || matches(a.body, c.bodyType, BODY_LABEL[c.bodyType]))
          .slice(0, missed ? 20 : 8)
          .map((c) => ({
            id: c.id,
            title: c.title,
            year: c.year,
            mileageKm: c.mileageKm,
            ...salePrice(c),
            availability: c.status === 'reserved' ? 'забронирован другим клиентом' : SUPPLY[c.supply] + (c.supply === 'transit' && c.etaNote ? ` (${c.etaNote})` : ''),
            url: saleUrl(c.slug),
          }));
        return { found: missed ? 0 : list.length, cars: list, checkedAt: fmtDateTime(new Date()), ...(missed ? { note: MISSED(a.query!) } : {}) };
      }
      const all = await publicVehicles();
      const byName = all.filter((v) => matches(a.query, v.make, v.title));
      const missed = Boolean(a.query) && !byName.length;
      const cars = (missed ? all : byName)
        .filter((v) => !a.body || matches(a.body, v.bodyType, BODY_LABEL[v.bodyType]))
        .filter((v) => !a.maxPriceRub || (v.from && v.from.dailyRate / 100 <= a.maxPriceRub))
        .slice(0, missed ? 20 : 8)
        .map((v) => ({ id: v.id, title: v.title, year: v.year, body: BODY_LABEL[v.bodyType] ?? v.bodyType, priceFrom: v.hourly ? 'только с водителем, почасово' : v.from ? `от ${rub(v.from.dailyRate)}/сутки (при аренде от ${v.from.minDays} сут.)` : 'по запросу', url: rentalUrl(v.slug) }));
      return { found: missed ? 0 : cars.length, cars, note: `${missed ? MISSED(a.query!) + ' ' : ''}Свободные даты проверяй через rental_quote.` };
    },
  },

  car_details: {
    description: 'Подробности об автомобиле по id из search_cars: характеристики, комплектация, цена, условия.',
    args: z.object({ kind: z.enum(['sale', 'rental']), id: z.string().min(5).max(40) }),
    async run(a: { kind: 'sale' | 'rental'; id: string }) {
      if (a.kind === 'sale') {
        const c = await db.saleCar.findUnique({ where: { id: a.id } });
        if (!c || !saleVisible(c)) return { error: 'Автомобиль не найден или уже продан' };
        return {
          title: c.title, year: c.year, mileageKm: c.mileageKm,
          ...salePrice(c),
          availability: c.status === 'reserved' ? 'забронирован другим клиентом' : SUPPLY[c.supply], eta: c.etaNote ?? (c.etaAt ? fmtDate(c.etaAt) : null),
          engine: c.engine, powerHp: c.powerHp, transmission: c.transmission, drive: c.drive, color: c.color, interior: c.colorInterior, body: BODY_LABEL[c.bodyType] ?? c.bodyType,
          mainOptions: carHighlights(c), equipment: carEquipment(c).slice(0, 60), url: saleUrl(c.slug),
          updatedAt: fmtDateTime(c.updatedAt ?? c.createdAt),
        };
      }
      const v = (await publicVehicles()).find((x) => x.id === a.id);
      if (!v) return { error: 'Автомобиль не найден' };
      return {
        title: v.title, year: v.year, powerHp: v.powerHp, accel: v.accel, drive: v.drive, fuel: v.fuel, seats: v.seats, color: v.colorExterior,
        tiers: v.tariff.tiers.map((t) => `от ${t.minDays} сут.: ${rub(t.dailyRate)}/сутки`), deposit: rub(v.tariff.deposit), includedKmPerDay: v.tariff.includedKmPerDay,
        overmileagePerKm: rub(v.tariff.overmileagePerKm), driverPerHour: v.tariff.driverPerHour ? rub(v.tariff.driverPerHour) : null, onlyWithDriver: v.hourly,
        driverRequirements: `возраст от ${v.minAge}, стаж от ${v.minExperience} лет`, equipment: v.equipment.slice(0, 20), url: rentalUrl(v.slug),
      };
    },
  },

  rental_quote: {
    description: 'Проверить, свободен ли автомобиль проката на даты, и посчитать стоимость. Даты — время Москвы в формате 2026-12-19T10:00.',
    args: z.object({ id: z.string().min(5).max(40), from: z.string(), to: z.string() }),
    async run(a: { id: string; from: string; to: string }) {
      const from = parseLocal(a.from), to = parseLocal(a.to);
      if (!from || !to || to <= from) return { error: 'Нужны корректные дата и время начала и окончания (окончание позже начала)' };
      if (from < new Date()) return { error: 'Дата начала уже прошла' };
      const v = await db.vehicle.findUnique({ where: { id: a.id } });
      if (!v || !v.isPublished) return { error: 'Автомобиль не найден' };
      const { quote, settings } = await quoteFor(v.id, from, to);
      const busy = v.condition === 'unavailable' || !!(await findConflict(db, v.id, from, addMinutes(to, settings.prepBufferMinutes), settings.prepBufferMinutes));
      if (!quote.ok) return { available: !busy, error: quote.error };
      return {
        car: v.title, period: `${fmtDateTime(from)} — ${fmtDateTime(to)}`, available: !busy,
        total: rub(quote.total), days: quote.days, dailyRate: rub(quote.dailyRate), deposit: rub(quote.deposit), includedKm: quote.includedKm,
        note: busy ? 'На эти даты автомобиль занят — предложи другие даты или похожий автомобиль.' : 'Предварительно свободен. Бронь подтверждает специалист проката.',
      };
    },
  },

  service_prices: {
    description: 'Услуги сервиса CRAVE и цены «от». query — например «ТО», «диагностика», можно пусто.',
    args: z.object({ query: z.string().max(80).optional() }),
    async run(a: { query?: string }) {
      const items = await db.serviceItem.findMany({ where: { isPublished: true }, orderBy: { sortOrder: 'asc' } });
      const list = items.filter((i) => matches(a.query, i.name, i.description)).slice(0, 12).map((i) => ({ name: i.name, price: i.priceFrom != null ? `от ${rub(i.priceFrom)}` : 'по запросу', about: i.description?.slice(0, 200) ?? null }));
      return { services: list, note: 'Точную стоимость называет мастер после диагностики.' };
    },
  },

  company_info: {
    description: 'Контакты, адрес и график работы CRAVE, ссылки на сайты.',
    args: z.object({}),
    async run() {
      return { phone: CONTACTS.phone, address: CONTACTS.address, hours: CONTACTS.hours, sites: { sales: origin(DIRECTION_URLS.sales), rental: origin(DIRECTION_URLS.rental), service: origin(DIRECTION_URLS.service) } };
    },
  },

  kb_search: {
    description: 'Поиск в базе знаний CRAVE: условия продажи и проката, доставка, НДС, лизинг, кредит, страхование, гарантии, частые вопросы, внутренние правила. query — вопрос клиента своими словами.',
    args: z.object({ query: z.string().min(2).max(300) }),
    async run(a: { query: string }) {
      const { hits } = await searchKb(a.query, 4);
      if (!hits.length) return { results: [], note: 'В базе знаний нет ответа — не придумывай, предложи уточнить у специалиста.' };
      return {
        results: hits.map((h) => ({ source: h.title, text: h.text, updatedAt: fmtDate(h.updatedAt), ...(h.stale ? { warning: 'сведения могут быть устаревшими — скажи клиенту, что уточнишь актуальность у специалиста' } : {}) })),
      };
    },
  },

  save_contact: {
    description: 'Сохранить телефон и имя клиента.',
    args: z.object({ phone: z.string().max(40).optional(), name: z.string().max(80).optional(), consent: z.boolean().optional() }),
    async run(a: { phone?: string; name?: string; consent?: boolean }, ctx: ToolCtx) {
      const conv = await db.aiConversation.findUniqueOrThrow({ where: { id: ctx.conversationId } });
      const data: Record<string, unknown> = {};
      if (a.phone) {
        const p = normalizeAnyPhone(a.phone);
        if (!p) return { error: 'Не похоже на номер телефона — уточни у клиента' };
        data.phone = p;
      }
      if (a.name) data.name = a.name.trim();
      if (a.consent === true) Object.assign(data, { consentAt: new Date(), consentText: 'v1' });
      if (!Object.keys(data).length) return { saved: false };
      await db.aiContact.update({ where: { id: conv.contactId }, data });
      return { saved: true, phone: data.phone ? 'сохранён' : undefined, consent: a.consent === true ? 'получено' : undefined };
    },
  },

  handoff: {
    description: 'Передать диалог живому сотруднику (после этого AI в диалоге не отвечает). department — кому: sales (продажа), buyout (выкуп, trade-in), rental (прокат), service (сервис), head (руководитель: жалобы, конфликты).',
    args: z.object({ department, reason: z.string().min(3).max(300) }),
    async run(a: { department: Department; reason: string }, ctx: ToolCtx) {
      const note = handoffNote(a.department);
      if (ctx.dryRun) return { ok: true, test: `Тест: диалог передан — ${DEPARTMENTS[a.department]}: ${a.reason}`, note };
      const conv = await db.aiConversation.update({ where: { id: ctx.conversationId }, data: { mode: 'manual', handoffAt: new Date(), handoffReason: a.reason }, include: { contact: true } });
      await db.aiMessage.create({ data: { conversationId: conv.id, role: 'system', text: `AI передал диалог сотруднику (${DEPARTMENTS[a.department]}): ${a.reason}` } });
      await audit(db, null, 'ai.handoff', 'ai_conversation', conv.id, a);
      fire(() => notifyStaff(['ai.dialogs'], `<b>Нужен сотрудник: ${esc(DEPARTMENTS[a.department])}</b>\n${esc(conv.contact.name ?? conv.contact.username ?? 'Клиент')}: ${esc(a.reason)}`, `/crm/ai`));
      return { ok: true, note };
    },
  },
} as const;

export type ToolName = keyof typeof TOOLS;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];

/** Описание инструментов для инструкции модели. */
export function toolsHelp() {
  return TOOL_NAMES.map((n) => {
    const shape = (TOOLS[n].args as z.ZodObject<z.ZodRawShape>).shape;
    const fields = Object.entries(shape).map(([k, v]) => `${k}${(v as z.ZodTypeAny).isOptional() ? '?' : ''}`).join(', ');
    return `- ${n}(${fields}): ${TOOLS[n].description}`;
  }).join('\n');
}

/** Выполнить инструмент с проверкой параметров. Ошибка параметров возвращается модели как данные, а не исключение. */
export async function runTool(name: string, rawArgs: unknown, ctx: ToolCtx): Promise<unknown> {
  if (!(name in TOOLS)) return { error: `Нет инструмента «${name}». Доступны: ${TOOL_NAMES.join(', ')}` };
  const tool = TOOLS[name as ToolName];
  const parsed = (tool.args as z.ZodTypeAny).safeParse(rawArgs ?? {});
  if (!parsed.success) return { error: `Неверные параметры: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` };
  try {
    return await (tool.run as (a: unknown, c: ToolCtx) => Promise<unknown>)(parsed.data, ctx);
  } catch (e) {
    return { error: `Инструмент не сработал: ${e instanceof Error ? e.message.slice(0, 200) : e}. Скажи клиенту, что уточнишь у специалиста.` };
  }
}
