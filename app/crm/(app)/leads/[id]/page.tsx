// Заявка проката с Авито: переписка и ответ. Остальные заявки проката ведутся прямо в списке.
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AvitoChat } from '@/components/crm/AvitoChat';
import { ChannelTag } from '@/components/crm/ChannelTag';
import { LeadAssign } from '@/components/crm/LeadAssign';
import { LeadBriefCard } from '@/components/crm/LeadBriefCard';
import { requireUser } from '@/lib/auth';
import { fmtDateTime } from '@/lib/dates';
import { db } from '@/lib/db';
import { formatPhone } from '@/lib/orders';
import { can } from '@/lib/permissions';

export const metadata = { title: 'Заявка проката' };

export default async function RentalLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(['leads.rental']);
  const lead = await db.lead.findUnique({ where: { id: (await params).id } });
  if (!lead) notFound();
  if (lead.direction !== 'rental') redirect(`/crm/requests/${lead.id}`);
  // Открыли — новое сообщение прочитано.
  if (!lead.viewedAt) await db.lead.update({ where: { id: lead.id }, data: { viewedAt: new Date() } });
  return (
    <>
      <Link href="/crm/leads" className="small">← Заявки проката</Link>
      <section className="card pad stack">
        <div className="toolbar">
          <h1>{lead.name}</h1>
          <ChannelTag channel={lead.channel} />
          <div className="grow" />
          {lead.orderId ? <Link className="btn btn-primary" href={`/crm/orders/${lead.orderId}`}>Открыть заказ</Link> : can(user, 'rental.write') ? <Link className="btn btn-primary" href={`/crm/orders/new?lead=${lead.id}`}>Создать заказ</Link> : null}
        </div>
        <p className="text-2 small">{fmtDateTime(lead.createdAt)}{lead.carInfo ? ` · ${lead.carInfo}` : ''}{lead.phone ? ` · ${formatPhone(lead.phone)}` : ' · телефон не передан'}</p>
        {lead.message ? <p style={{ whiteSpace: 'pre-line' }}>«{lead.message}»</p> : null}
        <div className="stack-sm" style={{ maxWidth: 460 }}><span className="muted small">Ответственный</span><LeadAssign lead={lead} user={user} /></div>
      </section>
      <LeadBriefCard lead={lead} />
      <AvitoChat lead={lead} />
    </>
  );
}
