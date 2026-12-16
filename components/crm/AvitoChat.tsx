// Переписка на Авито в карточке заявки (салон и прокат — каждый из своего аккаунта).
import type { Lead } from '@prisma/client';
import { avitoReplyAction } from '@/app/crm/workspace-actions';
import { avitoAccountOf, avitoChatMessages, avitoConfigured, leadAvitoChat } from '@/lib/avito-api';
import { fmtDateTime } from '@/lib/dates';
import { json } from '@/lib/db';
import { ActionForm } from './ActionForm';

export async function AvitoChat({ lead }: { lead: Lead }) {
  const avito = leadAvitoChat(lead.payload);
  if (!avito) return null;
  const acc = avitoAccountOf(lead.direction);
  const chatId = json<{ avitoChatId?: string }>(lead.payload, {}).avitoChatId!;
  const chat = avitoConfigured(acc) ? await avitoChatMessages(chatId, acc).catch(() => null) : null;
  return (
    <section className="card pad stack">
      <div className="row"><h2>Переписка на Авито</h2><a className="btn btn-quiet btn-sm" href={avito.chat} target="_blank" rel="noreferrer">Открыть чат на Авито</a></div>
      {avito.item ? <p className="small">Объявление: <a href={avito.item} target="_blank" rel="noreferrer">{lead.carInfo ?? avito.item}</a></p> : null}
      {chat === null ? <p className="warn small">Не удалось загрузить переписку с Авито — откройте чат на Авито.</p> : (
        <div className="stack" style={{ gap: 6, maxHeight: 420, overflowY: 'auto' }}>
          {chat.map((m) => (
            <div key={m.id} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '80%', padding: '8px 12px', borderRadius: 12, background: m.mine ? 'var(--gold-12)' : 'var(--surface-2, #1c1c1c)', border: '1px solid var(--line)' }}>
              <div className="small" style={{ whiteSpace: 'pre-line' }}>{m.text}</div>
              <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{m.mine ? 'CRAVE' : lead.name} · {fmtDateTime(m.at)}</div>
            </div>
          ))}
        </div>
      )}
      <ActionForm action={avitoReplyAction} hidden={{ id: lead.id }} submit="Отправить в Авито" className="stack" style={{ gap: 6 }}>
        <textarea className="input" name="text" data-reply="avito" rows={3} required placeholder="Сообщение покупателю — уйдёт в чат Авито от имени CRAVE" />
      </ActionForm>
    </section>
  );
}
