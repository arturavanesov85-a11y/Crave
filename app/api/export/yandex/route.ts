// Прайс-лист для Яндекс Бизнеса в Excel — для ручной загрузки: «Товары и услуги» → «Загрузить XLS/YML».
// ?id=…&id=… — выбранные в разделе «Площадки → Яндекс» машины. Данные те же, что в YML-фиде.
import { currentUser } from '@/lib/auth';
import { yandexAccess } from '@/lib/permissions';
import { yandexOffers, yandexXlsx } from '@/lib/yandex-offers';

export async function GET(req: Request) {
  const { origin, searchParams } = new URL(req.url);
  const user = await currentUser();
  const only = user && yandexAccess(user);
  if (!only) return new Response('Нет доступа', { status: 403 });
  const ids = searchParams.getAll('id');
  const offers = (await yandexOffers(origin, only)).filter((o) => ids.includes(o.id));
  if (!offers.length) return new Response('Не выбрано ни одной машины', { status: 400 });
  const buf = await yandexXlsx(offers);
  return new Response(new Uint8Array(buf as ArrayBuffer), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="yandex-${new Date().toISOString().slice(0, 10)}.xlsx"`, 'Cache-Control': 'no-store' } });
}
