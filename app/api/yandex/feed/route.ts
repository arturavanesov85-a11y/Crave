// Прайс-лист для Яндекс Бизнеса. Адрес указывается в кабинете: О компании → Товары и услуги → источник «YML-фид».
// ?only=rental или ?only=sale — только аренда или только продажа (если у направлений разные карточки).
import { publicVehicles } from '@/lib/catalog';
import { publicSaleCars } from '@/lib/sales';
import { DIRECTION_URLS } from '@/lib/site';
import { rentalOffer, saleOffer, yandexYml } from '@/lib/yandex';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { origin, searchParams } = new URL(req.url);
  const only = searchParams.get('only');
  const abs = (u: string) => (u.startsWith('http') ? u : origin + u).replace(/\/$/, '');
  const rental = abs(DIRECTION_URLS.rental), sales = abs(DIRECTION_URLS.sales);
  // Фото на сайте в WebP — Яндексу отдаём JPEG тем же адресом, что и Авито.
  const photo = (p: string) => `${rental}/api/avito/photo${p.replace(/\.[a-z]+$/i, '')}.jpg`;
  const [vehicles, cars] = await Promise.all([only === 'sale' ? [] : publicVehicles(), only === 'rental' ? [] : publicSaleCars()]);
  const offers = [...vehicles.map((v) => rentalOffer(v, rental, photo)), ...cars.map((c) => saleOffer(c, sales, photo))].filter((o) => o !== null);
  const body = Buffer.from(yandexYml(offers), 'utf8');
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store' } });
}
