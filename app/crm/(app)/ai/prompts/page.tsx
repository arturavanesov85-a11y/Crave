// Инструкции AI-менеджера: разделы по областям, версии и откат (п. 15.1 ТЗ).
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { usersById } from '@/lib/crm-data';
import { ActionDialog, ActionForm } from '@/components/crm/ActionForm';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { aiTabs } from '@/lib/crm-sections';
import { DEFAULT_PROMPTS, PROMPT_SCOPES, PROMPT_SECTIONS, activePrompts, type PromptScope, type PromptSection } from '@/lib/ai/prompts';
import { aiPromptRollbackAction, aiPromptSaveAction } from '../../../ai-actions';

export const metadata = { title: 'Инструкции AI' };

export default async function Prompts({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const user = await requireUser('ai.manage');
  const { s } = await searchParams;
  const section = (s && s in PROMPT_SECTIONS ? s : 'role') as PromptSection;
  const [active, history, byId] = await Promise.all([activePrompts(), db.aiPrompt.findMany({ where: { section }, orderBy: { version: 'desc' }, take: 60 }), usersById()]);

  return (
    <>
      <SectionTabs title="AI-менеджер" tabs={aiTabs(user)} current="/crm/ai/prompts" />
      <nav className="seg" aria-label="Разделы инструкции" style={{ flexWrap: 'wrap' }}>
        {Object.entries(PROMPT_SECTIONS).map(([k, l]) => <a key={k} href={`/crm/ai/prompts?s=${k}`} aria-current={k === section ? 'page' : undefined}>{l}</a>)}
      </nav>
      <p className="muted small">Общая часть действует везде; части для канала (Telegram, Instagram) и направления добавляются к ней. Пустой текст отключает часть. Каждое сохранение — новая версия, любую можно вернуть. Проверить изменения — в «Песочнице».</p>
      {(Object.keys(PROMPT_SCOPES) as PromptScope[]).map((scope) => {
        const cur = active.get(`${section}:${scope}`);
        const versions = history.filter((h) => h.scope === scope);
        const hasDefault = Boolean(DEFAULT_PROMPTS[`${section}:${scope}`]);
        if (!cur && !versions.length && scope !== 'all' && !(section === 'scenario' && ['sales', 'buyout', 'rental', 'service'].includes(scope)) && !['tg', 'ig'].includes(scope)) return null;
        return (
          <section key={scope} className="card pad stack">
            <div className="row">
              <h2>{PROMPT_SCOPES[scope]}</h2>
              <span className="muted small">{cur ? (cur.version ? `версия ${cur.version} · ${cur.createdAt ? fmtDateTime(cur.createdAt) : ''} · ${cur.authorId ? byId.get(cur.authorId)?.fullName ?? '' : ''}` : 'текст по умолчанию') : 'не задано'}</span>
            </div>
            <ActionForm action={aiPromptSaveAction} hidden={{ section, scope }} submit="Сохранить новую версию" className="stack" keepValues>
              <textarea className="input" name="text" rows={Math.min(18, Math.max(4, (cur?.text ?? '').split('\n').length + 1))} defaultValue={cur?.text ?? ''} placeholder="Не задано" />
            </ActionForm>
            {versions.length || hasDefault ? (
              <details className="small">
                <summary className="muted" style={{ cursor: 'pointer' }}>История версий</summary>
                <ul className="list">
                  {versions.map((v) => (
                    <li key={v.id}>
                      <span style={{ flex: '0 0 90px' }}>версия {v.version}</span>
                      <span className="grow muted">{fmtDateTime(v.createdAt)} · {v.authorId ? byId.get(v.authorId)?.fullName : ''} · {v.text.slice(0, 120) || 'пусто'}</span>
                      {v.version !== cur?.version ? <ActionDialog label="Вернуть" title={`Вернуть версию ${v.version}?`} action={aiPromptRollbackAction} submit="Вернуть" hidden={{ section, scope, version: String(v.version) }}><pre style={{ whiteSpace: 'pre-wrap', maxHeight: 300, overflow: 'auto' }} className="small">{v.text}</pre></ActionDialog> : <span className="tag ok">действует</span>}
                    </li>
                  ))}
                  {hasDefault && cur?.version !== 0 ? (
                    <li><span style={{ flex: '0 0 90px' }}>исходная</span><span className="grow muted">текст по умолчанию из ТЗ</span><ActionDialog label="Вернуть" title="Вернуть текст по умолчанию?" action={aiPromptRollbackAction} submit="Вернуть" hidden={{ section, scope, version: '0' }}><pre style={{ whiteSpace: 'pre-wrap', maxHeight: 300, overflow: 'auto' }} className="small">{DEFAULT_PROMPTS[`${section}:${scope}`]}</pre></ActionDialog></li>
                  ) : null}
                </ul>
              </details>
            ) : null}
          </section>
        );
      })}
    </>
  );
}
