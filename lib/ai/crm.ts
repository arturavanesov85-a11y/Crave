// Передача в CRM: заявки без дублей (п. 9.3 ТЗ), маршрутизация по отделам (п. 9.4), уведомления сотрудникам.
// Контакт канала (AiContact) связывается с клиентом CRM (Customer) по телефону.
import { db, json } from '@/lib/db';
import { addMinutes } from '@/lib/dates';
import { audit } from '@/lib/orders';
import { staffWith, fire } from '@/lib/notify';
import { appUrl, esc, sendMessage } from '@/lib/telegram';
import type { Perm } from '@/lib/permissions';
import { DEPARTMENTS, PRIORITIES, leadDirection, type Department, type Priority } from './intents';
import { displayPhone } from './phone';
import { aiSetting } from './settings';

/** Канал CRM (lib/channels.ts) по каналу AI. */
export const CRM_CHANNEL: Record<string, string> = { tg: 'telegram', ig: 'instagram', avito: 'avito', wa: 'whatsapp', web: 'site', test: 'crm' };

/** Права сотрудников, которые получают заявки отдела. */
export const DEPARTMENT_PERM: Record<Department, Perm> = { sales: 'leads.sales', buyout: 'leads.sales', rental: 'leads.rental', service: 'leads.service', head: 'ai.manage' };

export type LeadInput = {
  department: Department;
  need: string; // краткое описание потребности
  car?: string | null;
  budget?: string | null;
  timing?: string | null;
  payment?: string | null;
  priority: Priority;
  nextAction?: string | null;
  summary?: string | null;
  saleCarId?: string | null;
};

type Conv = { id: string; channel: string; subtype: string; leadId: string | null; source: string | null; contact: { id: string; name: string | null; username: string | null; externalId: string; profileUrl: string | null; phone: string | null; customerId: string | null; consentAt: Date | null } };

/** Клиент CRM для контакта: по телефону находим существующего или создаём. Без телефона — не создаём. */
export async function linkCustomer(contactId: string) {
  const c = await db.aiContact.findUniqueOrThrow({ where: { id: contactId } });
  if (c.customerId) return c.customerId;
  if (!c.phone) return null;
  const existing = await db.customer.findUnique({ where: { phone: c.phone } });
  const customer = existing ?? (await db.customer.create({ data: { fullName: c.name || c.username || 'Клиент из мессенджера', phone: c.phone, channel: CRM_CHANNEL[c.channel] ?? c.channel } }));
  await db.aiContact.update({ where: { id: c.id }, data: { customerId: customer.id } });
  return customer.id;
}

/**
 * Создать или обновить заявку.
 * • Есть заявка этого диалога и она открыта, и отдел тот же — обновляем.
 * • Есть открытая заявка того же клиента (по телефону) в том же направлении — обновляем её и привязываем диалог.
 * • Иначе новая заявка, связанная с тем же клиентом (новая самостоятельная потребность).
 */
export async function upsertLead(conv: Conv, input: LeadInput, opts: { actor?: string | null } = {}) {
  const direction = leadDirection(input.department) ?? 'sales';
  const customerId = await linkCustomer(conv.contact.id);
  const open = { status: { in: ['new', 'in_progress'] }, closedAt: null };

  let lead = conv.leadId ? await db.lead.findFirst({ where: { id: conv.leadId, direction, ...open } }) : null;
  if (!lead && customerId) lead = await db.lead.findFirst({ where: { customerId, direction, ...open }, orderBy: { createdAt: 'desc' } });

  const c = conv.contact;
  const payloadPatch = {
    ai: {
      conversationId: conv.id,
      channel: conv.channel,
      subtype: conv.subtype,
      department: input.department,
      priority: input.priority,
      need: input.need,
      budget: input.budget ?? null,
      timing: input.timing ?? null,
      payment: input.payment ?? null,
      username: c.username,
      externalId: c.externalId,
      profileUrl: c.profileUrl,
      source: json<Record<string, unknown> | null>(conv.source, null),
      consentAt: c.consentAt?.toISOString() ?? null,
      prefersMessenger: !c.phone,
    },
  };
  const message = [input.need, input.budget ? `Бюджет: ${input.budget}` : '', input.timing ? `Сроки: ${input.timing}` : '', input.payment ? `Оплата: ${input.payment}` : ''].filter(Boolean).join('\n');
  const settings = await aiSetting('routing');
  const route = settings[input.department];
  const created = !lead;
  let becameHot = false;

  if (lead) {
    const prevPriority = json<{ ai?: { priority?: string } }>(lead.payload, {}).ai?.priority;
    becameHot = input.priority === 'hot' && prevPriority !== 'hot';
    lead = await db.lead.update({
      where: { id: lead.id },
      data: {
        phone: lead.phone || c.phone || '',
        customerId: lead.customerId ?? customerId,
        carInfo: input.car ?? lead.carInfo,
        saleCarId: input.saleCarId ?? lead.saleCarId,
        message: message.slice(0, 2000),
        nextAction: input.nextAction ?? lead.nextAction,
        payload: JSON.stringify({ ...json<Record<string, unknown>>(lead.payload, {}), ...payloadPatch }),
      },
    });
    const note = [prevPriority && prevPriority !== input.priority ? `Приоритет: ${PRIORITIES[prevPriority as Priority] ?? prevPriority} → ${PRIORITIES[input.priority]}` : '', input.summary ? `Резюме: ${input.summary}` : ''].filter(Boolean).join('\n');
    if (note) await db.leadNote.create({ data: { leadId: lead.id, kind: 'system', text: `AI-менеджер обновил заявку.\n${note}` } });
  } else {
    lead = await db.lead.create({
      data: {
        direction,
        site: 'ai',
        channel: CRM_CHANNEL[conv.channel] ?? conv.channel,
        kind: 'ai_chat',
        name: c.name || c.username || 'Клиент из мессенджера',
        phone: c.phone ?? '',
        message: message.slice(0, 2000),
        carInfo: input.car ?? null,
        saleCarId: input.saleCarId ?? null,
        customerId,
        assigneeId: route?.assigneeId ?? null,
        nextAction: input.nextAction ?? 'Связаться с клиентом',
        nextActionAt: addMinutes(new Date(), route?.reactMinutes ?? 30),
        idempotencyKey: `ai:${conv.id}:${input.department}:${Date.now()}`,
        payload: JSON.stringify(payloadPatch),
      },
    });
    if (input.summary) await db.leadNote.create({ data: { leadId: lead.id, kind: 'system', text: `Резюме AI: ${input.summary}` } });
  }
  if (customerId) await db.customerDirection.upsert({ where: { customerId_direction: { customerId, direction } }, create: { customerId, direction }, update: {} });
  await db.aiConversation.update({ where: { id: conv.id }, data: { leadId: lead.id, priority: input.priority, direction } });
  await audit(db, opts.actor ?? null, created ? 'ai.lead.create' : 'ai.lead.update', 'lead', lead.id, { conversationId: conv.id, department: input.department, priority: input.priority });
  if (created || becameHot) fire(() => notifyLead(lead!.id, input, created));
  return { leadId: lead.id, created };
}

/** Уведомление сотрудникам отдела: новая заявка от AI или заявка стала горячей. */
async function notifyLead(leadId: string, input: LeadInput, created: boolean) {
  const lead = await db.lead.findUnique({ where: { id: leadId } });
  if (!lead) return;
  const routing = await aiSetting('routing');
  const route = routing[input.department];
  const to = await staffWith([DEPARTMENT_PERM[input.department]], route?.notifyIds?.length ? route.notifyIds : undefined);
  const head = created ? `Новая заявка от AI-менеджера · ${DEPARTMENTS[input.department]}` : 'Заявка от AI стала горячей';
  const html = [`<b>${esc(head)}</b> · ${esc(PRIORITIES[input.priority])}`, `${esc(lead.name)}${lead.phone ? `, ${displayPhone(lead.phone)}` : ' (телефон не оставил — пишет в мессенджере)'}`, input.car ? esc(input.car) : '', esc(input.need.slice(0, 400)), input.nextAction ? `Дальше: ${esc(input.nextAction)}` : ''].filter(Boolean).join('\n');
  for (const r of to) await sendMessage('staff', r.chatId, html, [[{ text: 'Открыть в CRM', url: appUrl(lead.direction === 'rental' ? '/crm/leads' : `/crm/requests/${lead.id}`) }]]);
}

/** Уведомление о негативе высокого уровня и о передаче диалога человеку. */
export async function notifyStaff(perm: Perm[], html: string, crmPath: string) {
  const to = await staffWith(perm);
  for (const r of to) await sendMessage('staff', r.chatId, html, [[{ text: 'Открыть в CRM', url: appUrl(crmPath) }]]);
}
