import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { CopyLink } from '@/components/crm/CopyLink';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { platformTabs } from '@/lib/crm-sections';
import { BODY_LABEL, DIRECTION_URLS } from '@/lib/site';
import { yandexAccess } from '@/lib/permissions';
import { yandexOffers } from '@/lib/yandex-offers';
import { rentalAvito, rentModification } from '@/lib/avito-rental';
import { ProkatPrices } from './ProkatPrices';
import { ActionForm } from '@/components/crm/ActionForm';
import { yandexCardAction } from '@/app/crm/platform-actions';
import { yandexCards } from '@/lib/yandex-card';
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
  const cards = await yandexCards();
  const rows = offers.map((o) => ({
    id: o.id, category: o.category, name: o.name, available: o.available, on: o.on,
    price: `${o.price.toLocaleString('ru-RU')} ₽${o.unit ? ` / ${o.unit}` : ''}`,
    note: !o.picture ? 'нет фото' : o.description.length < 150 ? 'нет описания в CRM' : null,
  }));
  // Порядок — как в окне «Редактирование ценовой категории». Коробка есть только в каталоге Авито.
  const cars = only === 'sale' ? [] : await Promise.all((await rentalAvito()).cars.filter((c) => c.v.published).map(async ({ v, set }) => {
    const mod = set.modification ? await rentModification(set) : null;
    const facts: [string, string | null][] = [
      ['Коробка', mod?.transmission ?? null], ['Привод', v.drive], ['Мощность', `${v.powerHp} л.с.`], ['Мест', v.seats ? String(v.seats) : null],
      ['Топливо', v.fuel], ['Цвет', v.colorExterior], ['Кузов', BODY_LABEL[v.bodyType] ?? v.bodyType], ['Год', String(v.year)],
    ];
    return { id: v.id, title: `${v.title}, ${v.year}`, hourly: v.hourly, facts };
  }));
  return (
    <>
      <SectionTabs title="Площадки" tabs={platformTabs(user)} current="/crm/yandex" />
      <section className="card pad stack" style={{ gap: 12 }}>
        <h2>Файл Excel для Яндекс Бизнеса</h2>
        <p className="text-2 small">Отметьте машины и скачайте файл. В кабинете Яндекса: «Товары и услуги» → источник «Вручную, из файла» → «Загрузить XLS/YML» → «XLS».</p>
        <p className="warn small">Новый файл заменяет прежний прайс-лист карточки целиком: машины, которых в нём нет, из карточки пропадут.</p>
        {rows.length ? <YandexPicker rows={rows} /> : <p className="muted">Нет размещённых машин с ценой.</p>}
        <p className="muted small">Сразу отмечены машины, у которых в карточке нажато «Отправить в Яндекс». Остальные можно отметить здесь — на один файл. Машины салона без цены Яндекс не публикует.</p>
      </section>
      <section className="card pad stack" style={{ gap: 10 }}>
        <h2>Карточка компании в Яндексе</h2>
        <p className="text-2 small">Откройте свою организацию в Яндекс Картах и скопируйте адрес страницы. Тогда «Яндекс» в списках машин и в карточках станет ссылкой на неё — там видно прайс-лист.</p>
        {(['rental', 'sale'] as const).filter((k) => only === 'all' || (k === 'rental' ? only === 'rental' : only === 'sale')).map((k) => (
          <ActionForm key={k} action={yandexCardAction} hidden={{ kind: k }} submit="Сохранить" variant="quiet" keepValues className="wrap-row" style={{ gap: 8, alignItems: 'flex-end' }}>
            <label className="field" style={{ flex: '1 1 360px' }}>{k === 'rental' ? 'Прокат' : 'Салон'}
              <input className="input" name="url" defaultValue={cards[k] ?? ''} placeholder="https://yandex.ru/maps/org/…" />
            </label>
            {cards[k] ? <a className="btn btn-quiet btn-sm" href={cards[k]!} target="_blank" rel="noreferrer">Открыть</a> : null}
          </ActionForm>
        ))}
      </section>
      <section className="card pad stack" style={{ gap: 14 }}>
        <h2>Ссылки для автоматической загрузки</h2>
        <p className="text-2 small">Для источника «YML-фид»: Яндекс сам берёт данные из CRM. В файле по ссылке — машины, у которых в карточке нажато «Отправить в Яндекс». Правки, сделанные в кабинете Яндекса, при этом могут затираться.</p>
        {only !== 'sale' ? <CopyLink label="Прокат" url={`${base}/api/yandex/feed?only=rental`} /> : null}
        {only !== 'rental' ? <CopyLink label="Салон" url={`${base}/api/yandex/feed?only=sale`} /> : null}
        {only === 'all' ? <CopyLink label="Все машины" url={`${base}/api/yandex/feed`} /> : null}
      </section>
      {only !== 'sale' ? (
        <section className="card pad stack" style={{ gap: 14 }}>
          <h2>Цены для кабинета проката Яндекса</h2>
          <p className="text-2 small">Скачайте файл с ценами в кабинете rcadmin.yandex.net, выберите его здесь и загрузите обратно готовый файл. Перед загрузкой обновите страницу кабинета, иначе Яндекс ответит «Ошибка ревизии». Неделя считается по ставке от 7 суток × 7, месяц — от 30 суток × 30.</p>
          <ProkatPrices cars={cars} />
        </section>
      ) : null}
    </>
  );
}
