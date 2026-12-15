import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import type { Platform } from '@/components/crm/PlatformTags';
import { adFromCar, avitoExtra, avitoProblems, saleAdId } from '@/lib/avito';
import { autoruMatch, autoruProblems, autoruSet } from '@/lib/autoru';
import { autoruPlatform } from '@/components/crm/AutoruSection';
import { avitoAds, avitoPlatform, findAd } from '@/lib/avito-status';
import { saleYandexProblem, yandexPlatform } from '@/lib/yandex';
import { yandexCards } from '@/lib/yandex-card';
import { db, json } from '@/lib/db';
import { fmtDate } from '@/lib/dates';
import { rub } from '@/lib/money';
import { DEAL_KIND, SALE_STATUS, SUPPLY } from '@/lib/sales';
import { DIRECTION_URLS } from '@/lib/site';
import { saleCarOrderAction, saleDealAction } from '../../sales-actions';
import { SaleCarsTable, type Row } from './SaleCarsTable';

export const metadata = { title: 'Авто в продаже' };

export default async function SaleCars() {
  await requireUser('sales.catalog');
  const cars = await db.saleCar.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], include: { deals: { where: { status: 'active' }, orderBy: { createdAt: 'desc' }, take: 1 } } });
  const managerIds = [...new Set(cars.flatMap((c) => c.deals.map((d) => d.managerId)))];
  const managers = new Map((await db.user.findMany({ where: { id: { in: managerIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));

  const ads = await avitoAds('sales');
  const cards = await yandexCards();

  const rows: Row[] = await Promise.all(cars.map(async (c) => {
    const d = c.deals[0];
    const platforms: Platform[] = [];
    if (c.supply === 'stock' && ['published', 'reserved'].includes(c.status)) platforms.push({ name: 'Сайт', title: 'Открыть на сайте автосалона', href: `${DIRECTION_URLS.sales.replace(/\/$/, '')}/${c.slug}` });
    const sent = c.avitoStatus === 'live', sold = c.status === 'sold', avitoId = avitoExtra(c).avitoId;
    const avito = avitoPlatform({ sent, sold, problems: sent && !sold ? await avitoProblems(c, adFromCar(c)) : [], ad: findAd(ads, saleAdId(c), avitoId), avitoId });
    const yandex = sold ? null : yandexPlatform(c.yandex, saleYandexProblem(c), cards.sale);
    const aSet = autoruSet(c);
    const autoru = sold || !aSet.on ? null : autoruPlatform(aSet, autoruProblems(c, await autoruMatch(c)));
    platforms.push(...[avito, autoru, yandex].filter((p) => p !== null));
    return {
      id: c.id,
      title: c.title,
      year: c.year,
      note: c.note,
      photo: json<string[]>(c.photos, [])[0] ?? null,
      status: c.status,
      statusLabel: SALE_STATUS[c.status],
      platforms,
      supplyLine: c.supply !== 'stock' ? `${SUPPLY[c.supply]}${c.etaAt ? ` · ${fmtDate(c.etaAt)}` : c.etaNote ? ` · ${c.etaNote}` : ''}` : null,
      price: c.price ? rub(c.price) : 'по запросу',
      vat: c.priceVat,
      mileage: `${c.mileageKm.toLocaleString('ru-RU')} км`,
      updated: fmtDate(c.updatedAt ?? c.createdAt),
      dealLine: d ? `${DEAL_KIND[d.kind]}: ${d.clientName} · ${managers.get(d.managerId) ?? 'сотрудник'} · ${fmtDate(d.createdAt)}` : null,
      deal: d ? { clientName: d.clientName, clientPhone: d.clientPhone, price: d.price, priceVat: d.priceVat, note: d.note } : { price: c.price, priceVat: c.priceVat },
    };
  }));

  return (
    <>
      <div className="toolbar">
        <h1>Авто в продаже</h1>
        <div className="grow" />
        <a className="btn btn-quiet btn-sm" href={DIRECTION_URLS.sales} target="_blank" rel="noreferrer">Открыть сайт автосалона</a>
        <Link className="btn btn-quiet btn-sm" href="/crm/sales-site">Тексты сайта</Link>
        <a className="btn btn-quiet btn-sm" href="/api/export/sales-cars" download>Выгрузить в Excel</a>
        <Link className="btn btn-primary btn-sm" href="/crm/sales-cars/new">Добавить автомобиль</Link>
      </div>
      <SaleCarsTable rows={rows} orderAction={saleCarOrderAction} dealAction={saleDealAction} />
    </>
  );
}
