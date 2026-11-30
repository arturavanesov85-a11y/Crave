// Изменение заказа проката: полное редактирование (право rental.edit) и индивидуальная цена.
// Пересчёт идёт по снимку тарифа заказа; если машину меняют — по тарифу новой машины.
// Если начисления по заказу уже проведены, разница проводится отдельной строкой «Изменение заказа».
import type { Prisma } from '@prisma/client';
import { findConflict, orderOccupancy, withBookingLock, BookingConflict } from './booking';
import { db, json } from './db';
import { addMinutes, fmtDateTime } from './dates';
import { post } from './ledger';
import { audit, event, type QuoteOk, type Terms } from './orders';
import { can, Forbidden, type SessionUser } from './permissions';
import { quote, type ServiceSelection } from './pricing';
import { activeTariff, loadExtras, loadSettings } from './rules';

type Tx = Prisma.TransactionClient;
type Rate = { amount: number; reason: string } | null;

const rub = (k: number) => `${(k / 100).toLocaleString('ru-RU')} ₽`;
const CHARGED = ['confirmed', 'issued', 'returned', 'closed'];

/** Индивидуальная ставка, записанная в расчёте заказа (null — цена по тарифу). */
export function currentRate(q: QuoteOk): Rate {
  return q.customRate ? { amount: q.hours ? q.hourlyRate ?? 0 : q.dailyRate, reason: q.rateReason ?? '' } : null;
}

async function recalc(tx: Tx, user: SessionUser, id: string, next: { vehicleId?: string; pickupAt?: Date; returnAt?: Date; rate?: Rate }, note: string) {
  const o = await tx.rentalOrder.findUniqueOrThrow({ where: { id } });
  const old = json<QuoteOk>(o.quoteSnapshot, null as never);
  let terms = json<Terms>(o.termsSnapshot, null as never);
  const vehicleId = next.vehicleId ?? o.vehicleId;
  const pickupAt = next.pickupAt ?? o.pickupAt;
  const returnAt = next.returnAt ?? o.returnAt;
  const rate = next.rate === undefined ? currentRate(old) : next.rate;

  if (vehicleId !== o.vehicleId) {
    const [tariff, settings] = await Promise.all([activeTariff(vehicleId), loadSettings()]);
    if (!tariff) throw new Error('У выбранного автомобиля не задан тариф');
    const { id: tariffId, ...t } = tariff;
    terms = { tariffId, tariff: t, graceMinutes: settings.rules.graceMinutes, prepBufferMinutes: settings.prepBufferMinutes, assumptions: settings.rules.assumptions, capturedAt: new Date().toISOString() };
  }
  const q = quote({
    pickupAt, returnAt, tariff: terms.tariff,
    rules: { graceMinutes: terms.graceMinutes, minDays: 1, prepayment: null, assumptions: terms.assumptions },
    services: json<ServiceSelection[]>(o.services, []), extras: await loadExtras(),
    discount: old.discount ? { amount: old.discount, reason: old.discountReason ?? '' } : null,
    rate,
  });
  if (!q.ok) throw new Error(q.error);

  // Бронь машины переезжает вместе с заказом (если она ещё действует).
  const occ = await orderOccupancy(tx, id);
  if (occ && (vehicleId !== o.vehicleId || +pickupAt !== +o.pickupAt || +returnAt !== +o.returnAt)) {
    const blockedUntil = addMinutes(returnAt, terms.prepBufferMinutes);
    const c = await findConflict(tx, vehicleId, pickupAt, blockedUntil, terms.prepBufferMinutes, [occ.id]);
    if (c) throw new BookingConflict(c);
    await tx.occupancy.update({ where: { id: occ.id }, data: { vehicleId, startsAt: pickupAt, endsAt: returnAt, blockedUntil } });
  }
  await tx.rentalOrder.update({ where: { id }, data: { vehicleId, pickupAt, returnAt, termsSnapshot: JSON.stringify(terms), quoteSnapshot: JSON.stringify(q) } });
  const diff = q.total - old.total;
  if (CHARGED.includes(o.status) && diff !== 0) {
    await post(tx, { kind: 'charge.rental', amount: diff, basis: `Изменение заказа: ${note}`, createdById: user.id, orderId: id, vehicleId, customerId: o.customerId });
  }
  return { o, old, q, diff };
}

/** Полное редактирование заказа на любом этапе. */
export async function editOrder(user: SessionUser, id: string, input: { vehicleId: string; pickupAt: Date; returnAt: Date; actualPickupAt: Date | null; actualReturnAt: Date | null }) {
  if (!can(user, 'rental.edit')) throw new Forbidden('Полное редактирование заказа — по праву руководителя');
  if (!(input.returnAt > input.pickupAt)) throw new Error('Возврат должен быть позже выдачи');
  return withBookingLock(async (tx) => {
    const before = await tx.rentalOrder.findUniqueOrThrow({ where: { id }, include: { vehicle: true } });
    const changes: string[] = [];
    if (input.vehicleId !== before.vehicleId) {
      const nv = await tx.vehicle.findUniqueOrThrow({ where: { id: input.vehicleId } });
      changes.push(`автомобиль ${before.vehicle.title} → ${nv.title}`);
    }
    if (+input.pickupAt !== +before.pickupAt) changes.push(`выдача ${fmtDateTime(before.pickupAt)} → ${fmtDateTime(input.pickupAt)}`);
    if (+input.returnAt !== +before.returnAt) changes.push(`возврат ${fmtDateTime(before.returnAt)} → ${fmtDateTime(input.returnAt)}`);
    const same = (a: Date | null, b: Date | null) => (a ? +a : 0) === (b ? +b : 0);
    if (!same(input.actualPickupAt, before.actualPickupAt)) changes.push(`фактическая выдача → ${input.actualPickupAt ? fmtDateTime(input.actualPickupAt) : 'не указана'}`);
    if (!same(input.actualReturnAt, before.actualReturnAt)) changes.push(`фактический возврат → ${input.actualReturnAt ? fmtDateTime(input.actualReturnAt) : 'не указан'}`);
    if (!changes.length) throw new Error('Ничего не изменено');
    const { old, q, diff } = await recalc(tx, user, id, { vehicleId: input.vehicleId, pickupAt: input.pickupAt, returnAt: input.returnAt }, changes.join('; '));
    await tx.rentalOrder.update({ where: { id }, data: { actualPickupAt: input.actualPickupAt, actualReturnAt: input.actualReturnAt } });
    await event(tx, id, 'edit', `Заказ изменён: ${changes.join('; ')}. Итог ${rub(q.total)} (было ${rub(old.total)})${diff && CHARGED.includes(before.status) ? `, разница ${diff > 0 ? '+' : ''}${rub(diff)} проведена` : ''}.`, user.id);
    await audit(tx, user.id, 'order.edit', 'order', id, { changes, from: old.total, to: q.total });
  });
}

async function applyPrice(tx: Tx, user: SessionUser, id: string, rate: Rate, requestedBy: string) {
  const { old, q, diff } = await recalc(tx, user, id, { rate }, rate ? `индивидуальная цена ${rub(rate.amount)}` : 'цена по тарифу');
  const unit = q.hours ? 'час' : 'сутки';
  await event(tx, id, 'price', `${rate ? `Индивидуальная цена ${rub(rate.amount)} / ${unit} (${rate.reason})` : 'Возвращена цена по тарифу'}. Итог ${rub(q.total)} (было ${rub(old.total)})${diff ? `, разница ${diff > 0 ? '+' : ''}${rub(diff)}` : ''}.${requestedBy !== user.id ? ' Согласовано.' : ''}`, user.id);
  await audit(tx, user.id, 'order.price', 'order', id, { rate: rate?.amount ?? null, reason: rate?.reason, from: old.total, to: q.total, requestedBy });
}

/** Индивидуальная цена: у руководителя применяется сразу, у сотрудника уходит на согласование. */
export async function setPrice(user: SessionUser, id: string, rate: Rate, reason: string) {
  if (!can(user, 'rental.write')) throw new Forbidden();
  if (reason.trim().length < 3) throw new Error('Укажите причину индивидуальной цены');
  const o = await db.rentalOrder.findUniqueOrThrow({ where: { id } });
  if (['cancelled', 'no_show'].includes(o.status)) throw new Error('Заказ отменён');
  const data = { orderId: id, rate: rate?.amount ?? null, reason: reason.trim(), requestedBy: user.id };
  if (can(user, 'price.approve')) {
    await withBookingLock(async (tx) => {
      await applyPrice(tx, user, id, rate, user.id);
      await tx.priceRequest.updateMany({ where: { orderId: id, status: 'pending' }, data: { status: 'rejected', decidedBy: user.id, decidedAt: new Date() } });
      await tx.priceRequest.create({ data: { ...data, status: 'approved', decidedBy: user.id, decidedAt: new Date() } });
    });
    return { applied: true as const, requestId: null };
  }
  const pending = await db.priceRequest.findFirst({ where: { orderId: id, status: 'pending' } });
  if (pending) throw new Error('По заказу уже есть запрос цены на согласовании');
  const r = await db.priceRequest.create({ data });
  await event(db, id, 'price', `Запрошена индивидуальная цена ${rate ? rub(rate.amount) : 'по тарифу'}: ${reason.trim()}. Ждёт согласования руководителя.`, user.id);
  return { applied: false as const, requestId: r.id };
}

/** Решение руководителя по запросу цены (из CRM или кнопкой в Telegram). */
export async function decidePrice(user: SessionUser, requestId: string, approve: boolean) {
  if (!can(user, 'price.approve')) throw new Forbidden('Нет права согласовывать цену');
  const r = await db.priceRequest.findUniqueOrThrow({ where: { id: requestId } });
  if (r.status !== 'pending') throw new Error(`Запрос уже рассмотрен: ${r.status === 'approved' ? 'согласован' : 'отклонён'}`);
  await withBookingLock(async (tx) => {
    if (approve) await applyPrice(tx, user, r.orderId, r.rate == null ? null : { amount: r.rate, reason: r.reason }, r.requestedBy);
    else await event(tx, r.orderId, 'price', `Индивидуальная цена ${r.rate == null ? '' : rub(r.rate) + ' '}не согласована.`, user.id);
    await tx.priceRequest.update({ where: { id: r.id }, data: { status: approve ? 'approved' : 'rejected', decidedBy: user.id, decidedAt: new Date() } });
  });
  return r;
}
