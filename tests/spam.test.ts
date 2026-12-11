// Защита форм сайта: слишком быстрая отправка и номер, ранее отмеченный спамом.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { knownSpam } from '@/lib/spam';

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }) }));
vi.mock('next/navigation', () => ({ redirect: (u: string) => { throw Object.assign(new Error('REDIRECT'), { url: u }); } }));
vi.mock('@/lib/notify', () => ({ fire: vi.fn(), notifyNewLead: vi.fn(), notifyNewRentalRequest: vi.fn() }));

const { submitLead } = await import('@/app/actions');
const phone = `7999${String(Date.now()).slice(-7)}`;
const form = (extra: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ direction: 'sales', kind: 'custom_order', name: 'Тест спам', phone: `+${phone}`, message: 'пишите в WhatsApp', key: crypto.randomUUID(), consent: 'on', back: '/auto', ...extra })) fd.set(k, v);
  return fd;
};
const send = async (fd: FormData) => { try { return await submitLead(undefined, fd); } catch (e) { return { redirect: (e as { url?: string }).url }; } };

describe('защита форм сайта', () => {
  beforeAll(async () => { await db.lead.deleteMany({ where: { phone } }); });

  it('форма, отправленная за 1 секунду, отклоняется', async () => {
    const r = await send(form({ ms: '1000' }));
    expect(r).toHaveProperty('error');
    expect(await db.lead.count({ where: { phone } })).toBe(0);
  });

  it('обычная заявка создаётся; после отметки «Спам» следующая с этого номера сразу в спаме', async () => {
    expect(await send(form({ ms: '20000' }))).toHaveProperty('redirect');
    const first = await db.lead.findFirstOrThrow({ where: { phone } });
    expect(first.status).toBe('new');
    expect(await knownSpam(phone)).toBe(false);
    await db.lead.update({ where: { id: first.id }, data: { status: 'spam' } });
    expect(await send(form({ ms: '20000' }))).toHaveProperty('redirect');
    const second = await db.lead.findFirstOrThrow({ where: { phone, id: { not: first.id } } });
    expect(second.status).toBe('spam');
    await db.lead.deleteMany({ where: { phone } });
  });
});
