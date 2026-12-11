// Песочница AI-менеджера: сотрудник пишет за клиента и видит ответ AI, анализ, вызванные инструменты и что
// было бы сделано в CRM. Клиентам ничего не уходит, заявки и сигналы не создаются.
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db, json } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { ActionForm } from '@/components/crm/ActionForm';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { aiTabs } from '@/lib/crm-sections';
import { DEPARTMENTS, INTENTS, PRIORITIES, ALERT_LEVELS } from '@/lib/ai/intents';
import { FACTS, type Analysis, type FactKey } from '@/lib/ai/analyze';
import type { ReplyTrace } from '@/lib/ai/engine';
import { aiSandboxNewAction, aiSandboxSendAction } from '../../../ai-actions';

export const metadata = { title: 'Песочница AI' };

type Trace = Pick<ReplyTrace, 'analysis' | 'actions' | 'steps'> & { error?: string };

function TraceView({ t, review }: { t: Trace; review?: string | null }) {
  const a: Analysis | null = t.analysis;
  return (
    <details className="small" style={{ marginTop: 6 }}>
      <summary className="muted" style={{ cursor: 'pointer' }}>Как AI разобрал сообщение</summary>
      <div className="stack" style={{ gap: 4, marginTop: 6 }}>
        {a ? (
          <>
            <div>Намерение: <strong>{INTENTS[a.primary_intent]?.label}</strong>{a.intents.length > 1 ? ` (+ ${a.intents.filter((i) => i !== a.primary_intent).map((i) => INTENTS[i]?.label).join(', ')})` : ''} · Отдел: {a.department ? DEPARTMENTS[a.department] : '—'} · Приоритет: {a.priority === 'none' ? '—' : PRIORITIES[a.priority]}</div>
            <div>Тональность: {a.sentiment}{a.negative_level !== 'none' ? ` · негатив: ${ALERT_LEVELS[a.negative_level]} (${a.negative_kind})` : ''}{a.injection ? ' · попытка изменить инструкции' : ''}{a.wants_human ? ' · просит человека' : ''}</div>
            {Object.entries(a.facts).filter(([, v]) => v).length ? <div>Факты: {Object.entries(a.facts).filter(([, v]) => v).map(([k, v]) => `${FACTS[k as FactKey] ?? k}: ${v}`).join('; ')}</div> : null}
            {a.summary ? <div className="muted">Резюме: {a.summary}</div> : null}
          </>
        ) : null}
        {t.actions?.length ? <div>В CRM было бы: {t.actions.join('; ')}</div> : null}
        {t.steps?.map((s, i) => (
          <div key={i}>
            <code>{s.tool}</code> <span className="muted">{JSON.stringify(s.args)}</span>
            <pre style={{ whiteSpace: 'pre-wrap', margin: '2px 0 0', maxHeight: 160, overflow: 'auto', fontSize: 11 }} className="muted">{JSON.stringify(s.result, null, 1).slice(0, 1500)}</pre>
          </div>
        ))}
        {review ? <div className="warn">Проверка ответа: {review} — в рабочем режиме ответ ушёл бы на подтверждение сотруднику.</div> : null}
      </div>
    </details>
  );
}

export default async function Sandbox({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const user = await requireUser(['ai.dialogs', 'ai.manage']);
  const { c } = await searchParams;
  const mine = await db.aiConversation.findMany({ where: { channel: 'test', threadKey: { startsWith: `test:${user.id}:` } }, orderBy: { createdAt: 'desc' }, take: 15, include: { messages: { where: { role: 'client' }, orderBy: { createdAt: 'asc' }, take: 1 } } });
  const conv = c ? await db.aiConversation.findFirst({ where: { id: c, threadKey: { startsWith: `test:${user.id}:` } }, include: { messages: { orderBy: { createdAt: 'asc' } } } }) : null;
  const src = json<{ emulate?: string; post?: string }>(conv?.source, {});

  return (
    <>
      <SectionTabs title="AI-менеджер" tabs={aiTabs(user)} current="/crm/ai/sandbox" />
      <div className="wrap-row" style={{ alignItems: 'flex-start', gap: 16 }}>
        <section className="card pad stack" style={{ flex: '1 1 260px', maxWidth: 340 }}>
          <h2>Новый тест</h2>
          <ActionForm action={aiSandboxNewAction} submit="Начать диалог" className="stack">
            <label className="field">Канал<select className="input" name="emulate" defaultValue="tg"><option value="tg">Telegram</option><option value="ig">Instagram</option></select></label>
            <label className="field">Тип<select className="input" name="subtype" defaultValue="direct"><option value="direct">Личные сообщения</option><option value="comment">Комментарий под публикацией</option></select></label>
            <label className="field">Текст публикации (необязательно)<textarea className="input" name="post" rows={3} placeholder="Например: Zeekr 8X Dawn в наличии, 2026 год…" /></label>
          </ActionForm>
          {mine.length ? (
            <>
              <h2 style={{ marginTop: 8 }}>Мои тесты</h2>
              <ul className="list">
                {mine.map((m) => (
                  <li key={m.id}><Link href={`/crm/ai/sandbox?c=${m.id}`} aria-current={m.id === c ? 'page' : undefined} className="small">{fmtDateTime(m.createdAt)} · {m.messages[0]?.text?.slice(0, 40) ?? 'пусто'}</Link></li>
                ))}
              </ul>
            </>
          ) : null}
        </section>

        <section className="card pad stack" style={{ flex: '3 1 480px' }}>
          {conv ? (
            <>
              <div className="row"><h2>{src.emulate === 'ig' ? 'Instagram' : 'Telegram'} · {conv.subtype === 'comment' ? 'комментарий' : 'личные сообщения'}</h2></div>
              {src.post ? <p className="small muted">Публикация: {src.post}</p> : null}
              <p className="small muted">Вы пишете как клиент. Ответы никуда не отправляются, заявки и сигналы не создаются — показано, что было бы сделано.</p>
              <div className="stack" style={{ gap: 8 }}>
                {conv.messages.map((m) => {
                  const meta = json<{ trace?: Trace; review?: string | null; model?: string; cost?: number }>(m.meta, {});
                  const mine = m.role === 'client';
                  return (
                    <div key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
                      <div style={{ padding: '8px 12px', borderRadius: 12, background: mine ? 'var(--gold-12)' : m.role === 'system' ? 'transparent' : 'var(--surface-2, #1c1c1c)', border: '1px solid var(--line)' }}>
                        <div className={`small${m.role === 'system' ? ' muted' : ''}`} style={{ whiteSpace: 'pre-line' }}>{m.text}</div>
                        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{mine ? 'Клиент' : m.role === 'ai' ? `AI${meta.model ? ` · ${meta.model}` : ''}` : 'Система'} · {fmtDateTime(m.createdAt)}</div>
                      </div>
                      {meta.trace ? <TraceView t={meta.trace} review={meta.review} /> : null}
                    </div>
                  );
                })}
              </div>
              <ActionForm action={aiSandboxSendAction} hidden={{ c: conv.id }} submit="Отправить" className="stack" style={{ gap: 6 }}>
                <textarea className="input" name="text" rows={2} required placeholder="Сообщение от имени клиента" />
              </ActionForm>
            </>
          ) : (
            <p className="muted">Начните новый тест или выберите сохранённый слева.</p>
          )}
        </section>
      </div>
    </>
  );
}
