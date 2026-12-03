// Прайс-лист для Яндекс Бизнеса. Адрес указывается в кабинете: О компании → Товары и услуги → источник «YML-фид».
// В фиде — машины, отправленные в Яндекс кнопкой в карточке; скрытие с сайта на фид не влияет.
// ?only=rental или ?only=sale — только аренда или только продажа (если у направлений разные карточки).
import { yandexYml } from '@/lib/yandex';
import { yandexOffers } from '@/lib/yandex-offers';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { origin, searchParams } = new URL(req.url);
  const body = Buffer.from(yandexYml((await yandexOffers(origin, searchParams.get('only'))).filter((o) => o.on)), 'utf8');
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store' } });
}
