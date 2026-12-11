// Песочница AI-менеджера: сотрудник пишет за клиента и видит ответ AI, анализ, вызванные инструменты и что
// было бы сделано в CRM. Клиентам ничего не уходит, заявки и сигналы не создаются.
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db, json } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { ActionForm } from '@/components/crm/ActionForm';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { aiTabs } from '@/lib/crm-sections';
import { AiTestChat } from '@/components/crm/AiTestChat';
import { aiSandboxNewAction, aiSandboxSendAction } from '../../../ai-actions';

export const metadata = { title: 'Песочница AI' };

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
              <p className="small muted">Отмечайте ответы AI: 👍 — хорошо, 👎 — плохо и как надо было ответить. По этим оценкам правим инструкции.</p>
              <AiTestChat messages={conv.messages} canRate />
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
