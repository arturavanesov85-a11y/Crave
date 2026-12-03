// Файл автозагрузки Авито для аккаунта проката (категория «Аренда авто»).
// В файле — машины, отправленные кнопкой «Отправить на Авито» в карточке. «Снять с Авито» убирает из файла, и Авито снимет объявление.
// Скрытие с сайта на файл не влияет.
import { rentAdXml, rentalAvito } from '@/lib/avito-rental';
import { DIRECTION_URLS } from '@/lib/site';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { origin, searchParams } = new URL(req.url);
  const key = process.env.AVITO_FEED_KEY;
  if (key && searchParams.get('key') !== key) return new Response('Нет доступа', { status: 403 });
  const base = DIRECTION_URLS.rental.startsWith('http') ? DIRECTION_URLS.rental.replace(/\/$/, '') : origin;
  const { terms, cars } = await rentalAvito();
  const photo = (p: string) => `${base}/api/avito/photo${p.replace(/\.[a-z]+$/i, '')}.jpg`;
  const ads = await Promise.all(cars.filter((c) => c.set.on && !c.problems.length).map((c) => rentAdXml(c.v, c.set, terms, c.photos, photo)));
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Ads formatVersion="3" target="Avito.ru">\n${ads.join('\n')}\n</Ads>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' } });
}
