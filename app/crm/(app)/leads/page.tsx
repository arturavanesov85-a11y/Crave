import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ChannelTag } from '@/components/crm/ChannelTag';
import { ChannelFilter } from '@/components/crm/ChannelFilter';
import { requireUser } from '@/lib/auth';
import { deleteRecordAction } from '@/app/crm/trash-actions';
import { db, json } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { can, homePath, type Direction } from '@/lib/permissions';
import { formatPhone } from '@/lib/orders';
import { usersById } from '@/lib/crm-data';
import { ActionForm } from '@/components/crm/ActionForm';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { leadTabs } from '@/lib/crm-sections';
import { leadAction } from '../../actions';
import { LeadAssign, assignableStaff } from '@/components/crm/LeadAssign';

export const metadata = { title: 'Заявки' };

const STATUS: Record<string, string> = { new: 'Новая', in_progress: 'В работе', converted: 'Заказ создан', rejected: 'Отклонена', spam: 'Спам' };
const KIND: Record<string, string> = { booking_request: 'Бронирование', callback: 'Обратный звонок', purchase: 'Покупка', service_request: 'Запись в сервис', custom_order: 'Авто под заказ', avito_message: 'Сообщение с Авито' };

export default async function Leads({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser(['leads.rental', 'leads.sales', 'leads.service']);
  const sp = await searchParams;
  // Заявки автосалона и сервиса ведутся в своих рабочих зонах.
  if (sp.dir === 'sales') redirect('/crm/sales');
  if (sp.dir === 'service') redirect('/crm/service-desk');
  if (!can(user, 'leads.rental')) redirect(homePath(user));
  const dir: Direction = 'rental';
  const status = sp.status ?? 'open';
  const ch = sp.ch ?? '';
  const base = { direction: dir, ...(status === 'open' ? { status: { in: ['new', 'in_progress'] } } : status === 'all' ? {} : { status }) };
  const [leads, users, tabs, byChannel] = await Promise.all([
    db.lead.findMany({ where: { ...base, ...(ch ? { channel: ch } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 }),
    usersById(),
    leadTabs(user),
    db.lead.groupBy({ by: ['channel'], where: base, _count: { _all: true } }),
  ]);
  const href = (p: { status?: string; ch?: string }) => {
    const q = new URLSearchParams({ dir, status: p.status ?? status, ...((p.ch ?? ch) ? { ch: p.ch ?? ch } : {}) });
    return `/crm/leads?${q}`;
  };
  const now = Date.now();
  const assignable = await assignableStaff(dir);

  return (
    <>
      <SectionTabs title="Заявки" tabs={tabs} current="/crm/leads" />
      <nav className="wrap-row" style={{ gap: 8 }}>
        {[['open', 'Открытые'], ['converted', 'С заказом'], ['rejected', 'Отклонённые'], ['spam', 'Спам'], ['all', 'Все']].map(([k, l]) => <Link key={k} className={`chip${status === k ? ' on' : ''}`} href={href({ status: k })}>{l}</Link>)}
      </nav>
      <ChannelFilter counts={Object.fromEntries(byChannel.map((g) => [g.channel, g._count._all]))} current={ch} href={(c) => href({ ch: c })} />
      {dir !== 'rental' ? <div className="notice">Модуль {dir === 'sales' ? 'продаж автомобилей' : 'автосервиса'} в первой версии содержит только входящие обращения. Сделки, заказ-наряды и расписание появятся на следующих этапах.</div> : null}
      <div className="stack" style={{ gap: 10 }}>
        {leads.map((l) => {
          const payload = json<Record<string, unknown>>(l.payload, {});
          const utm = json<Record<string, string>>(l.utm, {});
          const stale = l.status === 'new' && !l.assigneeId && now - l.createdAt.getTime() > 15 * 60000;
          return (
            <article key={l.id} className="card pad wrap-row" style={{ alignItems: 'flex-start', gap: '10px 20px' }}>
              <div style={{ flex: '2 1 280px' }} className="stack">
                <div className="wrap-row" style={{ gap: 8 }}>
                  <strong>{l.name}</strong>
                  {l.phone ? <a href={`tel:+${l.phone}`}>{formatPhone(l.phone)}</a> : null} <ChannelTag channel={l.channel} />
                  <span className={`tag ${l.status === 'new' ? 'gold' : ''}`}>{STATUS[l.status]}</span>
                  {stale ? <span className="tag warn">без ответственного более 15 мин</span> : null}
                </div>
                <span className="text-2 small">{KIND[l.kind] ?? l.kind} · {fmtDateTime(l.createdAt)} · сайт: {l.site}{Object.keys(utm).length ? ` · ${Object.entries(utm).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}</span>
                {payload.vehicle ? <span className="small">{String(payload.vehicle)}</span> : null}
                {payload.car ? <span className="small">Автомобиль: {String(payload.car)}</span> : null}
                {l.message ? <span className="small">«{l.message}»</span> : null}
                {['new', 'in_progress'].includes(l.status) ? (
                  <div className="row small" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', maxWidth: 460 }}><span className="muted">Ответственный:</span><LeadAssign lead={l} user={user} staff={assignable} /></div>
                ) : (
                  <span className="muted small">Ответственный: {l.assigneeId ? users.get(l.assigneeId)?.fullName : 'не назначен'}</span>
                )}
              </div>
              <div className="wrap-row" style={{ flex: '1 1 260px', justifyContent: 'flex-end' }}>
                {payload.avitoChatId ? <Link className="btn btn-sm btn-ghost" href={`/crm/leads/${l.id}`}>{l.viewedAt ? 'Переписка' : 'Переписка · новое'}</Link> : null}
                {l.orderId ? <Link className="btn btn-sm btn-primary" href={`/crm/orders/${l.orderId}`}>Открыть заказ</Link> : null}
                {!l.orderId && dir === 'rental' && can(user, 'rental.write') ? <Link className="btn btn-sm btn-primary" href={`/crm/orders/new?lead=${l.id}`}>Создать заказ</Link> : null}
                {l.status === 'new' ? <ActionForm action={leadAction} hidden={{ leadId: l.id, status: 'in_progress' }} submit="Взять в работу" variant="ghost" /> : null}
                {dir !== 'rental' && l.status === 'in_progress' ? <ActionForm action={leadAction} hidden={{ leadId: l.id, status: 'converted' }} submit="Обработана" variant="ghost" /> : null}
                {['new', 'in_progress'].includes(l.status) && !l.orderId ? <ActionForm action={leadAction} hidden={{ leadId: l.id, status: 'rejected' }} submit="Отклонить" variant="quiet" /> : null}
                {l.status === 'new' && !l.orderId ? <ActionForm action={leadAction} hidden={{ leadId: l.id, status: 'spam' }} submit="Спам" variant="quiet" /> : null}
                {can(user, 'records.delete') ? <ActionForm action={deleteRecordAction} hidden={{ kind: 'lead', id: l.id, stay: '1' }} submit="Удалить" variant="danger" confirm="Удалить заявку? Она пропадёт из списков, копия останется в журнале." /> : null}
              </div>
            </article>
          );
        })}
        {!leads.length ? <div className="empty">Заявок нет</div> : null}
      </div>
    </>
  );
}
