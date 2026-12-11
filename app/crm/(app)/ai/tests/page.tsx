// Все тесты песочницы — разбор для руководителя: кто тестировал, какие ответы отмечены плохими, выгрузка в Excel.
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db, json } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { usersById } from '@/lib/crm-data';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { AiTestChat } from '@/components/crm/AiTestChat';
import { aiTabs } from '@/lib/crm-sections';

export const metadata = { title: 'Все тесты AI' };

const FILTERS = [['', 'Все'], ['bad', 'С плохими ответами'], ['unrated', 'Без оценок']] as const;
/** Автор теста — из ключа переписки «test:<сотрудник>:<время>». */
const authorOf = (threadKey: string) => threadKey.split(':')[1] ?? '';

export default async function Tests({ searchParams }: { searchParams: Promise<{ c?: string; f?: string; u?: string }> }) {
  const user = await requireUser('ai.manage');
  const sp = await searchParams;
  const f = sp.f === 'bad' || sp.f === 'unrated' ? sp.f : '';
  const [convs, users] = await Promise.all([
    db.aiConversation.findMany({
      where: { channel: 'test', ...(sp.u ? { threadKey: { startsWith: `test:${sp.u}:` } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: { messages: { where: { role: { in: ['client', 'ai'] } }, orderBy: { createdAt: 'asc' }, select: { role: true, text: true, rating: true } } },
    }),
    usersById(),
  ]);
  const rows = convs
    .map((c) => {
      const ai = c.messages.filter((m) => m.role === 'ai');
      return { c, author: authorOf(c.threadKey), first: c.messages.find((m) => m.role === 'client')?.text ?? '', ai: ai.length, good: ai.filter((m) => m.rating === 'good').length, bad: ai.filter((m) => m.rating === 'bad').length, unrated: ai.filter((m) => !m.rating).length };
    })
    .filter((r) => r.ai > 0)
    .filter((r) => (f === 'bad' ? r.bad > 0 : f === 'unrated' ? r.unrated > 0 : true));
  const totals = rows.reduce((a, r) => ({ ai: a.ai + r.ai, good: a.good + r.good, bad: a.bad + r.bad }), { ai: 0, good: 0, bad: 0 });
  const authors = [...new Set(convs.map((c) => authorOf(c.threadKey)))];
  const open = sp.c ? await db.aiConversation.findFirst({ where: { id: sp.c, channel: 'test' }, include: { messages: { orderBy: { createdAt: 'asc' } } } }) : null;
  const src = json<{ emulate?: string; post?: string }>(open?.source, {});
  const href = (p: Record<string, string>) => {
    const q = new URLSearchParams({ ...(f ? { f } : {}), ...(sp.u ? { u: sp.u } : {}), ...p });
    for (const [k, v] of [...q.entries()]) if (!v) q.delete(k);
    return `/crm/ai/tests?${q}`;
  };

  return (
    <>
      <SectionTabs title="AI-менеджер" tabs={aiTabs(user)} current="/crm/ai/tests" />
      <div className="kpis">
        <div className="card kpi"><span className="muted small">Тестов</span><b>{rows.length}</b></div>
        <div className="card kpi"><span className="muted small">Ответов AI</span><b>{totals.ai}</b></div>
        <div className="card kpi"><span className="muted small">👍 Хороших</span><b className={totals.good ? 'gold' : ''}>{totals.good}</b></div>
        <div className="card kpi"><span className="muted small">👎 Плохих</span><b className={totals.bad ? 'warn' : ''}>{totals.bad}</b></div>
      </div>
      <div className="wrap-row" style={{ gap: 8 }}>
        {FILTERS.map(([k, l]) => <Link key={k} className={`chip${f === k ? ' on' : ''}`} href={href({ f: k, c: '' })}>{l}</Link>)}
        <span style={{ width: 12 }} />
        <Link className={`chip${!sp.u ? ' on' : ''}`} href={href({ u: '', c: '' })}>Все сотрудники</Link>
        {authors.map((a) => <Link key={a} className={`chip${sp.u === a ? ' on' : ''}`} href={href({ u: a, c: '' })}>{users.get(a)?.fullName ?? 'сотрудник'}</Link>)}
        <div className="grow" />
        <a className="btn btn-quiet btn-sm" href={`/api/export/ai-tests${f || sp.u ? `?${new URLSearchParams({ ...(f ? { f } : {}), ...(sp.u ? { u: sp.u } : {}) })}` : ''}`}>Выгрузить в Excel</a>
      </div>

      <div className="wrap-row" style={{ alignItems: 'flex-start', gap: 16 }}>
        <section className="card pad stack" style={{ flex: '1 1 320px', maxWidth: 420 }}>
          {rows.length ? (
            <ul className="list">
              {rows.map((r) => (
                <li key={r.c.id} style={{ alignItems: 'flex-start' }}>
                  <Link href={href({ c: r.c.id })} aria-current={r.c.id === sp.c ? 'page' : undefined} className="grow small">
                    <strong>{users.get(r.author)?.fullName ?? 'Сотрудник'}</strong> · {fmtDateTime(r.c.createdAt)}<br />
                    <span className="muted">«{r.first.slice(0, 60)}»</span>
                  </Link>
                  <span className="small" style={{ whiteSpace: 'nowrap' }}>{r.good ? <span className="ok">👍{r.good} </span> : null}{r.bad ? <span className="warn">👎{r.bad} </span> : null}{r.unrated ? <span className="muted">· {r.unrated} без оценки</span> : null}</span>
                </li>
              ))}
            </ul>
          ) : <p className="muted small">Тестов пока нет.</p>}
        </section>
        <section className="card pad stack" style={{ flex: '3 1 480px' }}>
          {open ? (
            <>
              <h2>{users.get(authorOf(open.threadKey))?.fullName ?? 'Сотрудник'} · {src.emulate === 'ig' ? 'Instagram' : 'Telegram'} · {open.subtype === 'comment' ? 'комментарий' : 'личные сообщения'}</h2>
              {src.post ? <p className="small muted">Публикация: {src.post}</p> : null}
              <AiTestChat messages={open.messages} canRate users={users} />
            </>
          ) : <p className="muted">Выберите тест слева. Плохие ответы с вариантом «как надо» — главный материал для доработки инструкций.</p>}
        </section>
      </div>
    </>
  );
}
