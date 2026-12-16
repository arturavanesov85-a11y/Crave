import Link from 'next/link';
import { CarPhoto } from './CarCard';
import { rub } from '@/lib/money';
import { fmtDayMonth } from '@/lib/dates';
import { BODY_LABEL } from '@/lib/site';
import type { toPublic } from '@/lib/sales';

type Car = ReturnType<typeof toPublic>;

/** Цена объявления; если в CRM отмечено «с НДС» — так и пишем перед суммой. */
export function salePrice(price: number | null, vat = false) {
  return price ? `${vat ? 'Цена с НДС ' : ''}${rub(price)}` : 'Цена по запросу';
}

/** «Дата прихода: 28 января» (в пути) или «Срок поставки: 6–8 недель» (под заказ). */
export function arrivalLine(c: Pick<Car, 'supply' | 'etaAt' | 'etaNote'>) {
  if (c.supply === 'transit') { const d = c.etaAt ? fmtDayMonth(c.etaAt) : c.etaNote; return d ? `Дата прихода: ${d}` : null; }
  if (c.supply === 'order' && c.etaNote) return `Срок поставки: ${c.etaNote}`;
  return null;
}

export function SaleCarCard({ c }: { c: Car }) {
  return (
    <article className="card car">
      <Link href={`/auto/${c.slug}`} aria-label={c.title}><CarPhoto title={c.title} src={c.photos[0]} /></Link>
      <div className="car-body">
        <div className="row" style={{ alignItems: 'center' }}>
          <span className="eyebrow">{BODY_LABEL[c.bodyType] ?? c.bodyType} · {c.year}</span>
          {c.status === 'reserved' ? <span className="tag">Забронирован</span> : c.supply === 'stock' ? <span className="tag ok">В наличии</span> : c.supply === 'order' ? <span className="tag">Под заказ</span> : null}
        </div>
        <h3><Link href={`/auto/${c.slug}`}>{c.title}</Link></h3>
        <span className="text-2" style={{ fontSize: 14 }}>
          {c.mileageKm.toLocaleString('ru-RU')} км{c.powerHp ? ` · ${c.powerHp} л.с.` : ''}{c.engine ? ` · ${c.engine}` : ''}
        </span>
        {arrivalLine(c) ? <span className="gold" style={{ fontSize: 14, fontWeight: 600 }}>{arrivalLine(c)}</span> : null}
        <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--line)', fontSize: 20, fontWeight: 600 }}>{salePrice(c.price, c.priceVat)}</div>
        <Link className="btn btn-primary btn-sm" href={`/auto/${c.slug}`} style={{ minHeight: 46 }}>Подробнее</Link>
      </div>
    </article>
  );
}
