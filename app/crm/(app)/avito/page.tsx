import { headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { adFromCar, avitoProblems } from '@/lib/avito';
import { CAR_CLASS, DEPOSIT_PAY, EXTRA, HALF_HOURS, INSURANCE, rentalAvito } from '@/lib/avito-rental';
import { ActionDialog } from '@/components/crm/ActionForm';
import { CopyLink } from '@/components/crm/CopyLink';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { platformTabs } from '@/lib/crm-sections';
import { db } from '@/lib/db';
import { yandexAccess } from '@/lib/permissions';
import { SALE_STATUS } from '@/lib/sales';
import { DIRECTION_URLS } from '@/lib/site';
import { rentTermsAction } from '../../avito-rental-actions';
import { RentCarDialog } from './RentCarDialog';

export const metadata = { title: 'Авито' };

function InFile({ on, off, problems, blocked = !!problems.length }: { on: boolean; off: string; problems: string[]; blocked?: boolean }) {
  if (!on) return <span className="muted">нет — {[off, ...problems].join('; ')}</span>;
  return blocked ? <span className="warn">нет — {problems.join('; ') || 'заполните общие условия'}</span> : <span className="gold">да</span>;
}

export default async function AvitoPage() {
  const user = await requireUser();
  const access = yandexAccess(user);
  if (!access) redirect('/crm/no-access');
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
  const key = process.env.AVITO_FEED_KEY;
  const url = (site: string, path: string) => `${site.startsWith('http') ? site.replace(/\/$/, '') : origin}${path}${key ? `?key=${encodeURIComponent(key)}` : ''}`;
  return (
    <>
      <SectionTabs title="Площадки" tabs={platformTabs(user)} current="/crm/avito" />
      {access !== 'rental' ? <Salon url={url(DIRECTION_URLS.sales, '/api/avito/feed')} /> : null}
      {access !== 'sale' ? <Rental url={url(DIRECTION_URLS.rental, '/api/avito/rental')} /> : null}
    </>
  );
}

async function Salon({ url }: { url: string }) {
  const cars = await db.saleCar.findMany({ where: { OR: [{ status: { in: ['published', 'reserved'] } }, { status: { not: 'sold' }, avitoStatus: 'live' }] }, orderBy: { sortOrder: 'asc' } });
  // Те же правила, что в самом файле (/api/avito/feed).
  const rows = await Promise.all(cars.map(async (c) => ({ c, live: c.avitoStatus === 'live', problems: c.avitoStatus === 'live' ? await avitoProblems(c, adFromCar(c)) : [] })));
  return (
    <section className="card pad stack" style={{ gap: 14 }}>
      <h2>Салон</h2>
      <p className="text-2 small">Аккаунт автосалона, раздел «Автомобили». Ссылка вставляется в его кабинете Авито: «Автозагрузка» → настройки → ссылка на файл.</p>
      <CopyLink label="Ссылка для автозагрузки — Салон" url={url} />
      <div className="table-box">
        <table className="table">
          <thead><tr><th>Машина</th><th>Статус</th><th>В файле · {rows.filter((r) => r.live && !r.problems.length).length}</th></tr></thead>
          <tbody>
            {rows.map(({ c, live, problems }) => (
              <tr key={c.id}>
                <td><Link href={`/crm/sales-cars/${c.id}`} style={{ fontWeight: 600 }}>{c.title}, {c.year}</Link></td>
                <td className="small">{SALE_STATUS[c.status]}</td>
                <td className="small"><InFile on={live} off="не отправлена на Авито" problems={problems} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length ? <p className="muted pad">Нет машин в продаже.</p> : null}
      </div>
      <p className="muted small">Отправить машину на Авито или снять её можно в карточке автомобиля.</p>
    </section>
  );
}

async function Rental({ url }: { url: string }) {
  const { terms: t, cars: all } = await rentalAvito();
  const cars = all.filter((c) => c.v.published || c.set.on);
  return (
    <section className="card pad stack" style={{ gap: 14 }}>
      <div className="toolbar">
        <h2>Прокат</h2>
        <div className="grow" />
        <ActionDialog label="Общие условия" title="Условия аренды для Авито" action={rentTermsAction} submit="Сохранить" variant={t.insurance ? 'quiet' : 'primary'} keepValues description="Одинаковы для всех машин проката. Цена, залог, лимит пробега и доплата за километр берутся из тарифа машины, возраст и стаж водителя — из её карточки.">
          <div className="grid-2 stack-sm">
            <label className="field">Страховка<select className="input" name="insurance" defaultValue={t.insurance} required><option value="">Выберите</option>{INSURANCE.map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="field">Залог возвращается через, дней<input className="input" name="depositDays" type="number" min={0} max={60} defaultValue={t.depositDays} required /></label>
            <label className="field">Минимум суток<input className="input" name="minDays" type="number" min={1} max={31} defaultValue={t.minDays} required /></label>
            <label className="field">Выдача с<select className="input" name="from" defaultValue={t.from}>{HALF_HOURS.map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="field">Выдача до<select className="input" name="to" defaultValue={t.to}>{[...HALF_HOURS.slice(1), '23:59'].map((x) => <option key={x}>{x}</option>)}</select></label>
          </div>
          <div>
            <span className="muted small">Залог вносится</span>
            <div className="wrap-row" style={{ gap: '0 20px' }}>{DEPOSIT_PAY.map((x) => <label key={x} className="check"><input type="checkbox" name="depositPay" value={x} defaultChecked={t.depositPay.includes(x)} />{x}</label>)}</div>
          </div>
          <label className="field">Адрес<input className="input" name="address" defaultValue={t.address} maxLength={256} required /></label>
          <label className="field">Подпись под каждым объявлением<textarea className="input" name="sign" rows={2} maxLength={500} defaultValue={t.sign} placeholder="пусто — без подписи" /></label>
          <label className="field">Ключевые фразы через запятую<textarea className="input" name="tags" rows={6} maxLength={2500} defaultValue={t.tags} placeholder="пусто — не добавлять" /></label>
          <p className="muted small">Вместо {'{модель}'} подставится «Zeekr 8X», {'{рус}'} — «Зикр 8X», {'{название}'} — как на сайте, {'{кузова}'} — «внедорожника». Фразы, которые к машине не подходят (например, «без залога» или «Stage 1»), пропускаются. Если Авито отклонит объявления из-за списка фраз, очистите это поле.</p>
          <label className="field">Телефон в объявлениях<input className="input" name="phone" type="tel" defaultValue={t.phone} placeholder="пусто — телефон из профиля Авито" /></label>
        </ActionDialog>
      </div>
      <p className="text-2 small">Отдельный аккаунт проката, раздел «Услуги → Аренда авто». Ссылка вставляется в его кабинете Авито: «Автозагрузка» → настройки → ссылка на файл.</p>
      <CopyLink label="Ссылка для автозагрузки — Прокат" url={url} />
      {!t.insurance || !t.depositPay.length ? <p className="warn small">Заполните «Общие условия» — без страховки и способа внесения залога файл будет пустым.</p> : null}
      <div className="table-box">
        <table className="table">
          <thead><tr><th>Машина</th><th>По каталогу Авито</th><th>В файле · {cars.filter((c) => c.set.on && !c.problems.length).length}</th><th /></tr></thead>
          <tbody>
            {cars.map(({ v, set, problems }) => (
              <tr key={v.id}>
                <td><Link href={`/crm/vehicles/${v.id}`} style={{ fontWeight: 600 }}>{v.title}, {v.year}</Link></td>
                <td className="small text-2">{set.modification ? `${set.make} ${set.model}, ${set.modification}${set.body ? `, ${set.body.toLowerCase()}` : ''}` : '—'}</td>
                <td className="small"><InFile on={set.on} off={set.modification ? 'не отправлена на Авито' : 'не настроена'} problems={set.modification ? problems.filter((p) => !p.startsWith('в общих условиях')) : []} blocked={!!problems.length} /></td>
                <td><RentCarDialog id={v.id} title={v.title} year={v.year} set={set} classes={CAR_CLASS} extras={EXTRA} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!cars.length ? <p className="muted pad">Нет машин проката, размещённых на сайте.</p> : null}
      </div>
      <p className="muted small">Текст объявления: описание, условия аренды из тарифа, комплектация, подпись и ключевые фразы из «Общих условий». Посмотреть его целиком можно в карточке автомобиля. Фото — не больше 10. Отправить машину на Авито или снять её можно в карточке автомобиля.</p>
    </section>
  );
}
