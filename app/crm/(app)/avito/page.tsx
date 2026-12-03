import { headers } from 'next/headers';
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { adFromCar, avitoProblems } from '@/lib/avito';
import { CopyLink } from '@/components/crm/CopyLink';
import { db } from '@/lib/db';
import { SALE_STATUS } from '@/lib/sales';
import { DIRECTION_URLS } from '@/lib/site';

export const metadata = { title: 'Авито' };

export default async function AvitoPage() {
  await requireUser('sales.catalog');
  const h = await headers();
  const base = DIRECTION_URLS.sales.startsWith('http') ? DIRECTION_URLS.sales.replace(/\/$/, '') : `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
  const key = process.env.AVITO_FEED_KEY;
  const cars = await db.saleCar.findMany({ where: { status: { in: ['published', 'reserved'] } }, orderBy: { sortOrder: 'asc' } });
  // Те же правила, что в самом файле (/api/avito/feed).
  const rows = await Promise.all(cars.map(async (c) => ({ c, live: c.avitoStatus === 'live', problems: c.avitoStatus === 'live' ? await avitoProblems(c, adFromCar(c)) : [] })));
  const inFile = rows.filter((r) => r.live && !r.problems.length).length;
  return (
    <>
      <div className="toolbar"><h1>Авито</h1></div>
      <section className="card pad stack" style={{ gap: 14 }}>
        <h2>Ссылка для автозагрузки</h2>
        <p className="text-2 small">Вставляется в кабинете Авито: «Автозагрузка» → настройки → ссылка на файл. Файл всегда собирается из свежих данных CRM.</p>
        <CopyLink label="Ссылка на файл" url={`${base}/api/avito/feed${key ? `?key=${encodeURIComponent(key)}` : ''}`} />
      </section>
      <section className="card pad stack" style={{ gap: 12 }}>
        <h2>В файле сейчас · {inFile}</h2>
        <div className="table-box">
          <table className="table">
            <thead><tr><th>Машина</th><th>Статус</th><th>В файле</th></tr></thead>
            <tbody>
              {rows.map(({ c, live, problems }) => (
                <tr key={c.id}>
                  <td><Link href={`/crm/sales-cars/${c.id}`} style={{ fontWeight: 600 }}>{c.title}, {c.year}</Link></td>
                  <td className="small">{SALE_STATUS[c.status]}</td>
                  <td className="small">{!live ? <span className="muted">нет — не отправлена на Авито</span> : problems.length ? <span className="warn">нет — {problems.join('; ')}</span> : <span className="gold">да</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length ? <p className="muted pad">Нет машин в продаже.</p> : null}
        </div>
        <p className="muted small">Отправить машину на Авито или снять её можно в карточке автомобиля.</p>
      </section>
    </>
  );
}
