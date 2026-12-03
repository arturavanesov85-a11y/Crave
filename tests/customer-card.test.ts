import { describe, expect, it } from 'vitest';
import { createCustomer, updateCustomer } from '@/lib/customer-card';
import { db } from '@/lib/db';
import type { SessionUser } from '@/lib/permissions';

const u = (role: string): SessionUser => ({ id: role, email: 'x', fullName: 'x', role });
const f = (phone: string, fullName = 'Новый') => ({ fullName, phone, email: null, birthDate: null, drivingSince: null, isForeign: false, notes: null });
const dirs = async (id: string) => (await db.customerDirection.findMany({ where: { customerId: id } })).map((d) => d.direction).sort();

describe('карточка клиента: направления', () => {
  it('владелец создаёт с любыми галочками и меняет их', async () => {
    const { id } = await createCustomer(u('owner'), f('79995550001'), ['sales', 'service']);
    expect(await dirs(id)).toEqual(['sales', 'service']);
    await updateCustomer(u('owner'), id, f('79995550001'), ['rental']);
    expect(await dirs(id)).toEqual(['rental']);
    await expect(updateCustomer(u('owner'), id, f('79995550001'), [])).rejects.toThrow('хотя бы одно');
    await expect(createCustomer(u('owner'), f('79995550001'), ['sales'])).rejects.toThrow('уже есть');
  });
  it('сотрудник добавляет чужое направление, но не снимает его и не теряет своё', async () => {
    const { id } = await createCustomer(u('sales_staff'), f('79995550002'), ['sales', 'rental']);
    await updateCustomer(u('sales_staff'), id, f('79995550002'), ['sales']);
    expect(await dirs(id)).toEqual(['rental', 'sales']);
    await expect(updateCustomer(u('sales_staff'), id, f('79995550002'), [])).rejects.toThrow('своё направление');
    await expect(updateCustomer(u('service_staff'), id, f('79995550002'), ['service'])).rejects.toThrow('Недостаточно прав');
  });
  it('телефон клиента другого направления — без дубля, имя не меняется', async () => {
    const a = await createCustomer(u('sales_staff'), f('79995550003', 'Первый'), ['sales']);
    const b = await createCustomer(u('service_staff'), f('79995550003', 'Второй'), ['service']);
    expect(b).toEqual({ id: a.id, existed: true });
    expect((await db.customer.findUniqueOrThrow({ where: { id: a.id } })).fullName).toBe('Первый');
    expect(await dirs(a.id)).toEqual(['sales', 'service']);
  });
});
