'use client';

// Файл цен из кабинета проката Яндекса: загрузить → проверить соответствие машин → скачать с ценами из CRM.
import { useState } from 'react';
import type { Category } from '@/lib/yandex-prokat';

export type ProkatCar = { id: string; title: string; hourly: boolean; facts: [string, string | null][] };
const money = (n: number | null) => (n === null ? 'пусто' : `${n.toLocaleString('ru-RU')} ₽`);
const SHEET: Record<string, string> = { 'Daily Rates': 'Сутки', 'Weekly Rates': 'Неделя', 'Monthly Rates': 'Месяц' };

export function ProkatPrices({ cars }: { cars: ProkatCar[] }) {
  const [file, setFile] = useState<File | null>(null);
  const [cats, setCats] = useState<Category[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(f: File, map: Record<string, string>, save: boolean) {
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      fd.set('file', f); fd.set('map', JSON.stringify(map));
      if (save) fd.set('save', '1');
      const r = await fetch('/api/export/yandex-prokat', { method: 'POST', body: fd });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? 'Не удалось обработать файл');
      if (!save) return setCats((await r.json()).categories);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob());
      a.download = f.name.replace(/\.xlsx$/i, '-crave.xlsx');
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Не удалось обработать файл');
      if (!save) setCats([]);
    } finally { setBusy(false); }
  }
  const mapOf = (list: Category[]) => Object.fromEntries(list.map((c) => [c.name, c.vehicleId]));
  const missing = cars.filter((c) => !c.hourly && !cats.some((x) => x.vehicleId === c.id));
  const changed = cats.flatMap((c) => c.changes).filter((c) => c.old !== c.next).length;

  return (
    <>
      <label className="field">Файл из кабинета (pricing_….xlsx)
        <input className="input" type="file" accept=".xlsx" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setCats([]); setErr(''); if (f) void send(f, {}, false); }} />
      </label>
      {err ? <p className="error-text">{err}</p> : null}
      {file && cats.length ? (
        <>
          <div className="table-box">
            <table className="table">
              <thead><tr><th>Категория в кабинете</th><th>Машина в CRM</th><th>Цены</th></tr></thead>
              <tbody>
                {cats.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td>
                      <select className="input" value={c.vehicleId} disabled={busy} aria-label={`Машина для «${c.name}»`} onChange={(e) => void send(file, { ...mapOf(cats), [c.name]: e.target.value }, false)}>
                        <option value="">не менять цены</option>
                        {cars.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
                      </select>
                    </td>
                    <td className="small">
                      {c.changes.map((x) => (
                        <div key={x.sheet + x.column} style={{ whiteSpace: 'nowrap' }}>
                          <span className="muted">{SHEET[x.sheet] ?? x.sheet}, {x.column}: </span>
                          {x.old === x.next ? money(x.next) : <><span className="muted">{money(x.old)} → </span><strong className="gold">{money(x.next)}</strong></>}
                        </div>
                      ))}
                      {!c.changes.length ? <span className="muted">{c.vehicleId ? 'нет посуточной цены — останется как в файле' : 'останется как в файле'}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {missing.length ? <p className="warn small">Нет в кабинете: {missing.map((c) => c.title).join(', ')}. Сначала создайте для них ценовые категории в кабинете, затем скачайте файл заново.</p> : null}
          <div className="wrap-row" style={{ gap: 12 }}>
            <button type="button" className="btn btn-primary" disabled={busy || !cats.some((c) => c.changes.length)} onClick={() => void send(file, mapOf(cats), true)}>Скачать файл с ценами из CRM</button>
            <span className="muted small">{changed ? `Изменится цен: ${changed}` : 'Цены в файле уже совпадают с CRM'}</span>
          </div>
        </>
      ) : null}
      <details>
        <summary style={{ cursor: 'pointer' }}>Данные для карточек в кабинете</summary>
        <p className="text-2 small" style={{ margin: '10px 0' }}>Характеристики через файл не загружаются — их выбирают в окне «Редактирование ценовой категории». Здесь то, что есть в CRM, в том же порядке.</p>
        <div className="table-box">
          <table className="table">
            <thead><tr><th>Машина</th>{cars[0]?.facts.map(([k]) => <th key={k}>{k}</th>)}</tr></thead>
            <tbody>{cars.map((c) => <tr key={c.id}><td style={{ fontWeight: 600 }}>{c.title}</td>{c.facts.map(([k, v]) => <td key={k} className="small">{v ?? <span className="muted">—</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </>
  );
}
