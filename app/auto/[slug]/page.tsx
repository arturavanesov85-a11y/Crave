import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Gallery } from '@/components/site/Gallery';
import { LeadForm } from '@/components/site/LeadForm';
import { arrivalLine, salePrice } from '@/components/site/SaleCarCard';
import { publicSaleCar } from '@/lib/sales';
import { autoTexts } from '@/lib/site-settings';
import { SALE_BRAND, carLines, companyLines, equipmentGroups } from '@/lib/sale-text';
import { BODY_LABEL } from '@/lib/site';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };

export async function generateMetadata({ params }: Props) {
  const c = await publicSaleCar((await params).slug);
  return c ? { title: `${c.title}, ${c.year}`, description: `${c.title} ${c.year} г., пробег ${c.mileageKm.toLocaleString('ru-RU')} км. ${salePrice(c.price, c.priceVat)}.` } : {};
}

export default async function SaleCarPage({ params, searchParams }: Props) {
  const c = await publicSaleCar((await params).slug);
  if (!c) notFound();
  const sp = await searchParams;
  const about = carLines({ ...c, highlights: JSON.stringify(c.highlights), equipment: null });
  const company = companyLines((await autoTexts())['auto.adCompany']);
  const specs: [string, string | null][] = [
    ['Год', String(c.year)],
    ['Пробег', `${c.mileageKm.toLocaleString('ru-RU')} км`],
    ['Кузов', BODY_LABEL[c.bodyType] ?? c.bodyType],
    ['Двигатель', c.engine],
    ['Мощность', c.powerHp ? `${c.powerHp} л.с.` : null],
    ['Коробка', c.transmission],
    ['Привод', c.drive],
    ['Цвет кузова', c.color],
    ['Цвет салона', c.colorInterior],
  ];
  return (
    <div className="wrap" style={{ paddingTop: 24, paddingBottom: 72 }}>
      <nav className="small" style={{ marginBottom: 16 }}><Link href={c.supply === 'stock' ? '/auto#stock' : `/auto?tab=${c.supply}#stock`}>← {c.supply === 'stock' ? 'Автомобили в наличии' : c.supply === 'transit' ? 'Автомобили в пути' : 'Автомобили под заказ'}</Link></nav>
      <div className="layout-2">
        <div className="main stack" style={{ gap: 28 }}>
          <Gallery title={c.title} photos={c.photos} />
          <div className="stack" style={{ gap: 8 }}>
            <span className="eyebrow">{BODY_LABEL[c.bodyType] ?? c.bodyType} · {c.year}{c.status === 'reserved' ? ' · забронирован' : c.supply === 'order' ? ' · под заказ' : ''}</span>
            <h1 className="page-title">{c.title}</h1>
            <div style={{ fontSize: 28, fontWeight: 600 }}>{salePrice(c.price, c.priceVat)}</div>
            {arrivalLine(c) ? <div className="gold" style={{ fontSize: 18, fontWeight: 600 }}>{arrivalLine(c)}</div> : null}
          </div>
          <section className="stack" style={{ gap: 12 }}>
            <h2 className="section-title" style={{ fontSize: 28 }}>Характеристики</h2>
            <dl className="facts" style={{ margin: 0 }}>
              {specs.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="muted small">{k}</dt><dd style={{ margin: 0, fontWeight: 600, fontSize: 18 }}>{v}</dd></div>)}
            </dl>
          </section>
          <section className="stack" style={{ gap: 12 }}>
            <h2 className="section-title" style={{ fontSize: 28 }}>Описание</h2>
            <div className="text-2" style={{ fontSize: 17, whiteSpace: 'pre-line' }}>{[SALE_BRAND, '', ...about, '', ...company].join('\n')}</div>
          </section>
          {c.equipment.length ? (
            <section className="stack" style={{ gap: 8 }}>
              <h2 className="section-title" style={{ fontSize: 28 }}>Комплектация</h2>
              {equipmentGroups(c.equipment).map((g, i) => (
                <div key={i} className="stack" style={{ gap: 4 }}>
                  {g.title ? <h3 style={{ fontSize: 15, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em', marginTop: 8 }}>{g.title}</h3> : null}
                  <ul className="text-2" style={{ margin: 0, paddingLeft: 20, columns: '2 260px' }}>{g.items.map((e) => <li key={e}>{e}</li>)}</ul>
                </div>
              ))}
            </section>
          ) : null}
        </div>
        <aside className="aside" id="request" style={{ position: 'sticky', top: 90 }}>
          <LeadForm direction="sales" kind="purchase" back={`/auto/${c.slug}`} anchor="request" title="Узнать о покупке" intro={`${c.title}, ${c.year} · ${salePrice(c.price, c.priceVat)}`} carValue={`${c.title}, ${c.year} (${c.slug})`} messageLabel="Вопрос или удобное время для звонка" submitLabel="Отправить заявку" sent={sp.sent === 'purchase'} />
        </aside>
      </div>
    </div>
  );
}
