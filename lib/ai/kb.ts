// База знаний (п. 13 ТЗ): документы → фрагменты → поиск перед ответом (RAG).
// Поиск гибридный: по словам всегда, плюс смысловой по эмбеддингам, когда подключена модель.
// Машины, цены и свободные даты в базу знаний не копируются — их инструменты читают из CRM напрямую.
import { db, json } from '@/lib/db';
import { audit } from '@/lib/orders';
import { embed, providerReady } from './llm';
import { aiSetting } from './settings';
import { fileText, tidy, urlText } from './kb-extract';

const CHUNK = 900; // символов во фрагменте
const OVERLAP = 150;

/** Разбить текст на фрагменты по абзацам, с перекрытием, чтобы мысль не рвалась на границе. */
export function chunkText(text: string, size = CHUNK, overlap = OVERLAP): string[] {
  const paras = tidy(text).split(/\n{2,}|\n(?=[#•\-–—]|\d+[.)] )/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = cur.length > overlap ? cur.slice(-overlap).replace(/^\S*\s/, '') : '';
  };
  for (const p of paras) {
    if (p.length > size) {
      // Длинный абзац — по предложениям.
      for (const s of p.split(/(?<=[.!?…])\s+/)) {
        if ((cur + ' ' + s).length > size && cur) push();
        cur += (cur ? ' ' : '') + s;
      }
      continue;
    }
    if ((cur + '\n' + p).length > size && cur) push();
    cur += (cur ? '\n' : '') + p;
  }
  if (cur.trim() && (!out.length || !out[out.length - 1].endsWith(cur.trim()))) out.push(cur.trim());
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim();
/** Основа слова: первые 5 букв (грубо, но для русских окончаний работает). */
const STOP = new Set('можно ли как есть что для это или мне вас вам нас нам все при без под над про чем где когда какой какая какие если уже еще тоже также будет было быть есть the and for are you'.split(' '));
const stems = (s: string) => [...new Set(norm(s).split(' ').filter((w) => w.length >= 3 && !STOP.has(w)).map((w) => (w.length > 5 ? w.slice(0, 5) : w)))];

export function cosine(a: number[], b: number[]) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// ---------- Документы ----------

type DocInput = { title: string; kind: 'manual' | 'file' | 'url'; source?: string | null; text: string; priority?: number; reviewAt?: Date | null };

export async function addDoc(input: DocInput, actorId: string | null) {
  const text = tidy(input.text);
  if (text.length < 20) throw new Error('Слишком мало текста');
  const doc = await db.kbDoc.create({ data: { title: input.title.slice(0, 200), kind: input.kind, source: input.source ?? null, text, priority: input.priority ?? 0, reviewAt: input.reviewAt ?? null, authorId: actorId, status: 'pending' } });
  await audit(db, actorId, 'ai.kb.add', 'kb_doc', doc.id, { title: doc.title, kind: doc.kind });
  await indexDoc(doc.id);
  return doc.id;
}

export async function updateDoc(id: string, patch: Partial<DocInput>, actorId: string | null) {
  const data: Record<string, unknown> = {};
  if (patch.title !== undefined) data.title = patch.title.slice(0, 200);
  if (patch.text !== undefined) data.text = tidy(patch.text);
  if (patch.priority !== undefined) data.priority = patch.priority;
  if (patch.reviewAt !== undefined) data.reviewAt = patch.reviewAt;
  await db.kbDoc.update({ where: { id }, data });
  await audit(db, actorId, 'ai.kb.update', 'kb_doc', id, { fields: Object.keys(data) });
  if (patch.text !== undefined) await indexDoc(id);
}

export async function deleteDoc(id: string, actorId: string | null) {
  const doc = await db.kbDoc.delete({ where: { id } });
  await audit(db, actorId, 'ai.kb.delete', 'kb_doc', id, { title: doc.title });
}

export async function addFile(name: string, buf: Buffer, opts: { title?: string; priority?: number; reviewAt?: Date | null }, actorId: string | null) {
  const text = await fileText(name, buf);
  return addDoc({ title: opts.title || name.replace(/\.[^.]+$/, ''), kind: 'file', source: name, text, priority: opts.priority, reviewAt: opts.reviewAt }, actorId);
}

export async function addUrl(url: string, opts: { title?: string; priority?: number; reviewAt?: Date | null }, actorId: string | null) {
  const page = await urlText(url);
  return addDoc({ title: opts.title || page.title || url, kind: 'url', source: url, text: page.text, priority: opts.priority, reviewAt: opts.reviewAt }, actorId);
}

/** Обновить страницу сайта (кнопка «Обновить» и еженедельно по расписанию). */
export async function resyncUrl(id: string, actorId: string | null) {
  const doc = await db.kbDoc.findUniqueOrThrow({ where: { id } });
  if (doc.kind !== 'url' || !doc.source) throw new Error('Обновлять можно только страницы сайтов');
  try {
    const page = await urlText(doc.source);
    if (tidy(page.text) !== doc.text) await db.kbDoc.update({ where: { id }, data: { text: tidy(page.text) } });
    await indexDoc(id);
    await audit(db, actorId, 'ai.kb.resync', 'kb_doc', id);
  } catch (e) {
    // Старый текст остаётся в поиске; следующая попытка — через неделю, ошибка видна в CRM.
    await db.kbDoc.update({ where: { id }, data: { syncedAt: new Date(), error: `Не удалось обновить страницу: ${e instanceof Error ? e.message : String(e)}` } });
    throw e;
  }
}

/** Разбить документ на фрагменты и, если модель подключена, посчитать эмбеддинги. */
export async function indexDoc(id: string) {
  const doc = await db.kbDoc.findUniqueOrThrow({ where: { id } });
  const parts = chunkText(`${doc.title}\n\n${doc.text}`);
  await db.$transaction([db.kbChunk.deleteMany({ where: { docId: id } }), db.kbChunk.createMany({ data: parts.map((text, idx) => ({ docId: id, idx, text })) })]);
  await db.kbDoc.update({ where: { id }, data: { status: 'ready', error: null, syncedAt: new Date() } });
  await embedMissing({ docId: id }).catch(async (e) => {
    // Без ключа модели работает поиск по словам; смысловой включится, когда появится ключ.
    await db.kbDoc.update({ where: { id }, data: { error: `Смысловой поиск пока не подключён: ${e instanceof Error ? e.message : e}` } });
  });
}

/** Посчитать эмбеддинги фрагментов, у которых их нет (или они от другой модели). Вызывается и по расписанию. */
export async function embedMissing(opts: { docId?: string; limit?: number } = {}) {
  const s = await aiSetting('models');
  if (!providerReady(s.provider)) throw new Error('не задан ключ модели');
  const model = `${s.provider}:${s[s.provider].embed}`;
  const rows = await db.kbChunk.findMany({ where: { ...(opts.docId ? { docId: opts.docId } : {}), OR: [{ embedding: null }, { model: { not: model } }] }, take: opts.limit ?? 500, select: { id: true, text: true } });
  for (let i = 0; i < rows.length; i += 32) {
    const batch = rows.slice(i, i + 32);
    const r = await embed(batch.map((b) => b.text), 'doc');
    await db.$transaction(batch.map((b, j) => db.kbChunk.update({ where: { id: b.id }, data: { embedding: JSON.stringify(r.vectors[j].map((x) => Math.round(x * 1e5) / 1e5)), model: r.model } })));
  }
  if (opts.docId) await db.kbDoc.update({ where: { id: opts.docId }, data: { error: null } });
  return rows.length;
}

// ---------- Поиск ----------

export type KbHit = { docId: string; title: string; text: string; score: number; updatedAt: Date; stale: boolean; source: string | null };

/**
 * Найти фрагменты под вопрос. Смысловой поиск, если есть эмбеддинги той же модели, иначе по словам.
 * Приоритет документа добавляет вес; устаревшие (после даты пересмотра) помечаются.
 */
export async function searchKb(query: string, k = 4): Promise<{ hits: KbHit[]; mode: 'semantic' | 'keywords' }> {
  const chunks = await db.kbChunk.findMany({ where: { doc: { status: 'ready' } }, include: { doc: { select: { id: true, title: true, priority: true, updatedAt: true, reviewAt: true, source: true } } } });
  if (!chunks.length) return { hits: [], mode: 'keywords' };

  // По словам: доля основ запроса, найденных во фрагменте, с весом редкости слова.
  const q = stems(query);
  const df = new Map(q.map((t) => [t, chunks.filter((c) => norm(c.text).includes(t)).length]));
  const kw = (text: string) => {
    if (!q.length) return 0;
    const t = norm(text);
    let s = 0, max = 0;
    for (const term of q) {
      // Слова, которых нет нигде в базе, ничего не говорят о фрагменте — не учитываем их.
      if (!df.get(term)) continue;
      const idf = Math.log(1 + chunks.length / (1 + (df.get(term) ?? 0)));
      max += idf;
      if (t.includes(term)) s += idf;
    }
    return max ? s / max : 0;
  };

  let qv: number[] | null = null, model: string | null = null;
  const withVectors = chunks.filter((c) => c.embedding);
  if (withVectors.length) {
    try {
      const r = await embed([query], 'query');
      qv = r.vectors[0];
      model = r.model.replace('text-search-query', 'text-search-doc');
    } catch {
      qv = null; // модель недоступна — ищем по словам
    }
  }
  const now = new Date();
  const scored = chunks.map((c) => {
    const k1 = kw(c.text);
    const vec = qv && c.embedding && c.model === model ? cosine(qv, json<number[]>(c.embedding, [])) : null;
    const base = vec != null ? 0.75 * vec + 0.25 * k1 : k1;
    return { c, score: base + 0.03 * c.doc.priority };
  });
  const minScore = qv ? 0.3 : 0.25;
  const perDoc = new Map<string, number>();
  const hits: KbHit[] = [];
  for (const { c, score } of scored.sort((a, b) => b.score - a.score)) {
    if (score < minScore || hits.length >= k) break;
    const n = perDoc.get(c.doc.id) ?? 0;
    if (n >= 2) continue; // не больше двух фрагментов из одного документа
    perDoc.set(c.doc.id, n + 1);
    hits.push({ docId: c.doc.id, title: c.doc.title, text: c.text, score: Math.round(score * 100) / 100, updatedAt: c.doc.updatedAt, stale: Boolean(c.doc.reviewAt && c.doc.reviewAt < now), source: c.doc.source });
  }
  return { hits, mode: qv ? 'semantic' : 'keywords' };
}

/** Страницы сайтов CRAVE, которые предлагается загрузить в базу знаний одной кнопкой. */
export function sitePages(origins: { rental: string; sales: string; service: string }) {
  return [
    { url: `${origins.rental}/usloviya-arendy`, title: 'Условия аренды', priority: 5 },
    { url: `${origins.rental}/ceny`, title: 'Цены проката', priority: 3 },
    { url: `${origins.rental}/avtopark`, title: 'Автопарк проката', priority: 2 },
    { url: `${origins.rental}/kontakty`, title: 'Контакты', priority: 3 },
    { url: `${origins.rental}/`, title: 'Прокат — главная', priority: 1 },
    { url: `${origins.sales}/`, title: 'Автосалон — главная', priority: 1 },
    { url: `${origins.service}/`, title: 'Сервис — главная', priority: 1 },
  ];
}

/**
 * AI изучает сайты CRAVE сам: страницы из sitePages() добавляются в базу знаний один раз (удалённую сотрудником
 * страницу не возвращаем), дальше обновляются еженедельно. Только когда адреса сайтов заданы полностью (сервер).
 */
export async function ensureSitePages() {
  const { DIRECTION_URLS } = await import('@/lib/site');
  const bases = [DIRECTION_URLS.rental, DIRECTION_URLS.sales, DIRECTION_URLS.service];
  if (!bases.every((b) => /^https?:\/\//.test(b))) return 0;
  const o = (b: string) => b.replace(/\/$/, '');
  const have = new Set((await db.kbDoc.findMany({ where: { kind: 'url' }, select: { source: true } })).map((d) => d.source));
  let added = 0;
  for (const p of sitePages({ rental: o(DIRECTION_URLS.rental), sales: o(DIRECTION_URLS.sales), service: o(DIRECTION_URLS.service) })) {
    const key = `kb-site:${p.url}`;
    if (have.has(p.url) || (await db.notification.findUnique({ where: { key } }))) continue;
    await addUrl(p.url, { title: p.title, priority: p.priority }, null);
    await db.notification.create({ data: { key } });
    added++;
  }
  return added;
}

/** Обслуживание по расписанию (cron каждые 5 минут): недостающие эмбеддинги, еженедельное обновление страниц. */
export async function kbMaintenance() {
  let embedded = 0, resynced = 0;
  const { ensureDefaultKb } = await import('./kb-defaults');
  await ensureDefaultKb();
  await ensureSitePages().catch((e) => console.warn('[kb] страницы сайтов:', e instanceof Error ? e.message : e));
  const s = await aiSetting('models');
  if (providerReady(s.provider) && (await db.kbChunk.count({ where: { embedding: null } }))) embedded = await embedMissing({ limit: 200 }).catch(() => 0);
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000);
  const due = await db.kbDoc.findMany({ where: { kind: 'url', OR: [{ syncedAt: null }, { syncedAt: { lt: weekAgo } }] }, take: 3, select: { id: true } });
  for (const d of due) {
    try {
      await resyncUrl(d.id, null);
      resynced++;
    } catch {
      /* ошибка сохранена в документе, видна в CRM */
    }
  }
  return { embedded, resynced };
}
