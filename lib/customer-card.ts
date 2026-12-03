// Карточка клиента: создание из CRM и галочки направлений (автосалон, прокат, сервис).
import { db } from './db';
import { audit } from './orders';
import { DIRECTIONS, directionsOf, DIRECTION_LABEL, Forbidden, type Direction, type SessionUser } from './permissions';

export type CustomerFields = { fullName: string; phone: string | null; email: string | null; birthDate: Date | null; drivingSince: Date | null; isForeign: boolean; notes: string | null };

/**
 * Какие направления останутся у клиента. Отметить можно любое (передать клиента коллегам),
 * снять — только своё; сотрудник не может снять все свои направления, иначе потеряет доступ к карточке.
 */
export function nextDirections(user: SessionUser, current: string[], ticked: string[]): Direction[] {
  const mine = directionsOf(user);
  const next = DIRECTIONS.filter((d) => ticked.includes(d) || (current.includes(d) && !mine.includes(d)));
  if (!next.length) throw new Error('Отметьте хотя бы одно направление: автосалон, прокат или сервис');
  if (!next.some((d) => mine.includes(d))) throw new Error(`Оставьте своё направление (${mine.map((d) => DIRECTION_LABEL[d]).join(', ')}) — иначе карточка станет вам недоступна`);
  return next;
}

/** Новый клиент. Если телефон уже есть у клиента другого направления — карточка не дублируется, а дополняется. */
export async function createCustomer(user: SessionUser, f: CustomerFields & { phone: string }, ticked: string[]) {
  const dirs = nextDirections(user, [], ticked);
  const old = await db.customer.findUnique({ where: { phone: f.phone }, include: { directions: true } });
  if (old?.directions.some((d) => directionsOf(user).includes(d.direction as Direction))) throw new Error(`Клиент с таким телефоном уже есть в базе: ${old.fullName}`);
  return db.$transaction(async (tx) => {
    const c = old
      // Заполненные коллегами поля не меняем — дописываем только пустые.
      ? await tx.customer.update({ where: { id: old.id }, data: { email: old.email ?? f.email, birthDate: old.birthDate ?? f.birthDate, drivingSince: old.drivingSince ?? f.drivingSince, isForeign: old.isForeign || f.isForeign, notes: [old.notes, f.notes].filter(Boolean).join('\n') || null, updatedAt: new Date() } })
      : await tx.customer.create({ data: { ...f, channel: 'crm' } });
    for (const direction of dirs) await tx.customerDirection.upsert({ where: { customerId_direction: { customerId: c.id, direction } }, update: {}, create: { customerId: c.id, direction } });
    await audit(tx, user.id, old ? 'customer.update' : 'customer.create', 'customer', c.id, { directions: dirs });
    return { id: c.id, existed: !!old };
  });
}

export async function updateCustomer(user: SessionUser, id: string, f: CustomerFields, ticked: string[]) {
  const c = await db.customer.findUnique({ where: { id }, include: { directions: true, _count: { select: { orders: true } } } });
  if (!c) throw new Error('Клиент не найден');
  const current = c.directions.map((d) => d.direction);
  // Редактировать можно только клиентов своего направления.
  if (!current.some((d) => directionsOf(user).includes(d as Direction))) throw new Forbidden();
  if (!f.phone && c.phone) throw new Error('Проверьте телефон: нужен российский номер из 11 цифр');
  if (f.phone && f.phone !== c.phone && (await db.customer.findUnique({ where: { phone: f.phone } }))) throw new Error('Клиент с таким телефоном уже есть в базе');
  const next = nextDirections(user, current, ticked);
  const removed = current.filter((d) => !next.includes(d as Direction)), added = next.filter((d) => !current.includes(d));
  if (removed.includes('rental') && c._count.orders) throw new Error('У клиента есть заказы проката — направление «Прокат» снять нельзя');
  if (removed.includes('sales') && (await db.saleDeal.count({ where: { customerId: id } }))) throw new Error('У клиента есть бронь или покупка в автосалоне — направление «Автосалон» снять нельзя');

  const changed: string[] = (Object.keys(f) as (keyof CustomerFields)[]).filter((k) => String(f[k] ?? '') !== String(c[k] ?? ''));
  if (removed.length || added.length) changed.push('directions');
  if (!changed.length) return false;
  await db.$transaction(async (tx) => {
    await tx.customer.update({ where: { id }, data: { ...f, updatedAt: new Date() } });
    if (removed.length) await tx.customerDirection.deleteMany({ where: { customerId: id, direction: { in: removed } } });
    for (const direction of added) await tx.customerDirection.create({ data: { customerId: id, direction } });
    // В журнал — только какие поля изменены, без самих персональных данных.
    await audit(tx, user.id, 'customer.update', 'customer', id, { fields: changed, ...(added.length || removed.length ? { added, removed } : {}) });
  });
  return true;
}
