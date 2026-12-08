'use client';

// Вкладки карточки: все вкладки отрисованы сразу (формы и окна не сбрасываются), видна одна.
// Открытая вкладка хранится в адресе (#tariff), поэтому после сохранения и обновления страницы остаётся той же.
import { useEffect, useState } from 'react';

export type CardTab = { id: string; label: string; badge?: number; content: React.ReactNode };

export function CardTabs({ tabs }: { tabs: CardTab[] }) {
  const [cur, setCur] = useState(tabs[0]?.id);
  useEffect(() => {
    const h = location.hash.slice(1);
    if (tabs.some((t) => t.id === h)) setCur(h);
  }, [tabs]);
  const open = (id: string) => {
    setCur(id);
    history.replaceState(null, '', `#${id}`);
  };
  return (
    <>
      <div className="card-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === cur} onClick={() => open(t.id)}>
            {t.label}
            {t.badge ? <span className="count" style={{ marginLeft: 6 }}>{t.badge}</span> : null}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" hidden={t.id !== cur} className="stack">
          {t.content}
        </div>
      ))}
    </>
  );
}
