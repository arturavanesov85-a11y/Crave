// Цены для кабинета проката Яндекса: принимает файл из кабинета и соответствие категорий машинам.
// Без save=1 — предпросмотр (JSON), с save=1 — готовый файл; соответствие при этом запоминается.
import { currentUser } from '@/lib/auth';
import { publicVehicles } from '@/lib/catalog';
import { db, json } from '@/lib/db';
import { yandexAccess } from '@/lib/permissions';
import { fillPricing } from '@/lib/yandex-prokat';

const KEY = 'yandexProkat.map';

export async function POST(req: Request) {
  const user = await currentUser();
  const access = user && yandexAccess(user);
  if (!access || access === 'sale') return Response.json({ error: 'Нет доступа' }, { status: 403 });
  const fd = await req.formData();
  const f = fd.get('file');
  if (!(f instanceof File) || !f.size) return Response.json({ error: 'Выберите файл' }, { status: 400 });
  if (f.size > 5_000_000) return Response.json({ error: 'Файл слишком большой' }, { status: 400 });
  const [vehicles, saved] = await Promise.all([publicVehicles(), db.siteSetting.findUnique({ where: { key: KEY } })]);
  const map = { ...json<Record<string, string>>(saved?.value ?? null, {}), ...json<Record<string, string>>(String(fd.get('map') ?? ''), {}) };
  try {
    const r = await fillPricing(Buffer.from(await f.arrayBuffer()), vehicles, map);
    if (fd.get('save') !== '1') return Response.json({ categories: r.categories });
    const value = JSON.stringify({ ...map, ...Object.fromEntries(r.categories.map((c) => [c.name, c.vehicleId])) });
    await db.siteSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
    return new Response(new Uint8Array(r.file), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store' } });
  } catch (e) {
    const m = e instanceof Error && /[а-я]/i.test(e.message) ? e.message : 'Не удалось прочитать файл. Нужен Excel (.xlsx), скачанный из кабинета Яндекса';
    return Response.json({ error: m }, { status: 400 });
  }
}
