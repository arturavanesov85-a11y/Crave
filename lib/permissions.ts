// Роли и разрешения. Проверяются на сервере в каждом действии и при выдаче файлов.
// Роль — шаблон прав. Владелец может задать сотруднику индивидуальный набор прав и направлений.

export type Direction = 'rental' | 'sales' | 'service';

export const PERMS = [
  'rental.read', // все заказы проката
  'rental.read.assigned', // только назначенные выдачи/возвраты
  'rental.write', // заявки, брони, изменение заказов
  'rental.inspect', // осмотры при выдаче и возврате
  'rental.edit', // полное редактирование заказа на любом этапе
  'price.approve', // индивидуальная цена аренды: применяется сразу и согласует запросы сотрудников
  'leads.rental',
  'leads.sales',
  'leads.service',
  'leads.analytics', // аналитика заявок по источникам (Авито, Telegram, сайт …)
  'customers.read',
  'customers.write', // редактирование карточки клиента своего направления
  'customer.docs.view',
  'fleet.read',
  'fleet.write',
  'vehicle.sensitive', // VIN и госномер
  'tariff.edit',
  'discount.apply',
  'payment.accept',
  'refund.issue',
  'deposit.withhold.request',
  'deposit.withhold.approve',
  'ledger.reverse',
  'finance.view',
  'finance.expenses',
  'finance.result',
  'export.run',
  'sales.catalog', // автомобили в продаже и тексты сайта автосалона
  'service.site', // услуги и тексты сайта сервиса
  'tg.app', // мини-приложение Telegram: раздел «Салон» (каталог машин, КП)
  'tg.rental', // мини-приложение Telegram: раздел «Прокат» (дела, выдачи, возвраты, брони)
  'tg.drafts', // мини-приложение: вкладка «Черновики» в «Салоне»
  'ai.dialogs', // AI-менеджер: диалоги, черновики, перехват, негатив
  'ai.manage', // AI-менеджер: настройки, инструкции, база знаний, аварийная остановка
  'records.delete', // удаление заявок, заказов и клиентов (копия остаётся в журнале)
  'users.manage', // сотрудники и их доступы (только владелец)
  'settings.manage',
] as const;
export type Perm = (typeof PERMS)[number];

/** Подписи прав для экрана «Сотрудники», по разделам. */
export const PERM_GROUPS: { title: string; perms: [Perm, string][] }[] = [
  { title: 'Прокат', perms: [['rental.read', 'Все заказы, календарь, «Сегодня»'], ['rental.read.assigned', 'Только назначенные выдачи и возвраты'], ['rental.write', 'Создание и изменение заказов, брони'], ['rental.edit', 'Полное редактирование заказа на любом этапе'], ['price.approve', 'Индивидуальная цена без согласования и согласование запросов'], ['rental.inspect', 'Осмотры при выдаче и возврате'], ['leads.rental', 'Заявки проката'], ['tg.rental', 'Приложение Telegram: «Прокат»']] },
  { title: 'Продажи и сервис', perms: [['leads.sales', 'Рабочая зона «Продажи»'], ['leads.service', 'Рабочая зона «Сервис»'], ['leads.analytics', 'Аналитика заявок: откуда приходят (все направления)'], ['sales.catalog', 'Авто в продаже и сайт автосалона'], ['service.site', 'Сайт сервиса: услуги и тексты'], ['tg.app', 'Приложение Telegram: «Салон»'], ['tg.drafts', 'Приложение Telegram: вкладка «Черновики»']] },
  { title: 'Клиенты', perms: [['customers.read', 'Просмотр клиентов'], ['customers.write', 'Редактирование клиентов'], ['customer.docs.view', 'Документы клиентов']] },
  { title: 'Автопарк', perms: [['fleet.read', 'Просмотр автомобилей'], ['fleet.write', 'Изменение автомобилей, блокировки, ТО'], ['vehicle.sensitive', 'VIN и госномер'], ['tariff.edit', 'Изменение тарифов']] },
  { title: 'Деньги', perms: [['payment.accept', 'Приём оплат и залогов'], ['refund.issue', 'Возвраты денег и залогов'], ['discount.apply', 'Скидки'], ['deposit.withhold.request', 'Запрос удержания из залога'], ['deposit.withhold.approve', 'Подтверждение удержаний'], ['ledger.reverse', 'Возврат (отмена) операций']] },
  { title: 'Финансы', perms: [['finance.view', 'Раздел «Финансы»'], ['finance.expenses', 'Расходы'], ['finance.result', 'Результат по автомобилям'], ['export.run', 'Экспорт']] },
  { title: 'AI-менеджер', perms: [['ai.dialogs', 'Диалоги AI: подтверждение ответов, перехват, негатив, песочница'], ['ai.manage', 'Настройки AI, инструкции, база знаний, аварийная остановка']] },
  { title: 'Администрирование', perms: [['records.delete', 'Удаление заявок, заказов и клиентов (копия — в журнале)'], ['settings.manage', 'Правила расчёта'], ['users.manage', 'Сотрудники и доступы']] },
];

const ROLES: Record<string, { label: string; directions: Direction[]; perms: Perm[] }> = {
  owner: { label: 'Владелец', directions: ['rental', 'sales', 'service'], perms: [...PERMS] },
  rental_head: {
    label: 'Руководитель проката',
    directions: ['rental'],
    perms: ['rental.read', 'rental.write', 'rental.inspect', 'rental.edit', 'price.approve', 'leads.rental', 'customers.read', 'customers.write', 'customer.docs.view', 'fleet.read', 'fleet.write', 'vehicle.sensitive', 'tariff.edit', 'discount.apply', 'payment.accept', 'refund.issue', 'deposit.withhold.request', 'deposit.withhold.approve', 'ledger.reverse', 'finance.view', 'export.run', 'tg.rental', 'records.delete'],
  },
  rental_manager: {
    label: 'Менеджер проката',
    directions: ['rental'],
    perms: ['rental.read', 'rental.write', 'rental.inspect', 'leads.rental', 'customers.read', 'customers.write', 'fleet.read', 'payment.accept', 'deposit.withhold.request', 'tg.rental'],
  },
  handover: {
    label: 'Сотрудник выдачи',
    directions: ['rental'],
    perms: ['rental.read.assigned', 'rental.inspect', 'fleet.read', 'deposit.withhold.request', 'tg.rental'],
  },
  finance: {
    label: 'Финансовый директор',
    directions: ['rental', 'sales', 'service'],
    perms: ['rental.read', 'customers.read', 'fleet.read', 'payment.accept', 'refund.issue', 'ledger.reverse', 'finance.view', 'finance.expenses', 'finance.result', 'export.run'],
  },
  sales_head: { label: 'Руководитель автосалона', directions: ['sales'], perms: ['leads.sales', 'customers.read', 'customers.write', 'customer.docs.view', 'sales.catalog', 'tg.app', 'tg.drafts', 'records.delete'] },
  sales_staff: { label: 'Сотрудник автосалона', directions: ['sales'], perms: ['leads.sales', 'customers.read', 'customers.write', 'sales.catalog', 'tg.app'] },
  service_staff: { label: 'Сотрудник сервиса', directions: ['service'], perms: ['leads.service', 'customers.read', 'customers.write', 'service.site'] },
  tech_admin: { label: 'Технический администратор', directions: [], perms: ['settings.manage', 'fleet.read'] },
};

export const ROLE_CODES = Object.keys(ROLES);
export const DIRECTIONS: Direction[] = ['rental', 'sales', 'service'];

/** Права и направления пользователя. Если заданы индивидуально — берутся они, иначе — шаблон роли. */
export type SessionUser = { id: string; email: string; fullName: string; role: string; perms?: Perm[] | null; directions?: Direction[] | null };

export function roleLabel(role: string) {
  return ROLES[role]?.label ?? role;
}

export function roleDefaults(role: string): { perms: Perm[]; directions: Direction[] } {
  return { perms: [...(ROLES[role]?.perms ?? [])], directions: [...(ROLES[role]?.directions ?? [])] };
}

export function permsOf(user: SessionUser): Perm[] {
  // Владелец всегда имеет все права — его нельзя случайно лишить доступа.
  if (user.role === 'owner') return [...PERMS];
  return user.perms ?? ROLES[user.role]?.perms ?? [];
}

export function can(user: SessionUser | null | undefined, perm: Perm): boolean {
  if (!user) return false;
  return permsOf(user).includes(perm);
}

export function directionsOf(user: SessionUser): Direction[] {
  if (user.role === 'owner') return [...DIRECTIONS];
  return user.directions ?? ROLES[user.role]?.directions ?? [];
}

/** Какие машины сотрудник может выгружать: прокат — у кого право менять автопарк, салон — у кого «Авто в продаже». */
export function yandexAccess(user: SessionUser): 'all' | 'rental' | 'sale' | null {
  const rental = can(user, 'fleet.write'), sale = can(user, 'sales.catalog');
  return rental && sale ? 'all' : rental ? 'rental' : sale ? 'sale' : null;
}

/** Первая доступная страница CRM для сотрудника. */
export function homePath(user: SessionUser): string {
  if (can(user, 'rental.read') || can(user, 'rental.read.assigned')) return '/crm';
  if (can(user, 'leads.sales')) return '/crm/sales';
  if (can(user, 'leads.service')) return '/crm/service-desk';
  if (can(user, 'leads.rental')) return '/crm/leads';
  if (can(user, 'leads.analytics')) return '/crm/leads/sources';
  if (can(user, 'sales.catalog')) return '/crm/sales-cars';
  if (can(user, 'service.site')) return '/crm/service-site';
  if (can(user, 'fleet.read')) return '/crm/vehicles';
  if (can(user, 'finance.view')) return '/crm/finance';
  return '/crm/settings';
}

export const DIRECTION_LABEL: Record<Direction, string> = { rental: 'Прокат', sales: 'Автосалон', service: 'Сервис' };

export class Forbidden extends Error {
  constructor(msg = 'Недостаточно прав') {
    super(msg);
  }
}
