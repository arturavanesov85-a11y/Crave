// Расписание уведомлений: сервер вызывает этот адрес каждые 5 минут (cron на сервере).
// Ключ в заголовке x-cron-key защищает от посторонних вызовов.
import { NextResponse } from 'next/server';
import { tick } from '@/lib/notify';
import { syncAvitoChats } from '@/lib/avito-api';
import { runQueue } from '@/lib/ai/jobs';
import { kbMaintenance } from '@/lib/ai/kb';

export async function POST(req: Request) {
  const key = process.env.CRON_SECRET;
  if (!key || req.headers.get('x-cron-key') !== key) return new NextResponse('forbidden', { status: 403 });
  const done = await tick();
  // Сообщения с Авито — запасной путь, если вебхук Авито не дошёл.
  const avito = await syncAvitoChats().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  // Очередь AI-менеджера — запасной путь, если процесс перезапускался и таймер не сработал.
  const ai = await runQueue().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  // База знаний: эмбеддинги для новых фрагментов, раз в неделю — обновление страниц сайтов.
  const kb = await kbMaintenance().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  return NextResponse.json({ ok: true, sent: done, avito, ai, kb });
}
