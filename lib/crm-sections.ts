// Разделы CRM с вкладками: «Заявки», «Площадки», «Настройки сайтов».
// Меню ведёт на первую доступную вкладку, а вкладки показываются только те, к которым есть доступ.
import { db } from './db';
import { can, directionsOf, yandexAccess, type SessionUser } from './permissions';

export type Tab = { href: string; label: string; count?: number };

/** Новые заявки по направлениям — для счётчиков в меню и на вкладках. */
export async function newLeadCounts() {
  const [rental, sales, service] = await Promise.all(
    (['rental', 'sales', 'service'] as const).map((d) => db.lead.count({ where: d === 'rental' ? { direction: d, OR: [{ status: 'new' }, { status: 'in_progress', kind: 'avito_message', viewedAt: null }] } : { direction: d, viewedAt: null, status: { in: ['new', 'in_progress'] } } })),
  );
  return { rental, sales, service };
}

export async function leadTabs(user: SessionUser): Promise<Tab[]> {
  const n = await newLeadCounts();
  return [
    ...(can(user, 'leads.rental') && directionsOf(user).includes('rental') ? [{ href: '/crm/leads', label: 'Прокат', count: n.rental }] : []),
    ...(can(user, 'leads.sales') ? [{ href: '/crm/sales', label: 'Салон', count: n.sales }] : []),
    ...(can(user, 'leads.service') ? [{ href: '/crm/service-desk', label: 'Сервис', count: n.service }] : []),
    ...(can(user, 'leads.analytics') ? [{ href: '/crm/leads/sources', label: 'Источники' }] : []),
  ];
}

export const platformTabs = (user: SessionUser): Tab[] => (yandexAccess(user)
  ? [{ href: '/crm/avito', label: 'Авито' }, ...(can(user, 'sales.catalog') ? [{ href: '/crm/autoru', label: 'Авто.ру' }] : []), { href: '/crm/yandex', label: 'Яндекс' }]
  : []);

export const siteTabs = (user: SessionUser): Tab[] => [
  ...(can(user, 'sales.catalog') ? [{ href: '/crm/sales-site', label: 'Сайт салона' }] : []),
  ...(can(user, 'service.site') ? [{ href: '/crm/service-site', label: 'Сайт сервиса' }] : []),
];

/** Страницы заявок, открытые из списка, тоже относятся к разделу «Заявки». */
export const LEAD_PATHS = ['/crm/leads', '/crm/sales', '/crm/service-desk', '/crm/requests'];

export const aiTabs = (user: SessionUser): Tab[] => [
  // Обзор и настройки — только с правом «Настройки AI».
  ...(can(user, 'ai.manage') ? [{ href: '/crm/ai', label: 'Обзор и настройки' }] : []),
  ...(can(user, 'ai.manage') ? [{ href: '/crm/ai/prompts', label: 'Инструкции' }, { href: '/crm/ai/kb', label: 'База знаний' }] : []),
  // Песочница — для тестов: открыта и с правом «Диалоги AI», каждый видит только свои тесты.
  ...(can(user, 'ai.dialogs') || can(user, 'ai.manage') ? [{ href: '/crm/ai/sandbox', label: 'Песочница' }] : []),
  ...(can(user, 'ai.manage') ? [{ href: '/crm/ai/tests', label: 'Все тесты' }] : []),
];
