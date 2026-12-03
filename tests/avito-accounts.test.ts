import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { syncAvitoChats } from '@/lib/avito-api';
import { db } from '@/lib/db';

// Подменяем api.avito.ru: у каждого аккаунта свои ключи, номер и чат.
const ID = { s: 1001, r: 2002 } as const;
const sent: { acc: string; url: string }[] = [];
let msgs: Record<'s' | 'r', { id: string; author_id: number; created: number; type: string; content: { text: string } }[]> = { s: [], r: [] };
const env = ['AVITO_CLIENT_ID', 'AVITO_CLIENT_SECRET', 'AVITO_RENTAL_CLIENT_ID', 'AVITO_RENTAL_CLIENT_SECRET', 'TELEGRAM_BOT_TOKEN'] as const;
const old = env.map((k) => process.env[k]);
const clean = async () => {
  await db.lead.deleteMany({ where: { idempotencyKey: { startsWith: 'avito-chat:T' } } });
  await db.customer.deleteMany({ where: { avitoUserId: { in: ['901', '902'] } } });
  await db.notification.deleteMany({ where: { OR: [{ key: { startsWith: 'avito-msg:T' } }, { key: { startsWith: 'avito-chats:init' } }] } });
};

beforeAll(async () => {
  env.forEach((k) => { if (k === 'TELEGRAM_BOT_TOKEN') delete process.env[k]; else process.env[k] = k.includes('RENTAL') ? 'r' : 's'; });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/token')) return Response.json({ access_token: (init.body as URLSearchParams).get('client_id'), expires_in: 3600 });
    const acc = String((init.headers as Record<string, string>).Authorization).slice(-1) as 's' | 'r';
    if (url.endsWith('/self')) return Response.json({ id: ID[acc] });
    if (!url.includes(`/accounts/${ID[acc]}/`)) return new Response('чужой аккаунт', { status: 403 });
    if (init.method === 'POST') { sent.push({ acc, url }); return Response.json({}); }
    if (url.includes('/messages/')) return Response.json({ messages: msgs[acc] });
    return Response.json({ chats: [{ id: `T${acc}`, context: { type: 'item', value: { id: 5, title: 'Аренда BMW M5' } }, users: [{ id: ID[acc] }, { id: acc === 's' ? 901 : 902, name: 'Иван' }] }] });
  });
  await clean();
});
afterAll(async () => { vi.unstubAllGlobals(); env.forEach((k, i) => { if (old[i] === undefined) delete process.env[k]; else process.env[k] = old[i]; }); await clean(); });

const m = (id: string, author: number) => ({ id, author_id: author, created: 1, type: 'text', content: { text: 'Здравствуйте' } });

describe('два аккаунта Авито', () => {
  it('старая переписка не превращается в заявки, новая — в заявку своего направления', async () => {
    msgs = { s: [m('Ts1', 901)], r: [m('Tr1', 902)] };
    expect(await syncAvitoChats()).toEqual({ leads: 0, messages: 0 });
    msgs = { s: msgs.s, r: [...msgs.r, m('Tr2', 902)] };
    expect(await syncAvitoChats()).toEqual({ leads: 1, messages: 1 });
    const lead = await db.lead.findUniqueOrThrow({ where: { idempotencyKey: 'avito-chat:Tr' }, include: { customer: { include: { directions: true } } } });
    expect(lead.direction).toBe('rental');
    expect(lead.customer!.directions.map((d) => d.direction)).toEqual(['rental']);
    expect(sent.map((s) => s.acc)).toEqual(['r']); // автоответ ушёл из аккаунта проката
    msgs = { s: [...msgs.s, m('Ts2', 901)], r: msgs.r };
    await syncAvitoChats();
    expect((await db.lead.findUniqueOrThrow({ where: { idempotencyKey: 'avito-chat:Ts' } })).direction).toBe('sales');
    expect(sent.map((s) => s.acc)).toEqual(['r', 's']);
  });
});
