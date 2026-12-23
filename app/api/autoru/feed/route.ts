// Файл выгрузки (фид) для Авто.ру. Адрес указывается в кабинете Авто.ру → Фиды → «Легковые с пробегом», тип загрузки «Автоматический».
// В файл попадают машины салона, отправленные на Авто.ру из CRM и не проданные. Чтобы убранные из файла
// машины снимались с Авто.ру, в настройках фида нужно отметить «Удалять объявления».
import { db } from '@/lib/db';
import { autoTexts } from '@/lib/site-settings';
import { autoruCarXml, autoruMatch, autoruProblems, autoruSet } from '@/lib/autoru';
import { DIRECTION_URLS } from '@/lib/site';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const key = process.env.AVITO_FEED_KEY;
  if (key && new URL(req.url).searchParams.get('key') !== key) return new Response('Нет доступа', { status: 403 });
  const base = DIRECTION_URLS.sales.startsWith('http') ? DIRECTION_URLS.sales.replace(/\/$/, '') : new URL(req.url).origin;
  const cars = (await db.saleCar.findMany({ where: { status: { not: 'sold' } }, orderBy: { sortOrder: 'asc' } })).filter((c) => autoruSet(c).on);
  const company = (await autoTexts())['auto.adCompany'];
  const items: string[] = [];
  for (const c of cars) {
    const match = await autoruMatch(c);
    if (!match.mod || autoruProblems(c, match).length) continue;
    items.push(autoruCarXml(c, match.mod, (p) => `${base}/api/avito/photo${p.replace(/\.[a-z]+$/i, '')}.jpg`, company));
  }
  const xml = `<?xml version="1.0" encoding="utf-8"?>\n<data>\n<cars>\n${items.join('\n')}\n</cars>\n</data>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' } });
}
