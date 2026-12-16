// Переписка в чате Авто.ру в карточке заявки. Авто.ру историю не отдаёт — показываем сохранённые сообщения.
import type { Lead, LeadNote } from '@prisma/client';
import { autoruReplyAction } from '@/app/crm/workspace-actions';
import { autoruChatConfigured, leadAutoruChat } from '@/lib/autoru-chat';
import { fmtDateTime } from '@/lib/dates';
import { ActionForm } from './ActionForm';

export function AutoruChat({ lead, notes }: { lead: Lead; notes: LeadNote[] }) {
  const chat = leadAutoruChat(lead.payload);
  if (!chat) return null;
  const list = notes.filter((n) => n.kind === 'autoru_in' || n.kind === 'autoru_out').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return (
    <section className="card pad stack">
      <div className="row"><h2>Переписка на Авто.ру</h2>{chat.item ? <a className="btn btn-quiet btn-sm" href={chat.item} target="_blank" rel="noreferrer">Объявление на Авто.ру</a> : null}</div>
      <div className="stack" style={{ gap: 6, maxHeight: 420, overflowY: 'auto' }}>
        {list.map((m) => {
          const mine = m.kind === 'autoru_out';
          return (
            <div key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '80%', padding: '8px 12px', borderRadius: 12, background: mine ? 'var(--gold-12)' : 'var(--surface-2, #1c1c1c)', border: '1px solid var(--line)' }}>
              <div className="small" style={{ whiteSpace: 'pre-line' }}>{m.text}</div>
              <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{mine ? 'CRAVE' : lead.name} · {fmtDateTime(m.createdAt)}</div>
            </div>
          );
        })}
      </div>
      {autoruChatConfigured()
        ? <ActionForm action={autoruReplyAction} hidden={{ id: lead.id }} submit="Отправить в Авто.ру" className="stack" style={{ gap: 6 }}>
            <textarea className="input" name="text" data-reply="autoru" rows={3} required placeholder="Сообщение покупателю — уйдёт в чат Авто.ру от имени CRAVE" />
          </ActionForm>
        : <p className="warn small">Чаты Авто.ру не подключены на сервере — ответить можно в кабинете Авто.ру.</p>}
    </section>
  );
}
