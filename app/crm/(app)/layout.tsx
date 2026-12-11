import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { can, roleLabel } from '@/lib/permissions';
import { logout } from '../actions';
import { Logo } from '@/components/site/Logo';
import { CrmNav, type NavEntry } from './CrmNav';
import { LEAD_PATHS, leadTabs, platformTabs, siteTabs, type Tab } from '@/lib/crm-sections';

export const dynamic = 'force-dynamic';
export const metadata = { title: { default: 'CRM', template: '%s — CRM CRAVE' }, robots: { index: false } };

export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [leads, platforms, sites] = [await leadTabs(user), platformTabs(user), siteTabs(user)];
  // Меню: «Сегодня», «Финансы», «Заявки» → направления (раскрывающиеся группы) → «Площадки», «Клиенты», «Настройки сайтов», «Настройки».
  // Разделы с вкладками ведут на первую доступную вкладку. Пункты без доступа не показываются, пустые группы тоже.
  const link = (href: string, label: string, show: boolean, count?: number, also?: string[]) => (show ? [{ href, label, count, also }] : []);
  const section = (label: string, tabs: Tab[], also: string[] = []) => link(tabs[0]?.href ?? '', label, tabs.length > 0, tabs.reduce((s, t) => s + (t.count ?? 0), 0), [...tabs.map((t) => t.href), ...also]);
  const nav: NavEntry[] = [
    ...link('/crm', 'Сегодня', can(user, 'rental.read') || can(user, 'rental.read.assigned')),
    ...link('/crm/finance', 'Финансы', can(user, 'finance.view')),
    ...section('Заявки', leads, LEAD_PATHS),
    {
      label: 'Прокат',
      items: [
        ...link('/crm/calendar', 'Календарь', can(user, 'rental.read')),
        ...link('/crm/orders', 'Заказы', can(user, 'rental.read') || can(user, 'rental.read.assigned')),
        ...link('/crm/vehicles', 'Автомобили', can(user, 'fleet.read')),
      ],
    },
    ...link('/crm/sales-cars', 'Авто в продаже', can(user, 'sales.catalog')),
    ...section('Площадки', platforms),
    ...link(can(user, 'ai.manage') ? '/crm/ai' : '/crm/ai/sandbox', 'AI-менеджер', can(user, 'ai.dialogs') || can(user, 'ai.manage'), undefined, ['/crm/ai', '/crm/ai/prompts', '/crm/ai/sandbox', '/crm/ai/kb', '/crm/ai/tests']),
    ...link('/crm/customers', 'Клиенты', can(user, 'customers.read')),
    ...section('Настройки сайтов', sites),
    ...link('/crm/journal', 'Журнал', can(user, 'records.delete') || can(user, 'users.manage')),
    ...link('/crm/settings', 'Настройки', can(user, 'settings.manage') || user.role === 'owner'),
  ].filter((e) => !('items' in e) || e.items.length > 0);

  return (
    <div className="crm">
      <aside className="crm-side">
        <Link href="/crm" style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '0 8px' }}>
          <Logo variant="crm" height={52} />
        </Link>
        <CrmNav nav={nav} />
        <div className="small" style={{ marginTop: 'auto', padding: '0 8px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <strong>{user.fullName}</strong>
          <span className="muted">{roleLabel(user.role)}</span>
          <form action={logout}><button className="btn btn-quiet btn-sm" type="submit" style={{ marginTop: 6 }}>Выйти</button></form>
          <a href="/" className="muted" style={{ marginTop: 6 }}>Открыть сайт →</a>
        </div>
      </aside>
      <main className="crm-main">{children}</main>
    </div>
  );
}
