// Очередь задач AI-менеджера в базе (таблица AiJob) — без Redis.
// • dedupe: одно событие (например, вебхук с тем же id) ставится один раз — защита от повторной обработки;
// • key: задачи одного диалога выполняются строго по очереди — сохраняется порядок сообщений;
// • повтор с нарастающей паузой при сбое (CRM, канал, модель недоступны), после исчерпания попыток — сигнал в CRM;
// • задачи переживают перезапуск сервера: «зависшие» в работе возвращаются в очередь.
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';

export type JobHandler = (payload: any, job: { id: string; attempts: number; key: string | null }) => Promise<void>;
const handlers = new Map<string, JobHandler>();

/** Регистрация обработчика типа задачи (вызывается при загрузке модуля канала или ядра). */
export function onJob(kind: string, fn: JobHandler) {
  handlers.set(kind, fn);
}

export const MAX_ATTEMPTS = 6;
const STALE_MS = 5 * 60_000; // задача «в работе» дольше — процесс упал, возвращаем в очередь
/** Пауза перед повтором: 15 с, 1 мин, 4 мин, 16 мин, ~1 ч. */
export const backoffMs = (attempt: number) => Math.min(15_000 * 4 ** (attempt - 1), 60 * 60_000);

type Enqueue = { key?: string | null; dedupe?: string | null; delayMs?: number; runAt?: Date };

/** Поставить задачу. Возвращает null, если такая задача (dedupe) уже была — событие обработано раньше. */
export async function enqueue(kind: string, payload: unknown, opts: Enqueue = {}) {
  const runAt = opts.runAt ?? new Date(Date.now() + (opts.delayMs ?? 0));
  try {
    const job = await db.aiJob.create({ data: { kind, payload: JSON.stringify(payload ?? null), key: opts.key ?? null, dedupe: opts.dedupe ?? null, runAt } });
    kick(runAt.getTime() - Date.now());
    return job;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
    throw e;
  }
}

/**
 * Перенести срок задачи с тем же ключом и видом, если она ещё ждёт (склейка сообщений: новое сообщение клиента
 * сдвигает ответ на паузу вперёд). Если ждущей нет — ставит новую.
 */
export async function debounce(kind: string, key: string, payload: unknown, delayMs: number) {
  const runAt = new Date(Date.now() + delayMs);
  const waiting = await db.aiJob.findFirst({ where: { kind, key, status: 'pending' }, orderBy: { createdAt: 'desc' } });
  if (waiting) {
    await db.aiJob.update({ where: { id: waiting.id }, data: { runAt, payload: JSON.stringify(payload ?? null) } });
    kick(delayMs);
    return waiting;
  }
  return enqueue(kind, payload, { key, runAt });
}

let timer: ReturnType<typeof setTimeout> | null = null;
let timerAt = 0;
let running: Promise<number> | null = null;

/** Запустить обработку очереди через delayMs (в этом же процессе). Запасной путь — cron раз в 5 минут. */
export function kick(delayMs = 0) {
  if (process.env.AI_QUEUE_INLINE === '0') return; // тесты и скрипты — вручную
  const at = Date.now() + Math.max(0, delayMs);
  if (timer && timerAt <= at) return;
  if (timer) clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(() => {
    timer = null;
    runQueue().catch((e) => console.error('[ai-queue]', e instanceof Error ? e.message : e));
  }, Math.max(0, delayMs) + 50);
  timer.unref?.();
}

/** Выполнить готовые задачи. Возвращает число выполненных. Одновременно работает один проход в процессе. */
export function runQueue(limit = 50): Promise<number> {
  if (running) return running;
  running = drain(limit).finally(() => {
    running = null;
  });
  return running;
}

async function drain(limit: number) {
  const now = new Date();
  await db.aiJob.updateMany({ where: { status: 'running', lockedAt: { lt: new Date(now.getTime() - STALE_MS) } }, data: { status: 'pending', lockedAt: null } });
  let done = 0;
  for (let i = 0; i < limit; i++) {
    const job = await claimNext();
    if (!job) break;
    await execute(job);
    done++;
  }
  // Следующая отложенная задача — разбудить процесс к её сроку.
  const next = await db.aiJob.findFirst({ where: { status: 'pending' }, orderBy: { runAt: 'asc' }, select: { runAt: true } });
  if (next) kick(Math.min(next.runAt.getTime() - Date.now(), 5 * 60_000));
  return done;
}

/** Взять первую готовую задачу, у ключа которой нет задачи в работе и нет более ранней ждущей. */
async function claimNext() {
  const now = new Date();
  const candidates = await db.aiJob.findMany({ where: { status: 'pending', runAt: { lte: now } }, orderBy: [{ runAt: 'asc' }, { createdAt: 'asc' }], take: 20 });
  for (const c of candidates) {
    if (c.key) {
      const blocked = await db.aiJob.findFirst({
        where: { key: c.key, id: { not: c.id }, OR: [{ status: 'running' }, { status: 'pending', createdAt: { lt: c.createdAt } }] },
        select: { id: true },
      });
      if (blocked) continue;
    }
    // Захват с проверкой статуса — второй процесс эту же задачу не возьмёт.
    const r = await db.aiJob.updateMany({ where: { id: c.id, status: 'pending' }, data: { status: 'running', lockedAt: now, attempts: { increment: 1 } } });
    if (r.count === 1) return { ...c, attempts: c.attempts + 1 };
  }
  return null;
}

async function execute(job: { id: string; kind: string; payload: string; attempts: number; key: string | null }) {
  const fn = handlers.get(job.kind);
  try {
    if (!fn) throw new Error(`Нет обработчика задачи «${job.kind}»`);
    await fn(JSON.parse(job.payload), { id: job.id, attempts: job.attempts, key: job.key });
    await db.aiJob.update({ where: { id: job.id }, data: { status: 'done', doneAt: new Date(), lockedAt: null, error: null } });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const permanent = e instanceof PermanentError || job.attempts >= MAX_ATTEMPTS;
    await db.aiJob.update({
      where: { id: job.id },
      data: permanent ? { status: 'failed', lockedAt: null, error } : { status: 'pending', lockedAt: null, error, runAt: new Date(Date.now() + backoffMs(job.attempts)) },
    });
    if (permanent) {
      await db.aiAlert.create({ data: { kind: 'error', level: 'medium', text: `Задача «${job.kind}» не выполнена после ${job.attempts} попыток`, explanation: error.slice(0, 1000), recommendation: 'Проверьте подключение канала или модели в разделе «AI-менеджер» и повторите задачу.' } });
    }
  }
}

/** Ошибка, которую бессмысленно повторять (неверные данные, нет разрешения платформы). */
export class PermanentError extends Error {}

/** Вернуть неудавшуюся задачу в очередь (кнопка «Повторить» в CRM). */
export async function retryJob(id: string) {
  await db.aiJob.update({ where: { id }, data: { status: 'pending', attempts: 0, runAt: new Date(), error: null } });
  kick();
}

export async function queueStats() {
  const rows = await db.aiJob.groupBy({ by: ['status'], _count: { _all: true } });
  return Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<'pending' | 'running' | 'done' | 'failed', number>>;
}
