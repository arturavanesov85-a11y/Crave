// Справочники AI-менеджера: намерения (п. 4 ТЗ), приоритеты (п. 10), уровни негатива (п. 11).

export const INTENTS = {
  buy_stock: { label: 'Покупка из наличия', direction: 'sales' },
  buy_order: { label: 'Покупка под заказ', direction: 'sales' },
  sell: { label: 'Продажа автомобиля', direction: 'buyout' },
  trade_in: { label: 'Trade-in', direction: 'sales' },
  rental: { label: 'Прокат', direction: 'rental' },
  service: { label: 'Сервис', direction: 'service' },
  leasing: { label: 'Лизинг', direction: 'sales' },
  credit: { label: 'Кредит', direction: 'sales' },
  insurance: { label: 'Страхование', direction: 'sales' },
  general: { label: 'Общий вопрос', direction: null },
  complaint: { label: 'Жалоба, негатив', direction: null },
  partnership: { label: 'Сотрудничество', direction: null },
  off_topic: { label: 'Нецелевое', direction: null },
  spam: { label: 'Спам', direction: null },
} as const;
export type Intent = keyof typeof INTENTS;
export const INTENT_KEYS = Object.keys(INTENTS) as Intent[];

/** Отдел, куда уходит заявка. buyout — выкуп; в CRM пока ведётся в «Салоне». */
export const DEPARTMENTS = { sales: 'Отдел продаж', buyout: 'Выкуп автомобилей', rental: 'Прокат', service: 'Сервис', head: 'Руководитель' } as const;
export type Department = keyof typeof DEPARTMENTS;

/** Направление заявки в CRM (Lead.direction) по отделу. */
export const leadDirection = (d: Department | null): 'rental' | 'sales' | 'service' | null => (d === 'rental' ? 'rental' : d === 'service' ? 'service' : d === 'sales' || d === 'buyout' ? 'sales' : null);

export const PRIORITIES = { hot: 'Горячий', warm: 'Тёплый', cold: 'Холодный' } as const;
export type Priority = keyof typeof PRIORITIES;

export const ALERT_LEVELS = { low: 'Низкий', medium: 'Средний', high: 'Высокий', critical: 'Критический' } as const;
export type AlertLevel = keyof typeof ALERT_LEVELS;
/** Уровни, о которых сотрудника уведомляют немедленно. */
export const URGENT: AlertLevel[] = ['high', 'critical'];
