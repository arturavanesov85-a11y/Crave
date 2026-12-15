'use client';

// Ссылка с кнопкой «Скопировать».
import { useRef, useState } from 'react';

export function CopyLink({ label, url, open = true }: { label: string; url: string; open?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [done, setDone] = useState(false);
  const copy = async () => {
    ref.current?.select();
    try { await navigator.clipboard.writeText(url); } catch { document.execCommand('copy'); }
    setDone(true);
    setTimeout(() => setDone(false), 2000);
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="muted small">{label}</span>
      <div className="wrap-row" style={{ gap: 8 }}>
        <input ref={ref} className="input" readOnly value={url} aria-label={label} onFocus={(e) => e.target.select()} style={{ flex: '1 1 260px', minHeight: 38 }} />
        <button type="button" className="btn btn-primary btn-sm" onClick={copy}>{done ? 'Скопировано' : 'Скопировать'}</button>
        {open ? <a className="btn btn-quiet btn-sm" href={url} target="_blank" rel="noreferrer">Открыть</a> : null}
      </div>
    </div>
  );
}
