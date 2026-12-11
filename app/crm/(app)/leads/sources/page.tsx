// Аналитика заявок по источникам: откуда приходят клиенты, сколько доходит до сделки. Отдельное право «leads.analytics».
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { startOfLocalDay } from '@/lib/dates';
import { CHANNELS, CHANNEL_LIST } from '@/lib/channels';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { leadTabs } from '@/lib/crm-sections';

export const metadata = { title: 'Источники заявок' };

const PERIODS = [['7', '7 дней'], ['30', '30 дней'], ['90', '90 дней'], ['365', 'Год']] as const;
const DIRS = [['', 'Все направления'], ['rental', 'Прокат'], ['sales', 'Салон'], ['service', 'Сервис']] as const;
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
/** Месяц по Москве: «2026-12». */
const monthKey = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 7);

export default async function Sources({ searchParams }: { searchParams: Promise<{ days?: string; dir?: string }> }) {
  const user = await requireUser('leads.analytics');
  const sp = await searchParams;
  const days = PERIODS.some(([d]) => d === sp.days) ? Number(sp.days) : 30;
  const dir = DIRS.some(([d]) => d && d === sp.dir) ? sp.dir! : '';
  const from = startOfLocalDay(new Date(Date.now() - (days - 1) * 86400_000));
  const sixMonths = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 5, 1) - 3 * 3600_000);
  const where = { ...(dir ? { direction: dir } : {}) };

  const [rows, monthly, tabs] = await Promise.all([
    db.lead.groupBy({ by: ['channel', 'status'], where: { ...where, createdAt: { gte: from } }, _count: { _all: true } }),
    db.lead.findMany({ where: { ...where, createdAt: { gte: sixMonths } }, select: { channel: true, createdAt: true } }),
    leadTabs(user),
  ]);

  type Stat = { total: number; won: number; open: number; lost: number; spam: number };
  const stats = new Map<string, Stat>();
  for (const r of rows) {
    const s = stats.get(r.channel) ?? { total: 0, won: 0, open: 0, lost: 0, spam: 0 };
    const n = r._count._all;
    s.total += n;
    if (r.status === 'converted') s.won += n;
    else if (r.status === 'spam') s.spam += n;
    else if (r.status === 'rejected') s.lost += n;
    else s.open += n;
    stats.set(r.channel, s);
  }
  const all = [...stats.values()].reduce((a, s) => ({ total: a.total + s.total, won: a.won + s.won, open: a.open + s.open, lost: a.lost + s.lost, spam: a.spam + s.spam }), { total: 0, won: 0, open: 0, lost: 0, spam: 0 });
  const max = Math.max(1, ...[...stats.values()].map((s) => s.total));
  const list = [...CHANNEL_LIST.map((c) => c.key), ...[...stats.keys()].filter((k) => !(k in CHANNELS))];
  const top = [...stats.entries()].sort((a, b) => b[1].total - a[1].total)[0];

  // По месяцам: последние 6 месяцев, только источники, из которых были заявки.
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 5 + i, 15));
    return { key: d.toISOString().slice(0, 7), label: `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}` };
  });
  const grid = new Map<string, Map<string, number>>();
  for (const l of monthly) {
    const m = grid.get(l.channel) ?? new Map<string, number>();
    m.set(monthKey(l.createdAt), (m.get(monthKey(l.createdAt)) ?? 0) + 1);
    grid.set(l.channel, m);
  }
  const monthChannels = list.filter((k) => grid.has(k));

  const href = (p: { days?: string; dir?: string }) => {
    const q = new URLSearchParams({ days: p.days ?? String(days), ...((p.dir ?? dir) ? { dir: p.dir ?? dir } : {}) });
    return `/crm/leads/sources?${q}`;
  };
  const label = (k: string) => CHANNELS[k]?.label ?? k;

  return (
    <>
      <SectionTabs title="Заявки" tabs={tabs} current="/crm/leads/sources" />
      <nav className="wrap-row" style={{ gap: 8 }}>
        {PERIODS.map(([d, l]) => <Link key={d} className={`chip${String(days) === d ? ' on' : ''}`} href={href({ days: d })}>{l}</Link>)}
        <span style={{ width: 12 }} />
        {DIRS.map(([d, l]) => <Link key={l} className={`chip${dir === d ? ' on' : ''}`} href={href({ dir: d })}>{l}</Link>)}
      </nav>

      <div className="kpis">
        <div className="card kpi"><span className="muted small">Заявок</span><b>{all.total}</b></div>
        <div className="card kpi"><span className="muted small">Дошли до сделки или заказа</span><b className={all.won ? 'gold' : ''}>{all.won} · {pct(all.won, all.total - all.spam)}</b></div>
        <div className="card kpi"><span className="muted small">В работе</span><b>{all.open}</b></div>
        <div className="card kpi"><span className="muted small">Главный источник</span><b>{top ? `${label(top[0])} · ${pct(top[1].total, all.total)}` : '—'}</b></div>
      </div>

      <section className="card pad stack">
        <h2>Откуда приходят заявки</h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr><th>Источник</th><th style={{ width: '32%' }}>Заявок</th><th>В работе</th><th>Сделка, заказ</th><th>Отказ</th><th>Спам</th><th title="Сделки и заказы от заявок без спама">Конверсия</th></tr>
            </thead>
            <tbody>
              {list.map((k) => {
                const s = stats.get(k);
                const color = CHANNELS[k]?.color ?? 'var(--text-2)';
                return (
                  <tr key={k} style={s ? undefined : { opacity: 0.45 }}>
                    <td><span style={{ color, fontWeight: 600 }}>{label(k)}</span></td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ display: 'inline-block', height: 10, borderRadius: 5, background: color, width: `${((s?.total ?? 0) / max) * 100}%`, minWidth: s ? 4 : 0 }} />
                        <span>{s?.total ?? 0}{s ? <span className="muted small"> · {pct(s.total, all.total)}</span> : null}</span>
                      </div>
                    </td>
                    <td>{s?.open ?? 0}</td>
                    <td className={s?.won ? 'gold' : ''}>{s?.won ?? 0}</td>
                    <td>{s?.lost ?? 0}</td>
                    <td className="muted">{s?.spam ?? 0}</td>
                    <td><strong>{s ? pct(s.won, s.total - s.spam) : '—'}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">Источник заявки ставится автоматически (сайт, Авито, Яндекс, AI-менеджер в Telegram и Instagram). Заявки по звонку, из WhatsApp и Max сотрудник отмечает сам, создавая заявку вручную. «Сделка, заказ» — заявка проката с созданным заказом или закрытая успешно сделка салона и сервиса.</p>
      </section>

      {monthChannels.length ? (
        <section className="card pad stack">
          <h2>По месяцам</h2>
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead><tr><th>Источник</th>{months.map((m) => <th key={m.key}>{m.label}</th>)}</tr></thead>
              <tbody>
                {monthChannels.map((k) => (
                  <tr key={k}><td style={{ color: CHANNELS[k]?.color }}>{label(k)}</td>{months.map((m) => <td key={m.key}>{grid.get(k)?.get(m.key) ?? <span className="muted">0</span>}</td>)}</tr>
                ))}
                <tr><td><strong>Всего</strong></td>{months.map((m) => <td key={m.key}><strong>{monthChannels.reduce((a, k) => a + (grid.get(k)?.get(m.key) ?? 0), 0)}</strong></td>)}</tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );
}
