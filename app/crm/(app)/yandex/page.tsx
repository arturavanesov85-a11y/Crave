import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { CopyLink } from '@/components/crm/CopyLink';
import { DIRECTION_URLS } from '@/lib/site';
import { yandexAccess } from '@/lib/permissions';
import { yandexOffers } from '@/lib/yandex-offers';
import { YandexPicker } from './YandexPicker';

export const metadata = { title: 'Яндекс' };

export default async function YandexPage() {
  const user = await requireUser();
  const only = yandexAccess(user);
  if (!only) redirect('/crm/no-access');
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
  const base = DIRECTION_URLS.rental.startsWith('http') ? DIRECTION_URLS.rental.replace(/\/$/, '') : origin;
  const offers = await yandexOffers(origin, only);
  const rows = offers.map((o) => ({
    id: o.id, category: o.category, name: o.name, available: o.available,
    price: `${o.price.toLocaleString('ru-RU')} ₽${o.unit ? ` / ${o.unit}` : ''}`,
    note: !o.picture ? 'нет фото' : o.description.length < 150 ? 'нет описания в CRM' : null,
  }));
  return (
    <>
      <div className="toolbar"><h1>Яндекс</h1></div>
      <section className="card pad stack" style={{ gap: 12 }}>
        <h2>Файл Excel для Яндекс Бизнеса</h2>
        <p className="text-2 small">Отметьте машины и скачайте файл. В кабинете Яндекса: «Товары и услуги» → источник «Вручную, из файла» → «Загрузить XLS/YML» → «XLS».</p>
        <p className="warn small">Новый файл заменяет прежний прайс-лист карточки целиком: машины, которых в нём нет, из карточки пропадут.</p>
        {rows.length ? <YandexPicker rows={rows} /> : <p className="muted">Нет размещённых машин с ценой.</p>}
        <p className="muted small">В списке — машины, размещённые на сайте. Машины салона без цены Яндекс не публикует.</p>
      </section>
      <section className="card pad stack" style={{ gap: 14 }}>
        <h2>Ссылки для автоматической загрузки</h2>
        <p className="text-2 small">Для источника «YML-фид»: Яндекс сам берёт данные из CRM. Правки, сделанные в кабинете Яндекса, при этом могут затираться.</p>
        {only !== 'sale' ? <CopyLink label="Прокат" url={`${base}/api/yandex/feed?only=rental`} /> : null}
        {only !== 'rental' ? <CopyLink label="Салон" url={`${base}/api/yandex/feed?only=sale`} /> : null}
        {only === 'all' ? <CopyLink label="Все машины" url={`${base}/api/yandex/feed`} /> : null}
      </section>
    </>
  );
}
