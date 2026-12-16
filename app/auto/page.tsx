import Link from 'next/link';
import { LeadForm } from '@/components/site/LeadForm';
import { BrandGrid } from '@/components/site/BrandGrid';
import { CarPhoto } from '@/components/site/CarCard';
import { SaleCarCard } from '@/components/site/SaleCarCard';
import { SUPPLY_ORDER, publicSaleCars, type Supply } from '@/lib/sales';
import { autoTexts } from '@/lib/site-settings';
import { CONTACTS } from '@/lib/site';

export const dynamic = 'force-dynamic';

const TAB_LABEL: Record<Supply, string> = { stock: 'В наличии', transit: 'В пути', order: 'Под заказ' };

export default async function AutoHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [cars, t] = await Promise.all([publicSaleCars(), autoTexts()]);
  const hero = cars.find((c) => c.supply === 'stock') ?? cars[0];
  // Вкладки каталога: в наличии · в пути · под заказ (порядок — SUPPLY_ORDER). Черновики и проданные на сайт не попадают.
  const tab: Supply = SUPPLY_ORDER.includes(sp.tab as Supply) ? (sp.tab as Supply) : 'stock';
  const count = (s: Supply) => cars.filter((c) => c.supply === s).length;
  const shown = cars.filter((c) => c.supply === tab);
  const phone = t['auto.phone'] || CONTACTS.phone;
  const phoneHref = t['auto.phone'] ? `tel:+${t['auto.phone'].replace(/\D/g, '').replace(/^8/, '7')}` : CONTACTS.phoneHref;

  return (
    <>
      <section className="wrap hero hero-tight">
        <div className="hero-text">
          <h1>{t['auto.heroTitle']}</h1>
          <p className="text-2" style={{ fontSize: 18, maxWidth: 560, whiteSpace: 'pre-line' }}>{t['auto.heroText']}</p>
          <div className="wrap-row" style={{ gap: 12 }}>
            <a className="btn btn-primary" href="#stock" style={{ flex: '1 1 200px' }}>Авто в наличии</a>
            <a className="btn" href="#order" style={{ flex: '1 1 200px' }}>Авто под заказ</a>
          </div>
        </div>
        {hero ? (
          <figure className="hero-photo hero-photo-desktop">
            <Link href={`/auto/${hero.slug}`} aria-label={hero.title}><CarPhoto title={hero.title} src={hero.photos[0]} rounded eager /></Link>
            <figcaption className="text-2" style={{ fontSize: 14 }}>{hero.title} · {hero.year}</figcaption>
          </figure>
        ) : null}
      </section>

      <section className="wrap section" id="stock" style={{ paddingTop: 24, scrollMarginTop: 90 }}>
        <h2 className="section-title" style={{ marginBottom: 16 }}>{tab === 'stock' ? t['auto.stockTitle'] : tab === 'transit' ? 'Автомобили в пути' : 'Автомобили под заказ'}</h2>
        <nav className="wrap-row" aria-label="Наличие" style={{ gap: 8, marginBottom: 20 }}>
          {SUPPLY_ORDER.map((s) => (
            <Link key={s} href={s === 'stock' ? '/auto#stock' : `/auto?tab=${s}#stock`} scroll={false} className={`chip${s === tab ? ' on' : ''}`} aria-current={s === tab ? 'page' : undefined}>
              {TAB_LABEL[s]}{count(s) ? ` · ${count(s)}` : ''}
            </Link>
          ))}
        </nav>
        {shown.length ? (
          <div className="car-grid">{shown.map((c) => <SaleCarCard key={c.id} c={c} />)}</div>
        ) : tab === 'stock' ? (
          <div className="empty" style={{ whiteSpace: 'pre-line' }}>{t['auto.stockEmpty']}</div>
        ) : (
          <div className="empty">{tab === 'transit' ? 'Сейчас нет автомобилей в пути.' : 'Сейчас нет готовых предложений под заказ.'} Подберём автомобиль под ваш запрос — <a href="#order">оставьте заявку</a>.</div>
        )}
      </section>

      <section style={{ background: 'var(--surface)', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
        <div className="wrap section layout-2" id="order" style={{ scrollMarginTop: 90 }}>
          <div className="main stack" style={{ gap: 14 }}>
            <h2 className="section-title">{t['auto.orderTitle']}</h2>
            <p className="text-2" style={{ fontSize: 17, maxWidth: 560, whiteSpace: 'pre-line' }}>{t['auto.orderText']}</p>
            <BrandGrid title={t['auto.brandsTitle']} note="И другие марки — уточните в заявке." />
          </div>
          <div className="aside">
            <LeadForm direction="sales" kind="custom_order" back="/auto" anchor="order" title="Заявка на авто под заказ" carField="Марка, модель, год" messageLabel="Комплектация, цвет, бюджет, сроки" submitLabel="Отправить заявку" sent={sp.sent === 'custom_order'} />
          </div>
        </div>
      </section>

      <section className="wrap section layout-2" id="contact" style={{ scrollMarginTop: 90 }}>
        <div className="main stack" style={{ gap: 14 }}>
          <h2 className="section-title">Контакты</h2>
          <div className="facts">
            <div><b style={{ fontSize: 18 }}>{t['auto.address'] || CONTACTS.address}</b><span className="muted small">адрес</span></div>
            <div><b style={{ fontSize: 18 }}><a href={phoneHref} style={{ color: 'var(--text)' }}>{phone}</a></b><span className="muted small">{t['auto.hours'] || 'телефон'}</span></div>
          </div>
        </div>
        <div className="aside">
          <LeadForm direction="sales" kind="purchase" back="/auto" anchor="contact" title="Вопрос по покупке" carField="Интересующий автомобиль" messageLabel="Ваш вопрос" submitLabel="Отправить" sent={sp.sent === 'purchase'} />
        </div>
      </section>
    </>
  );
}
