// База знаний AI-менеджера: документы, файлы и страницы сайтов, проверка поиска (п. 13, 15.4 ТЗ).
import { headers } from 'next/headers';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { fmtDate, fmtDateTime } from '@/lib/dates';
import { ActionDialog, ActionForm } from '@/components/crm/ActionForm';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { aiTabs } from '@/lib/crm-sections';
import { searchKb } from '@/lib/ai/kb';
import { ensureDefaultKb } from '@/lib/ai/kb-defaults';
import { aiSetting } from '@/lib/ai/settings';
import { providerReady } from '@/lib/ai/llm';
import { kbAddAction, kbEditAction, kbEmbedAction, kbSitePagesAction } from '../../../ai-actions';

export const metadata = { title: 'База знаний AI' };

const KIND: Record<string, string> = { manual: 'Текст', file: 'Файл', url: 'Страница сайта' };
const day = (d: Date | null) => (d ? new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10) : '');

function DocFields({ title, priority, reviewAt }: { title?: string; priority?: number; reviewAt?: Date | null }) {
  return (
    <div className="wrap-row">
      <label className="field" style={{ flex: '2 1 240px' }}>Название<input className="input" name="title" defaultValue={title} placeholder="Например: Условия trade-in" /></label>
      <label className="field" style={{ flex: '0 1 120px' }}>Приоритет<input className="input" name="priority" defaultValue={String(priority ?? 0)} inputMode="numeric" title="Чем выше, тем раньше в поиске; 0 — обычный" /></label>
      <label className="field" style={{ flex: '1 1 170px' }}>Пересмотреть до<input className="input" type="date" name="reviewAt" defaultValue={day(reviewAt ?? null)} title="После этой даты AI будет предупреждать, что сведения могут быть устаревшими" /></label>
    </div>
  );
}

export default async function Kb({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser('ai.manage');
  const { q } = await searchParams;
  await ensureDefaultKb(); // сведения CRAVE по умолчанию — один раз
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
  const [docs, chunkCounts, embedded, total, sale, rental, models] = await Promise.all([
    db.kbDoc.findMany({ orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }] }),
    db.kbChunk.groupBy({ by: ['docId'], _count: { _all: true } }),
    db.kbChunk.count({ where: { embedding: { not: null } } }),
    db.kbChunk.count(),
    db.saleCar.count({ where: { status: { in: ['published', 'reserved'] } } }),
    db.vehicle.count({ where: { isPublished: true } }),
    aiSetting('models'),
  ]);
  const chunks = new Map(chunkCounts.map((c) => [c.docId, c._count._all]));
  const result = q ? await searchKb(q, 5) : null;
  const ready = providerReady(models.provider);
  const now = new Date();

  return (
    <>
      <SectionTabs title="AI-менеджер" tabs={aiTabs(user)} current="/crm/ai/kb" />

      <section className="card pad stack">
        <div className="row">
          <h2>База знаний · {docs.length}</h2>
          <span className="wrap-row">
            <ActionDialog label="+ Текст" title="Добавить текст" action={kbAddAction} submit="Добавить" hidden={{ kind: 'manual' }} variant="primary">
              <DocFields />
              <label className="field">Текст<textarea className="input" name="text" rows={10} required placeholder="Условия, ответы на частые вопросы, правила работы с возражениями…" /></label>
            </ActionDialog>
            <ActionDialog label="+ Файлы" title="Загрузить файлы" action={kbAddAction} submit="Загрузить" hidden={{ kind: 'file' }} description="PDF (с текстом, не скан), DOCX, XLSX, CSV, TXT — до 15 МБ. Несколько файлов — название берётся из имени файла.">
              <DocFields />
              <label className="field">Файлы<input className="input" type="file" name="files" multiple required accept=".pdf,.docx,.xlsx,.csv,.txt,.md" style={{ paddingTop: 10 }} /></label>
            </ActionDialog>
            <ActionDialog label="+ Страница сайта" title="Добавить страницу" action={kbAddAction} submit="Загрузить" hidden={{ kind: 'url' }} description="Только утверждённые страницы. Обновляется автоматически раз в неделю.">
              <DocFields />
              <label className="field">Адрес<input className="input" name="url" required placeholder="https://crave-rental.ru/usloviya-arendy" /></label>
            </ActionDialog>
          </span>
        </div>
        <div className="wrap-row small">
          <span className="tag">Фрагментов: {total}</span>
          <span className={`tag ${total && embedded === total ? 'ok' : 'warn'}`}>Смысловой поиск: {total ? `${Math.round((embedded / total) * 100)}%` : '—'}{ready ? '' : ' (нет ключа модели — работает поиск по словам)'}</span>
          <span className="tag ok">Каталог: {sale} в продаже, {rental} в прокате — читается из CRM напрямую</span>
        </div>
        <p className="muted small">Машины, цены и свободные даты в базу знаний добавлять не нужно: AI берёт их из CRM в момент ответа, поэтому они всегда актуальны. Сюда — условия, правила, ответы на частые вопросы, сведения о компании.</p>
        <div className="wrap-row">
          <ActionForm action={kbSitePagesAction} hidden={{ origin }} submit="Загрузить страницы сайтов CRAVE" variant="quiet" />
          {ready && total && embedded < total ? <ActionForm action={kbEmbedAction} submit="Включить смысловой поиск для всех фрагментов" variant="quiet" /> : null}
        </div>
      </section>

      <section className="card pad stack">
        <h2>Проверить поиск</h2>
        <form className="wrap-row" action="/crm/ai/kb">
          <input className="input" name="q" defaultValue={q} placeholder="Вопрос клиента, например: можно ли выехать на машине в другой город?" style={{ flex: '1 1 320px' }} />
          <button className="btn btn-primary btn-sm" type="submit">Найти</button>
        </form>
        {result ? (
          result.hits.length ? (
            <ul className="list">
              {result.hits.map((hit, i) => (
                <li key={i} style={{ alignItems: 'flex-start' }}>
                  <span className="tag" style={{ flex: '0 0 auto' }}>{hit.score}</span>
                  <span className="grow small"><strong>{hit.title}</strong>{hit.stale ? <span className="warn"> · устарело</span> : null}<br /><span className="muted" style={{ whiteSpace: 'pre-line' }}>{hit.text.slice(0, 600)}</span></span>
                </li>
              ))}
            </ul>
          ) : <p className="muted small">Ничего не найдено — AI ответит, что уточнит у специалиста.</p>
        ) : null}
        {result ? <p className="muted small">Поиск: {result.mode === 'semantic' ? 'смысловой' : 'по словам'}. Так AI увидит базу знаний перед ответом; сам ответ можно проверить в «Песочнице».</p> : null}
      </section>

      {docs.length ? (
        <section className="card pad stack">
          <ul className="list">
            {docs.map((d) => (
              <li key={d.id} style={{ alignItems: 'flex-start' }}>
                <span className="grow small">
                  <strong>{d.title}</strong> <span className="tag">{KIND[d.kind] ?? d.kind}</span>{d.priority ? <span className="tag gold" style={{ marginLeft: 4 }}>приоритет {d.priority}</span> : null}
                  {d.reviewAt && d.reviewAt < now ? <span className="tag warn" style={{ marginLeft: 4 }}>устарело с {fmtDate(d.reviewAt)}</span> : null}
                  <br />
                  <span className="muted">{chunks.get(d.id) ?? 0} фрагм. · обновлено {fmtDateTime(d.updatedAt)}{d.kind === 'url' && d.syncedAt ? ` · проверено ${fmtDateTime(d.syncedAt)}` : ''}{d.source && d.kind !== 'manual' ? ` · ${d.source}` : ''}</span>
                  {d.error ? <><br /><span className="warn">{d.error}</span></> : null}
                </span>
                <span className="wrap-row">
                  <ActionDialog label="Изменить" title={d.title} action={kbEditAction} submit="Сохранить" hidden={{ id: d.id }}>
                    <DocFields title={d.title} priority={d.priority} reviewAt={d.reviewAt} />
                    {d.kind !== 'url' ? <label className="field">Текст<textarea className="input" name="text" rows={14} defaultValue={d.text} /></label> : <pre className="small muted" style={{ whiteSpace: 'pre-wrap', maxHeight: 300, overflow: 'auto' }}>{d.text.slice(0, 4000)}</pre>}
                  </ActionDialog>
                  {d.kind === 'url' ? <ActionForm action={kbEditAction} hidden={{ id: d.id, do: 'resync' }} submit="Обновить" variant="quiet" /> : null}
                  <ActionForm action={kbEditAction} hidden={{ id: d.id, do: 'delete' }} submit="Удалить" variant="quiet" confirm={`Удалить «${d.title}» из базы знаний?`} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
