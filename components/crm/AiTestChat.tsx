// Переписка теста AI: сообщения, разбор каждого ответа и оценка «хорошо / плохо» с вариантом, как надо было ответить.
// Используется в «Песочнице» (свои тесты) и во «Всех тестах» (разбор руководителем).
import type { AiMessage } from '@prisma/client';
import { json } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { ActionDialog, ActionForm } from '@/components/crm/ActionForm';
import { DEPARTMENTS, INTENTS, PRIORITIES, ALERT_LEVELS } from '@/lib/ai/intents';
import { FACTS, type Analysis, type FactKey } from '@/lib/ai/analyze';
import type { ReplyTrace } from '@/lib/ai/engine';
import { aiRateAction } from '@/app/crm/ai-actions';

type Trace = Pick<ReplyTrace, 'analysis' | 'actions' | 'steps'> & { error?: string };
export type TestMeta = { trace?: Trace; review?: string | null; model?: string; cost?: number };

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

function Rating({ m, canRate, raterName }: { m: AiMessage; canRate: boolean; raterName?: string }) {
  const by = raterName ? ` · ${raterName}` : '';
  return (
    <div className="wrap-row small" style={{ gap: 6, marginTop: 6, alignItems: 'center' }}>
      {m.rating === 'good' ? <span className="tag ok">👍 Хороший ответ{by}</span> : null}
      {m.rating === 'bad' ? <span className="tag warn">👎 Плохой ответ{by}</span> : null}
      {canRate ? (
        <>
          {m.rating !== 'good' ? <ActionForm action={aiRateAction} hidden={{ id: m.id, rating: 'good' }} submit="👍 Хорошо" variant="quiet" /> : null}
          <ActionDialog label={m.rating === 'bad' ? 'Изменить' : '👎 Плохо'} title="Плохой ответ AI" action={aiRateAction} submit="Сохранить" hidden={{ id: m.id, rating: 'bad' }} variant="quiet" description="Напишите, как надо было ответить, — по этим примерам поправим инструкции и базу знаний.">
            <label className="field">Как надо было ответить<textarea className="input" name="note" rows={5} defaultValue={m.ratingNote ?? ''} placeholder="Например: сразу назвать цену за сутки и спросить даты" /></label>
          </ActionDialog>
          {m.rating ? <ActionForm action={aiRateAction} hidden={{ id: m.id, rating: '' }} submit="Снять оценку" variant="quiet" /> : null}
        </>
      ) : null}
      {m.rating === 'bad' && m.ratingNote ? <div className="small" style={{ flexBasis: '100%', borderLeft: '2px solid var(--warn)', paddingLeft: 8, whiteSpace: 'pre-line' }}>Как надо: {m.ratingNote}</div> : null}
    </div>
  );
}

export function AiTestChat({ messages, canRate, users }: { messages: AiMessage[]; canRate: boolean; users?: Map<string, { fullName: string }> }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      {messages.map((m) => {
        const meta = json<TestMeta>(m.meta, {});
        const client = m.role === 'client';
        return (
          <div key={m.id} style={{ alignSelf: client ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
            <div style={{ padding: '8px 12px', borderRadius: 12, background: client ? 'var(--gold-12)' : m.role === 'system' ? 'transparent' : 'var(--surface-2, #1c1c1c)', border: `1px solid ${m.rating === 'bad' ? 'var(--warn)' : 'var(--line)'}` }}>
              <div className={`small${m.role === 'system' ? ' muted' : ''}`} style={{ whiteSpace: 'pre-line' }}>{m.text}</div>
              <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{client ? 'Клиент' : m.role === 'ai' ? `AI${meta.model ? ` · ${meta.model}` : ''}` : 'Система'} · {fmtDateTime(m.createdAt)}</div>
            </div>
            {meta.trace ? <TraceView t={meta.trace} review={meta.review} /> : null}
            {m.role === 'ai' ? <Rating m={m} canRate={canRate} raterName={m.ratedById ? users?.get(m.ratedById)?.fullName : undefined} /> : null}
          </div>
        );
      })}
    </div>
  );
}
