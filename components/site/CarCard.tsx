import Link from 'next/link';
import { rub } from '@/lib/money';
import { BODY_LABEL } from '@/lib/site';
import type { PublicVehicle } from '@/lib/catalog';
import { daysWord } from '@/lib/dates';
import { DRIVER_MIN_HOURS } from '@/lib/pricing';

/** Уменьшенная копия фото (/api/thumb) — для фото с сайта и из CRM; чужие адреса не трогаем. */
const thumb = (src: string, w: number) => (/^\/(cars|media)\/.+\.(webp|jpe?g|png)$/i.test(src) ? `/api/thumb/${w}${src}` : null);

export function CarPhoto({ title, src, label = '3/4 спереди', rounded, eager, full }: { title: string; src?: string | null; label?: string; rounded?: boolean; eager?: boolean; /** оригинал без уменьшения (галерея на странице машины) */ full?: boolean }) {
  if (src) {
    // Телефону хватает 800 px, планшету и компьютеру — 1200 px; оригинал — только если экран ещё плотнее.
    const t = full ? null : thumb(src, 800);
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={t ?? src} srcSet={t ? `${t} 800w, ${thumb(src, 1200)} 1200w, ${src} 1600w` : undefined} sizes={t ? '(max-width: 700px) 100vw, 640px' : undefined} alt={title} loading={eager ? 'eager' : 'lazy'} decoding="async" style={{ display: 'block', width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: rounded ? 16 : undefined, background: 'var(--surface-2)' }} />
    );
  }
  return (
    <div className="photo" role="img" aria-label={`Фото: ${title}`} style={rounded ? { borderRadius: 16 } : undefined}>
      Фото: {title}, {label}
      <br />
      (место для реальной фотографии)
    </div>
  );
}

type Calc = { days: number; tierLabel: string; dailyRate: number; total: number; available: boolean } | null;

export function CarCard({ v, calc, query }: { v: PublicVehicle; calc?: Calc; query?: string }) {
  const href = `/avtopark/${v.slug}${query ? `?${query}` : ''}`;
  return (
    <article className="card car">
      <Link href={href} aria-label={v.title}><CarPhoto title={v.title} src={v.photos[0]} /></Link>
      <div className="car-body">
        <div className="row" style={{ alignItems: 'center' }}>
          <span className="eyebrow">{BODY_LABEL[v.bodyType] ?? v.bodyType}</span>
          {calc ? <span className={`tag ${calc.available ? 'ok' : ''}`}>{calc.available ? 'Свободен' : 'Занят в эти даты'}</span> : null}
        </div>
        <h3><Link href={href}>{v.title}</Link></h3>
        <span className="text-2" style={{ fontSize: 14 }}>
          {v.powerHp} л.с. · {v.accel} с до 100 км/ч · {v.year}
        </span>
        {v.hourly ? (
          <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            <div style={{ fontSize: 18, fontWeight: 600 }}>
              {v.tariff.driverPerHour ? rub(v.tariff.driverPerHour) : '—'} <span className="text-2" style={{ fontSize: 14, fontWeight: 400 }}>/ час с водителем</span>
            </div>
            <div className="muted small">Только с водителем, от {DRIVER_MIN_HOURS} часов</div>
          </div>
        ) : calc ? (
          <dl className="price-dl">
            <dt>Тариф «{calc.tierLabel}»</dt>
            <dd>{rub(calc.dailyRate)} / сутки</dd>
            <dt className="total">Итого за {daysWord(calc.days)}</dt>
            <dd className="total">{rub(calc.total)}</dd>
            <dt>Залог, отдельно</dt>
            <dd className="text-2">от {rub(v.tariff.deposit)}</dd>
            <dt>Включено</dt>
            <dd className="text-2">{(v.tariff.includedKmPerDay * calc.days).toLocaleString('ru-RU')} км</dd>
          </dl>
        ) : (
          <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            <div style={{ fontSize: 18, fontWeight: 600 }}>
              {rub(v.shortRate)} <span className="text-2" style={{ fontSize: 14, fontWeight: 400 }}>/ сутки за 1–2 суток</span>
            </div>
            {v.from ? <div className="muted small">от {rub(v.from.dailyRate)} / сутки при аренде от {v.from.minDays} суток</div> : null}
          </div>
        )}
        <Link className={`btn btn-sm ${calc && !v.hourly ? 'btn-primary' : ''}`} href={href} style={{ marginTop: 'auto', minHeight: 46 }}>
          {v.hourly ? 'Подробнее и заявка' : calc ? 'Подробнее и заявка' : 'Рассчитать на мои даты'}
        </Link>
      </div>
    </article>
  );
}
