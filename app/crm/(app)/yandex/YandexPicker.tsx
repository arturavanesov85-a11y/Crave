'use client';

// Выбор машин для прайс-листа Яндекса: быстрые кнопки «Прокат», «Салон», «Все» и галочки по одной.
import { useState } from 'react';

export type PickRow = { id: string; category: 1 | 2; name: string; price: string; available: boolean; note: string | null; on: boolean };
const GROUPS = { 1: 'Прокат', 2: 'Салон' } as const;

export function YandexPicker({ rows }: { rows: PickRow[] }) {
  const [on, setOn] = useState<Set<string>>(() => new Set(rows.filter((r) => r.on).map((r) => r.id)));
  const cats = ([1, 2] as const).filter((c) => rows.some((r) => r.category === c));
  const pick = (f: (r: PickRow) => boolean) => setOn(new Set(rows.filter(f).map((r) => r.id)));
  const toggle = (id: string) => setOn((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const chosen = rows.filter((r) => on.has(r.id));
  const same = (f: (r: PickRow) => boolean) => chosen.length === rows.filter(f).length && chosen.every(f);
  const btn = (label: string, f: (r: PickRow) => boolean) => <button key={label} type="button" aria-pressed={same(f)} className={`btn btn-sm ${same(f) ? 'btn-primary' : 'btn-quiet'}`} onClick={() => pick(f)}>{label}</button>;
  return (
    <>
      <div className="wrap-row" style={{ gap: 8 }}>
        {cats.length > 1 ? <>{cats.map((c) => btn(GROUPS[c], (r) => r.category === c))}{btn('Все', () => true)}</> : btn('Все', () => true)}
        <div className="grow" />
        {chosen.length
          ? <a className="btn btn-primary btn-sm" href={`/api/export/yandex?${new URLSearchParams(chosen.map((r) => ['id', r.id]))}`} download>Скачать Excel · {chosen.length}</a>
          : <button type="button" className="btn btn-primary btn-sm" disabled>Отметьте машины</button>}
      </div>
      <div className="table-box">
        <table className="table">
          <thead><tr><th style={{ width: 40 }} /><th>Машина</th><th>Раздел</th><th className="num">Цена</th><th>Примечание</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><input type="checkbox" checked={on.has(r.id)} onChange={() => toggle(r.id)} aria-label={r.name} style={{ width: 20, height: 20, accentColor: 'var(--gold)' }} /></td>
                <td>{r.name}</td>
                <td className="small">{GROUPS[r.category]}</td>
                <td className="num" style={{ whiteSpace: 'nowrap' }}>{r.price}</td>
                <td className="small muted">{[r.available ? null : 'забронирована — Яндекс скроет', r.note].filter(Boolean).join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
