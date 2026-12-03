'use client';

// «Настроить»: соответствие машины проката каталогу Авито и отметка «Выгружать».
import { useEffect, useRef, useState } from 'react';
import { rentCarAction } from '@/app/crm/avito-rental-actions';
import { ActionForm } from '@/components/crm/ActionForm';
import type { ModInfo } from '@/lib/avito';
import type { RentCar } from '@/lib/avito-rental';

type Props = { id: string; title: string; year: number; set: RentCar; classes: string[]; extras: string[] };

async function load(q: Record<string, string>) {
  const r = await fetch(`/api/avito/catalog?${new URLSearchParams(q)}`);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Каталог Авито недоступен');
  return j;
}

export function RentCarDialog(p: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-quiet btn-sm" onClick={() => { setOpen(true); ref.current?.showModal(); }}>Настроить</button>
      <dialog ref={ref} onClose={() => setOpen(false)}>
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 style={{ fontSize: 18, fontWeight: 600 }}>{p.title}, {p.year}</h2>
          <button type="button" className="btn btn-quiet btn-sm" aria-label="Закрыть" onClick={() => ref.current?.close()}>✕</button>
        </div>
        {open ? <Fields {...p} onDone={() => ref.current?.close()} /> : null}
      </dialog>
    </>
  );
}

function Fields({ id, year, set, classes, extras, onDone }: Props & { onDone: () => void }) {
  const [make, setMake] = useState(set.make);
  const [model, setModel] = useState(set.model);
  const [gen, setGen] = useState(set.generation);
  const [mod, setMod] = useState(set.modification ? `${set.modification}||${set.body}` : '');
  const [makes, setMakes] = useState<string[]>([]);
  const [models, setModels] = useState<string[]>([]);
  const [gens, setGens] = useState<string[]>([]);
  const [mods, setMods] = useState<ModInfo[]>([]);
  const [err, setErr] = useState('');
  const fail = (e: Error) => setErr(e.message);
  useEffect(() => { load({}).then((j) => setMakes(j.makes)).catch(fail); }, []);
  useEffect(() => { setModels([]); if (make) load({ make }).then((j) => setModels(j.models)).catch(fail); }, [make]);
  useEffect(() => { setGens([]); if (make && model) load({ make, model, year: String(year) }).then((j) => setGens(j.generations)).catch(fail); }, [make, model, year]);
  useEffect(() => {
    setMods([]);
    if (!make || !model || !gen) return;
    load({ make, model, generation: gen }).then((j: { modifications: ModInfo[] }) => {
      setMods(j.modifications);
      // Модификация из карточки машины хранится без кузова — дополняем.
      setMod((m) => (m.endsWith('||') ? m + (j.modifications.find((x) => x.name === m.slice(0, -2))?.body ?? '') : m));
    }).catch(fail);
  }, [make, model, gen]);

  const modOpts = [...new Map(mods.map((m) => [`${m.name}||${m.body}`, `${m.name} · ${m.body}`])).entries()];
  const same = (a: string[]) => a.map((x): [string, string] => [x, x]);
  const select = (label: string, name: string, value: string, change: (v: string) => void, opts: [string, string][], ready: boolean) => (
    <label className="field">{label}
      <select className="input" name={name} value={value} onChange={(e) => change(e.target.value)} required disabled={!ready}>
        <option value="">{ready ? 'Выберите' : '—'}</option>
        {value && !opts.some(([v]) => v === value) ? <option value={value}>{value.replace('||', ' · ')}</option> : null}
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  return (
    <ActionForm action={rentCarAction} submit="Сохранить" hidden={{ vehicleId: id }} className="stack" style={{ gap: 12 }} keepValues onDone={onDone}>
      <label className="check"><input type="checkbox" name="on" defaultChecked={set.on || !set.modification} />Выгружать на Авито</label>
      {err ? <p className="error-text">{err}</p> : null}
      <div className="grid-2 stack-sm">
        {select('Марка по каталогу Авито', 'make', make, (v) => { setMake(v); setModel(''); setGen(''); setMod(''); }, same(makes), true)}
        {select('Модель', 'model', model, (v) => { setModel(v); setGen(''); setMod(''); }, same(models), !!make)}
        {select('Поколение', 'generation', gen, (v) => { setGen(v); setMod(''); }, same(gens), !!model)}
        {select('Модификация', 'modification', mod, setMod, modOpts, !!gen)}
        <label className="field">Класс<select className="input" name="cls" defaultValue={set.cls}>{classes.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field">№ объявления на Авито, если уже есть<input className="input" name="avitoId" inputMode="numeric" defaultValue={set.avitoId} placeholder="необязательно" /></label>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="muted small" style={{ padding: 0 }}>Есть в машине</legend>
        <div className="grid-2">{extras.map((x) => <label key={x} className="check"><input type="checkbox" name="extra" value={x} defaultChecked={set.extra.includes(x)} />{x}</label>)}</div>
      </fieldset>
    </ActionForm>
  );
}
