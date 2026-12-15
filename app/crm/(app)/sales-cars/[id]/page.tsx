import Link from 'next/link';
import { CarFiles } from '@/components/crm/CarFiles';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db, json } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { SALE_STATUS } from '@/lib/sales';
import { DIRECTION_URLS } from '@/lib/site';
import { ActionForm } from '@/components/crm/ActionForm';
import { PhotoSorter } from '@/components/crm/PhotoSorter';
import { PhotoInput } from '@/components/crm/PhotoInput';
import { saleCarAutoruAction, saleCarAvitoAction, saleCarDeleteAction, saleCarPhotoAction } from '../../../sales-actions';
import { headers } from 'next/headers';
import { AutoruSection } from '@/components/crm/AutoruSection';
import { autoruMatch, autoruProblems, autoruSet } from '@/lib/autoru';
import { adFromCar, avitoExtra, avitoProblems, saleAdId } from '@/lib/avito';
import { AvitoSection } from '@/components/crm/AvitoSection';
import { YandexSection } from '@/components/crm/YandexSection';
import { avitoAds, avitoPlatform, findAd } from '@/lib/avito-status';
import { saleYandexProblem } from '@/lib/yandex';
import { SaleCarForm } from '../SaleCarForm';
import { DealSection } from '../DealSection';
import { KpForm } from '../KpForm';

export const metadata = { title: 'Автомобиль в продаже' };

export default async function EditSaleCar({ params }: { params: Promise<{ id: string }> }) {
  await requireUser('sales.catalog');
  const car = await db.saleCar.findUnique({ where: { id: (await params).id } });
  if (!car) notFound();
  const photos = json<string[]>(car.photos, []);
  const onSite = ['published', 'reserved'].includes(car.status);
  const siteBase = DIRECTION_URLS.sales.replace(/\/$/, '');
  const problems = await avitoProblems(car, adFromCar(car));
  const live = car.avitoStatus === 'live', sold = car.status === 'sold';
  const avitoId = avitoExtra(car).avitoId ?? '';
  const tag = avitoPlatform({ sent: live, sold, problems, ad: findAd(await avitoAds('sales'), saleAdId(car), avitoId), avitoId });
  if (!onSite && !live) problems.unshift('машина не опубликована на сайте');
  const aSet = autoruSet(car), aMatch = await autoruMatch(car);
  const h = await headers();
  const feedBase = DIRECTION_URLS.sales.startsWith('http') ? siteBase : `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
  const feedKey = process.env.AVITO_FEED_KEY;
  const feedUrl = `${feedBase}/api/autoru/feed${feedKey ? `?key=${encodeURIComponent(feedKey)}` : ''}`;

  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <Link href="/crm/sales-cars" className="small">← Авто в продаже</Link>
      <div className="toolbar">
        <h1>{car.title}, {car.year}</h1>
        <span className={`tag ${onSite ? 'ok' : ''}`}>{SALE_STATUS[car.status]}</span>
        <div className="grow" />
        {onSite ? <a className="btn btn-quiet btn-sm" href={`${siteBase}/${car.slug}`} target="_blank" rel="noreferrer">Открыть на сайте</a> : <span className="muted small">не показывается на сайте</span>}
      </div>

      <DealSection car={car} />

      <KpForm carId={car.id} price={car.price} vat={car.priceVat} />

      <section className="card pad stack">
        <h2>Фото · {photos.length}</h2>
        {photos.length ? (
          <PhotoSorter photos={photos} action={saleCarPhotoAction} hidden={{ id: car.id }} />
        ) : <p className="muted">Фото пока нет.</p>}
        <ActionForm action={saleCarPhotoAction} hidden={{ id: car.id, op: 'upload' }} submit="Загрузить" className="wrap-row" style={{ gap: 8, alignItems: 'flex-end' }}>
          <div className="grow"><PhotoInput required label="Добавить фото — можно несколько сразу. Первое фото — обложка; новые встают в конец." /></div>
        </ActionForm>
        {photos.length > 1 ? (
          <ActionForm action={saleCarPhotoAction} hidden={{ id: car.id, op: 'platePhoto', on: car.platePhoto ? '0' : '1' }} submit={car.platePhoto ? 'Показывать последнее фото на сайте' : 'Последнее фото — только для Авито и Авто.ру'} variant="quiet" className="wrap-row" style={{ gap: 8, alignItems: 'center' }}>
            <span className="small">{car.platePhoto ? <><span className="tag avito-tag">Только Авито и Авто.ру</span> Последнее фото (с госномером) уходит только на Авито и Авто.ру, на сайте и в КП его нет.</> : <span className="muted">Если машина на учёте, нужно фото с госномером для Авито и Авто.ру: загрузите его последним и нажмите кнопку — на сайте оно не появится.</span>}</span>
          </ActionForm>
        ) : null}
      </section>

      <CarFiles carType="salecar" carId={car.id} canWrite />

      <SaleCarForm car={car} />

      <AvitoSection carId={car.id} live={live} sold={sold} onSite={onSite} problems={problems} since={car.avitoSince ? fmtDateTime(car.avitoSince) : null} avitoId={avitoId} renew tag={tag} about="Объявление берётся из этой карточки: модификация по каталогу Авито, цена, описание и фото. Характеристики на Авито — из каталога; тюнинг пишите в описании." action={saleCarAvitoAction} />
      <AutoruSection carId={car.id} set={aSet} match={aMatch} problems={autoruProblems(car, aMatch)} since={aSet.since ? fmtDateTime(new Date(aSet.since)) : null} sold={sold} feedUrl={feedUrl} action={saleCarAutoruAction} />
      {sold ? null : <YandexSection kind="sale" id={car.id} on={car.yandex} problem={saleYandexProblem(car)} onSite={onSite} />}

      <section className="card pad stack" style={{ gap: 8 }}>
        <h2>Удаление</h2>
        <p className="muted small">Если машина продана — лучше поставить статус «Продан»: объявление исчезнет с сайта, но останется в CRM. Удаление необратимо.</p>
        <ActionForm action={saleCarDeleteAction} hidden={{ id: car.id }} submit="Удалить объявление" variant="danger" confirm={`Удалить объявление «${car.title}» вместе с загруженными фото? Это нельзя отменить.`} />
        <span className="muted small">Создано {fmtDateTime(car.createdAt)}{car.updatedAt ? ` · изменено ${fmtDateTime(car.updatedAt)}` : ''}</span>
      </section>
    </div>
  );
}
