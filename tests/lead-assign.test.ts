// Ответственный по заявке: первый ответивший клиенту из CRM становится ответственным; смена вручную — только на сотрудника с доступом.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import type { SessionUser } from '@/lib/permissions';

let me: SessionUser | null = null;
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), currentUser: async () => me }));
vi.mock('@/lib/autoru-chat', () => ({ leadAutoruChat: () => ({ user: 'buyer-1' }), sendAutoruMessage: vi.fn(async () => {}) }));

const { autoruReplyAction, leadAssignAction } = await import('@/app/crm/workspace-actions');
const tag = `test-assign-${Date.now()}`;
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const user = (id: string, fullName: string, perms: string[]): SessionUser => ({ id, email: `${id}@x`, fullName, role: 'staff', perms: perms as SessionUser['perms'], directions: null });

describe('ответственный по заявке', () => {
  const ids: string[] = [];
  afterAll(async () => { await db.lead.deleteMany({ where: { name: tag } }); await db.user.deleteMany({ where: { id: { in: ids } } }); });

  it('первый ответивший становится ответственным, второй — нет', async () => {
    const [a, b] = await Promise.all([
      db.user.create({ data: { email: `${tag}-a@x`, fullName: 'Анна', role: 'staff', passwordHash: 'x', perms: JSON.stringify(['leads.sales']) } }),
      db.user.create({ data: { email: `${tag}-b@x`, fullName: 'Борис', role: 'staff', passwordHash: 'x', perms: JSON.stringify(['leads.sales']) } }),
    ]);
    ids.push(a.id, b.id);
    const lead = await db.lead.create({ data: { direction: 'sales', site: 'autoru', channel: 'autoru', kind: 'autoru_message', name: tag, phone: '' } });
    me = user(a.id, 'Анна', ['leads.sales']);
    expect((await autoruReplyAction(undefined, fd({ id: lead.id, text: 'Здравствуйте' })))?.ok).toBeTruthy();
    me = user(b.id, 'Борис', ['leads.sales']);
    await autoruReplyAction(undefined, fd({ id: lead.id, text: 'Добрый день' }));
    expect((await db.lead.findUnique({ where: { id: lead.id } }))?.assigneeId).toBe(a.id);
    const sys = await db.leadNote.findMany({ where: { leadId: lead.id, kind: 'system' } });
    expect(sys.map((n) => n.text)).toEqual(['Ответственный: Анна — первым ответил клиенту']);

    // Сменить вручную можно; на сотрудника без доступа к продажам — нельзя.
    expect((await leadAssignAction(undefined, fd({ id: lead.id, assigneeId: b.id })))?.ok).toBe('Ответственный: Борис');
    const c = await db.user.create({ data: { email: `${tag}-c@x`, fullName: 'Прокат', role: 'staff', passwordHash: 'x', perms: JSON.stringify(['leads.rental']) } });
    ids.push(c.id);
    expect((await leadAssignAction(undefined, fd({ id: lead.id, assigneeId: c.id })))?.error).toMatch(/недоступны/);
    expect((await db.lead.findUnique({ where: { id: lead.id } }))?.assigneeId).toBe(b.id);
  });
});
