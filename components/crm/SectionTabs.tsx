// Вкладки внутри раздела CRM: «Заявки · Прокат / Салон / Сервис», «Площадки · Авито / Яндекс» и т. п.
import Link from 'next/link';
import type { Tab } from '@/lib/crm-sections';

export function TabsNav({ tabs, current, label }: { tabs: Tab[]; current: string; label: string }) {
  if (tabs.length < 2) return null;
  return (
    <nav className="seg" aria-label={label}>
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === current ? 'page' : undefined}>
          {t.label}
          {t.count ? <span className="count" style={{ marginLeft: 6 }}>{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

export function SectionTabs({ title, tabs, current, children }: { title: string; tabs: Tab[]; current: string; children?: React.ReactNode }) {
  return (
    <div className="toolbar">
      <h1>{title}</h1>
      <TabsNav tabs={tabs} current={current} label={title} />
      {children ? <><div className="grow" />{children}</> : null}
    </div>
  );
}
