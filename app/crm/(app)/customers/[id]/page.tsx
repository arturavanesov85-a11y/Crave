import Link from 'next/link';
import { ChannelTag } from '@/components/crm/ChannelTag';
import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { deleteRecordAction } from '@/app/crm/trash-actions';
import { CustomerFormFields } from '@/components/crm/CustomerFormFields';
import { CustomerDocs } from '@/components/crm/CustomerDocs';
import { db } from '@/lib/db';
import { fmtDate, fmtDateTime } from '@/lib/dates';
import { eligibility, experienceText, lowestRules } from '@/lib/customers';
import { ActionDialog, ActionForm } from '@/components/crm/ActionForm';
import { customerUpdateAction } from '../../../actions';

import { can, directionsOf, DIRECTION_LABEL } from '@/lib/permissions';
import { formatPhone, STATUS_LABEL } from '@/lib/orders';
import { summarize } from '@/lib/ledger';
import { rub } from '@/lib/money';

export const metadata = { title: 'Клиент' };

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser('customers.read');
  const dirs = directionsOf(user);
  const c = await db.customer.findUnique({
    where: { id: (await params).id },
    include: { directions: true, orders: { include: { vehicle: true, ledger: { select: { kind: true, amount: true } } }, orderBy: { pickupAt: 'desc' } }, leads: { orderBy: { createdAt: 'desc' } } },
  });
  if (!c) notFound();
  // Общая база клиентов не означает доступ ко всей истории по трём направлениям.
  if (!c.directions.some((d) => dirs.includes(d.direction as never))) redirect('/crm/no-access');
  const showRental = dirs.includes('rental') && can(user, 'rental.read');
  const leads = c.leads.filter((l) => dirs.includes(l.direction as never));
  // Машина ещё не выбрана — сверяем с самыми мягкими требованиями автопарка; в заказе проверяются требования машины.
  const rules = lowestRules(await db.vehicle.findMany({ where: { isPublished: true }, select: { minAge: true, minExperience: true } }));
  const el = eligibility(c, rules);
  const known = !!(await searchParams).known;

  return (
    <>
      <Link href="/crm/customers" className="small">← Клиенты</Link>
      <section className="card pad stack" style={{ gap: 12 }}>
        {known ? <p className="gold small" role="status">Клиент с этим телефоном уже был в базе другого направления — карточка дополнена, дубль не создан. Имя оставлено прежним.</p> : null}
        <div className="toolbar">
          <h1>{c.fullName}</h1>
          {c.isForeign ? <span className="tag">иностранный гражданин</span> : null}
          {el.issues.map((i) => <span key={i} className="tag warn">{i}</span>)}
          <div className="grow" />
          {can(user, 'customers.write') ? (
            <ActionDialog label="Редактировать" title="Карточка клиента" action={customerUpdateAction} submit="Сохранить" variant="primary" hidden={{ customerId: c.id }} keepValues>
              <CustomerFormFields customer={c} mine={dirs} />
            </ActionDialog>
          ) : null}
          {can(user, 'records.delete') && can(user, 'customers.write') ? <ActionForm action={deleteRecordAction} hidden={{ kind: 'customer', id: c.id }} submit="Удалить" variant="danger" confirm="Удалить клиента? Карточка пропадёт из CRM, копия останется в журнале. Заявки клиента сохранятся." /> : null}
        </div>
        <div className="facts-grid">
          <div><span className="k">Телефон</span>{c.phone ? <a href={`tel:+${c.phone}`}>{formatPhone(c.phone)}</a> : <span className="muted">не передан</span>}</div>
          <div><span className="k">Откуда пришёл</span><span><ChannelTag channel={c.channel ?? 'site'} />{c.avitoProfile ? <> · <a href={c.avitoProfile} target="_blank" rel="noreferrer">профиль на Авито</a></> : null}</span></div>
          <div><span className="k">E-mail</span><span>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '—'}</span></div>
          <div><span className="k">Возраст</span><span className={el.age != null && el.age < rules.minAge ? 'warn' : ''}>{el.age != null ? `${el.age} лет · ${fmtDate(c.birthDate)}` : '—'}</span></div>
          <div><span className="k">Водительский стаж</span><span className={el.exp != null && el.exp < rules.minExperience ? 'warn' : ''}>{experienceText(el.exp)}{c.drivingSince ? ` · с ${fmtDate(c.drivingSince)}` : ''}</span></div>
          <div><span className="k">Направления</span><span>{c.directions.map((d) => DIRECTION_LABEL[d.direction as keyof typeof DIRECTION_LABEL]).join(', ')}</span></div>
          <div><span className="k">Telegram-бот</span><span>{c.telegramChatId ? 'подключён — получает подтверждения и акты' : 'не подключён'}</span></div>
          <div><span className="k">В базе с</span><span>{fmtDate(c.createdAt)}{c.updatedAt ? ` · изменено ${fmtDate(c.updatedAt)}` : ''}</span></div>
        </div>
        {c.notes ? <p className="text-2" style={{ whiteSpace: 'pre-line' }}>{c.notes}</p> : null}
        {el.unknown.length && showRental ? <p className="muted small">Не заполнено: {el.unknown.join(', ')} — нужно для проверки требований к арендатору.</p> : null}
      </section>

      <CustomerDocs user={user} customerId={c.id} />

      {showRental ? (
        <section className="card pad stack">
          <h2>Аренда</h2>
          {c.orders.length ? (
            <ul className="list">
              {c.orders.map((o) => {
                const m = summarize(o.ledger);
                return <li key={o.id}><Link href={`/crm/orders/${o.id}`}>{o.number}</Link><span className="grow">{o.vehicle.title}</span><span className="small">{fmtDateTime(o.pickupAt)}</span><span className="tag">{STATUS_LABEL[o.status]}</span>{m.debt > 0 ? <span className="warn small">долг {rub(m.debt)}</span> : null}</li>;
              })}
            </ul>
          ) : <p className="muted">Заказов нет</p>}
        </section>
      ) : null}
      <section className="card pad stack">
        <h2>Обращения</h2>
        {leads.length ? <ul className="list">{leads.map((l) => <li key={l.id}><span className="small">{fmtDateTime(l.createdAt)}</span><span className="tag">{DIRECTION_LABEL[l.direction as keyof typeof DIRECTION_LABEL]}</span><span className="grow text-2">{l.message ?? '—'}</span></li>)}</ul> : <p className="muted">Нет</p>}
      </section>
    </>
  );
}
