// Настройки AI-менеджера: хранятся в таблице AiSetting (JSON по ключам), меняются из CRM без программирования.
// У каждого ключа есть схема и значения по умолчанию — пустая база работает сразу, в безопасном режиме.
import { z } from 'zod';
import { db } from '@/lib/db';
import { audit } from '@/lib/orders';

/** Каналы платформы. Новый канал — строка здесь и адаптер в lib/ai/channels. */
export const AI_CHANNELS = { tg: 'Telegram', ig: 'Instagram', avito: 'Авито', wa: 'WhatsApp', web: 'Чат сайта' } as const;
export type AiChannel = keyof typeof AI_CHANNELS;

/** Тип обращения внутри канала. */
export const AI_SUBTYPES = { direct: 'Личные сообщения', comment: 'Комментарии', button: 'Кнопка «Оставить заявку»', discussion: 'Обсуждения канала' } as const;
export type AiSubtype = keyof typeof AI_SUBTYPES;

/** Режимы работы (п. 15.2 ТЗ). */
export const AI_MODES = {
  auto: 'Полностью автоматический',
  approve: 'Ответ после подтверждения сотрудником',
  analyze: 'Только анализ и заявки',
  negative: 'Только уведомления о негативе',
  manual: 'Ручное управление',
  test: 'Тестовый режим',
} as const;
export type AiMode = keyof typeof AI_MODES;

const providerName = z.enum(['openai', 'yandex']);
export type ProviderName = z.infer<typeof providerName>;

const SCHEMAS = {
  /** Аварийная остановка всех автоматических ответов. */
  stop: z.object({ on: z.boolean(), by: z.string().nullable().optional(), at: z.string().nullable().optional(), reason: z.string().nullable().optional() }),
  /** Модели: основная, резервная (при сбое основной) и для анализа и эмбеддингов. */
  models: z.object({
    provider: providerName,
    fallback: providerName.nullable(),
    openai: z.object({ reply: z.string(), analyze: z.string(), embed: z.string() }),
    yandex: z.object({ reply: z.string(), analyze: z.string(), embed: z.string() }),
    temperature: z.number().min(0).max(1.5),
  }),
  /** Режим по каналу и типу обращения: «tg.direct» → approve. */
  modes: z.record(z.string(), z.enum(Object.keys(AI_MODES) as [AiMode, ...AiMode[]])),
  /** Ограничения расходов и частоты. */
  limits: z.object({
    dayKop: z.number().int().min(0), // расход в сутки, копейки; 0 — без ограничения
    monthKop: z.number().int().min(0),
    repliesPerConversationHour: z.number().int().min(1), // защита от зацикливания с другим ботом
    clientMessagesPerMinute: z.number().int().min(1), // защита от спама
  }),
  /** Паузы: склейка нескольких коротких сообщений клиента в одно. */
  timing: z.object({ debounceSec: z.number().min(0).max(120), typing: z.boolean() }),
  /** Цены моделей для учёта расходов: копейки за 1 млн токенов. */
  prices: z.record(z.string(), z.object({ inKop: z.number().min(0), outKop: z.number().min(0) })),
  /** Маршрутизация заявок по отделам: ответственный, срок реакции, кому слать уведомления (п. 9.4). */
  routing: z.record(z.string(), z.object({ assigneeId: z.string().nullable(), reactMinutes: z.number().int().min(1).max(7 * 24 * 60), notifyIds: z.array(z.string()) })),
  /** Ссылки каталога для меню бота и закреплённой публикации (п. 8.3). */
  links: z.object({ sales: z.string(), rental: z.string(), order: z.string(), service: z.string(), lead: z.string() }),
} as const;

export type AiSettings = { [K in keyof typeof SCHEMAS]: z.infer<(typeof SCHEMAS)[K]> };
export type AiSettingKey = keyof AiSettings;

export const AI_DEFAULTS: AiSettings = {
  stop: { on: false },
  models: {
    provider: 'openai',
    fallback: 'yandex',
    openai: { reply: 'gpt-6.2-sol', analyze: 'gpt-6-luna', embed: 'text-embedding-3-small' },
    yandex: { reply: 'yandexgpt/latest', analyze: 'yandexgpt-lite/latest', embed: 'text-search-doc/latest' },
    temperature: 0.6,
  },
  // До приёмки всё работает через подтверждение сотрудником (п. 21 ТЗ, этап 11).
  modes: {},
  limits: { dayKop: 100_000, monthKop: 2_000_000, repliesPerConversationHour: 20, clientMessagesPerMinute: 12 },
  timing: { debounceSec: 6, typing: true },
  // Цены с developers.openai.com на 11.12.2026 по курсу ~95 ₽/$; Яндекс — уточнить по тарифам AI Studio.
  prices: {
    'gpt-6.2-sol': { inKop: 19_000, outKop: 95_000 },
    'gpt-6-luna': { inKop: 950, outKop: 4_750 },
    'text-embedding-3-small': { inKop: 190, outKop: 0 },
  },
  routing: {
    sales: { assigneeId: null, reactMinutes: 30, notifyIds: [] },
    buyout: { assigneeId: null, reactMinutes: 60, notifyIds: [] },
    rental: { assigneeId: null, reactMinutes: 15, notifyIds: [] },
    service: { assigneeId: null, reactMinutes: 60, notifyIds: [] },
    head: { assigneeId: null, reactMinutes: 15, notifyIds: [] },
  },
  links: { sales: 'https://crave-auto.ru', rental: 'https://crave-rental.ru', order: 'https://crave-auto.ru', service: 'https://crave-service.ru', lead: '' },
};

/** Режим по умолчанию, если для канала и типа ничего не задано. */
export const DEFAULT_MODE: AiMode = 'approve';

export async function aiSetting<K extends AiSettingKey>(key: K): Promise<AiSettings[K]> {
  const row = await db.aiSetting.findUnique({ where: { key } });
  if (!row) return AI_DEFAULTS[key];
  try {
    const parsed = SCHEMAS[key].safeParse(JSON.parse(row.value));
    // Повреждённое или устаревшее значение — работаем по умолчанию, а не падаем.
    if (!parsed.success) return AI_DEFAULTS[key];
    // Новые поля появляются со значениями по умолчанию; режимы — только то, что задано явно.
    return (key === 'modes' ? parsed.data : { ...AI_DEFAULTS[key], ...parsed.data }) as AiSettings[K];
  } catch {
    return AI_DEFAULTS[key];
  }
}

export async function aiSettings(): Promise<AiSettings> {
  const keys = Object.keys(SCHEMAS) as AiSettingKey[];
  const values = await Promise.all(keys.map((k) => aiSetting(k)));
  return Object.fromEntries(keys.map((k, i) => [k, values[i]])) as AiSettings;
}

/** Сохранение с проверкой схемы и записью в журнал. */
export async function setAiSetting<K extends AiSettingKey>(key: K, value: AiSettings[K], actorId: string | null) {
  const parsed = SCHEMAS[key].parse(value);
  await db.aiSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(parsed), updatedBy: actorId }, update: { value: JSON.stringify(parsed), updatedBy: actorId } });
  await audit(db, actorId, `ai.settings.${key}`, 'ai', key, parsed);
}

/**
 * Режим для обращения. Порядок: аварийный стоп → перехват сотрудником → режим диалога → режим канала и типа → по умолчанию.
 * Возвращает 'manual', когда AI отвечать не должен.
 */
export function resolveMode(s: Pick<AiSettings, 'stop' | 'modes'>, channel: string, subtype: string, conv?: { mode?: string | null; handoffBy?: string | null } | null): AiMode {
  if (conv?.handoffBy) return 'manual';
  const own = conv?.mode && conv.mode in AI_MODES ? (conv.mode as AiMode) : null;
  const mode = own ?? s.modes[`${channel}.${subtype}`] ?? s.modes[channel] ?? DEFAULT_MODE;
  // Аварийный стоп выключает только отправку: анализ и заявки продолжают работать.
  if (s.stop.on && (mode === 'auto' || mode === 'approve' || mode === 'test')) return 'analyze';
  return mode;
}

/** Может ли AI сам отправить ответ клиенту в этом режиме. */
export const canSend = (m: AiMode) => m === 'auto';
/** Готовит ли AI черновик ответа (для подтверждения или для тестов). */
export const drafts = (m: AiMode) => m === 'auto' || m === 'approve' || m === 'test';
