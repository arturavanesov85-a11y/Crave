import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { fmtDate } from '@/lib/dates';
import { can, directionsOf, DIRECTION_LABEL } from '@/lib/permissions';
import { customerSearch } from '@/lib/customers';
import { ActionDialog, ActionForm } from '@/components/crm/ActionForm';
import { CustomerFormFields } from '@/components/crm/CustomerFormFields';
import { customerCreateAction } from '../../actions';
import { deleteRecordAction } from '../../trash-actions';
import { formatPhone } from '@/lib/orders';

export const metadata = { title: 'Клиенты' };

export default async function Customers({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser('customers.read');
  const dirs = directionsOf(user);
  const q = ((await searchParams).q ?? '').trim();
  const isOwner = user.role === 'owner';
  // Сотрудник видит только клиентов своих направлений.
  const customers = await db.customer.findMany({
    where: { directions: { some: { direction: { in: dirs } } }, ...customerSearch(q) },
    include: { directions: true, _count: { select: { orders: true, leads: true } } },
    orderBy: { createdAt: 'desc' },
    take: 300,
  });
  return (
    <>
      <div className="toolbar">
        <h1>Клиенты</h1>
        <div className="grow" />
        <form className="wrap-row" style={{ gap: 8 }}>
          <input className="input" name="q" defaultValue={q} placeholder="Имя или телефон" style={{ minHeight: 38, width: 240 }} />
          <button className="btn btn-quiet btn-sm" type="submit">Найти</button>
        </form>
        {isOwner ? <a className="btn btn-quiet btn-sm" href={`/api/export/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`} download>Выгрузить в Excel</a> : null}
        {can(user, 'customers.write') ? <ActionDialog label="Добавить клиента" title="Новый клиент" action={customerCreateAction} submit="Добавить" variant="primary" keepValues><CustomerFormFields mine={dirs} /></ActionDialog> : null}
      </div>
      <div className="table-box">
        <table className="table">
          <thead><tr><th>Клиент</th><th>Телефон</th><th>Направления</th><th className="num">Заказы</th><th>С нами с</th>{isOwner ? <th /> : null}</tr></thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c.id}>
                <td><Link href={`/crm/customers/${c.id}`} style={{ fontWeight: 600 }}>{c.fullName}</Link></td>
                <td>{formatPhone(c.phone)}</td>
                <td className="small">{c.directions.map((d) => DIRECTION_LABEL[d.direction as keyof typeof DIRECTION_LABEL]).join(', ')}</td>
                <td className="num">{dirs.includes('rental') ? c._count.orders : '—'}</td>
                <td className="small">{fmtDate(c.createdAt)}</td>
                {isOwner ? <td><ActionForm action={deleteRecordAction} hidden={{ kind: 'customer', id: c.id, stay: '1' }} submit="Удалить" variant="danger" confirm={`Удалить клиента «${c.fullName}»? Карточка пропадёт из CRM, копия останется в журнале. Заявки клиента сохранятся.`} /></td> : null}
              </tr>
            ))}
          </tbody>
        </table>
        {!customers.length ? <p className="muted pad">Клиентов не найдено.</p> : null}
      </div>
    </>
  );
}
