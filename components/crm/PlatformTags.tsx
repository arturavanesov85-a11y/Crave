// Где размещена машина — одинаковые пометки в списках и карточках проката и салона.
export type Platform = { name: 'Сайт' | 'Авито' | 'Яндекс' | 'Авто.ру'; label?: string; title: string; href?: string; bad?: boolean };

const CLS = { Сайт: 'ok', Авито: 'avito-tag', Яндекс: 'yandex-tag', 'Авто.ру': 'autoru-tag' };

export function PlatformTags({ list, empty = 'нигде' }: { list: Platform[]; empty?: string }) {
  if (!list.length) return <span className="muted small">{empty}</span>;
  return (
    <div className="wrap-row" style={{ gap: 4 }}>
      {list.map((p) => {
        const cls = `tag ${p.bad ? 'warn' : CLS[p.name]}`;
        const text = p.label ?? p.name;
        return p.href ? <a key={p.name} className={cls} href={p.href} title={p.title} target="_blank" rel="noreferrer">{text}</a> : <span key={p.name} className={cls} title={p.title}>{text}</span>;
      })}
    </div>
  );
}
