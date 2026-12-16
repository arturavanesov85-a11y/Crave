// AI-сводка в карточке заявки: суть, факты, срочность, следующий шаг и черновик ответа клиенту.
import type { Lead } from '@prisma/client';
import { leadBriefAction } from '@/app/crm/workspace-actions';
import { BRIEF_FACTS, BRIEF_PRIORITY, leadBriefOf } from '@/lib/ai/lead-brief';
import { providerReady } from '@/lib/ai/llm';
import { fmtDateTime } from '@/lib/dates';
import { ActionForm } from './ActionForm';
import { InsertDraft } from './InsertDraft';

const PRIORITY_TAG: Record<string, string> = { hot: 'warn', warm: 'gold', cold: '', none: '' };

export function LeadBriefCard({ lead }: { lead: Lead }) {
  // Сводка — для переписки с клиентом: чаты площадок или сообщение из формы.
  const chat = ['avito', 'autoru'].includes(lead.channel) || !!lead.message;
  if (!chat) return null;
  const ready = providerReady('openai') || providerReady('yandex');
  const b = leadBriefOf(lead.payload);
  const facts = b ? (Object.keys(BRIEF_FACTS) as (keyof typeof BRIEF_FACTS)[]).filter((k) => b.facts[k]) : [];
  return (
    <section className="card pad stack" aria-label="AI-сводка">
      <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2>AI-сводка</h2>
        {b && b.priority !== 'none' ? <span className={`tag ${PRIORITY_TAG[b.priority]}`}>{BRIEF_PRIORITY[b.priority]}</span> : null}
        <div className="grow" />
        {b ? <span className="muted small">{fmtDateTime(new Date(b.at))}</span> : null}
        {ready ? <ActionForm action={leadBriefAction} hidden={{ id: lead.id }} submit={b ? 'Обновить' : 'Составить сводку'} variant="ghost" /> : null}
      </div>
      {!b ? (
        <p className="muted small">{ready ? 'AI прочитает переписку и коротко напишет, что нужно клиенту, что уже известно, следующий шаг и черновик ответа. Сводка обновляется сама после новых сообщений.' : 'Модель AI не подключена — сводка недоступна.'}</p>
      ) : (
        <>
          {b.summary ? <p style={{ whiteSpace: 'pre-line' }}>{b.summary}</p> : null}
          {facts.length ? (
            <div className="facts-grid">
              {facts.map((k) => <div key={k}><span className="k">{BRIEF_FACTS[k]}</span><span>{b.facts[k]}</span></div>)}
            </div>
          ) : null}
          {b.nextAction ? <p className="small"><span className="muted">Следующий шаг: </span><strong>{b.nextAction}</strong></p> : null}
          {b.draft ? (
            <div className="stack-sm" style={{ borderLeft: '2px solid var(--gold)', paddingLeft: 12 }}>
              <span className="muted small">Черновик ответа — проверьте перед отправкой</span>
              <p className="small" style={{ whiteSpace: 'pre-line' }}>{b.draft}</p>
              {['avito', 'autoru'].includes(lead.channel) ? <div><InsertDraft text={b.draft} /></div> : null}
            </div>
          ) : null}
          <p className="muted" style={{ fontSize: 11 }}>Составлено AI по переписке — может ошибаться. Цены и наличие берутся только из CRM.</p>
        </>
      )}
    </section>
  );
}
