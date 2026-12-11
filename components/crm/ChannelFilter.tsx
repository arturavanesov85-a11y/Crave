// Фильтр заявок по источнику: «Все» и источники по алфавиту с числом заявок (пустые не показываются).
import Link from 'next/link';
import { CHANNEL_LIST } from '@/lib/channels';

export function ChannelFilter({ counts, current, href }: { counts: Record<string, number>; current: string; href: (channel: string) => string }) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const known = new Set(CHANNEL_LIST.map((c) => c.key));
  const items = [
    ...CHANNEL_LIST.filter((c) => counts[c.key] || c.key === current),
    // Неизвестные каналы (старые записи) — в конце, как есть.
    ...Object.keys(counts).filter((k) => !known.has(k)).map((k) => ({ key: k, label: k, color: undefined as string | undefined })),
  ];
  if (!total && !current) return null;
  return (
    <nav className="wrap-row" style={{ gap: 6 }} aria-label="Источник заявки">
      <span className="muted small">Источник:</span>
      <Link className={`chip${!current ? ' on' : ''}`} href={href('')}>Все · {total}</Link>
      {items.map((c) => (
        <Link key={c.key} className={`chip${current === c.key ? ' on' : ''}`} href={href(c.key)} style={current === c.key ? undefined : { color: c.color }}>
          {c.label} · {counts[c.key] ?? 0}
        </Link>
      ))}
    </nav>
  );
}
