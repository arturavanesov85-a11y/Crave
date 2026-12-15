// Ссылки на карточки компании в Яндекс Картах (прокат и салон) — по ним открывается «Яндекс» в списках машин.
import { db } from './db';

export type YandexKind = 'rental' | 'sale';
export const YANDEX_CARD_KEY: Record<YandexKind, string> = { rental: 'yandex.card.rental', sale: 'yandex.card.sale' };

/** Только Яндекс Карты / Яндекс Бизнес по https; лишние параметры отбрасываются. '' — убрать ссылку, null — не подходит. */
export function yandexCardUrl(raw: string) {
  const s = raw.trim();
  if (!s) return '';
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || !/^(www\.)?yandex\.(ru|com)$|^(business|maps)\.yandex\.(ru|com)$/.test(u.hostname)) return null;
  return `https://${u.hostname}${u.pathname}`;
}

export async function yandexCards(): Promise<Record<YandexKind, string | null>> {
  const rows = await db.siteSetting.findMany({ where: { key: { in: Object.values(YANDEX_CARD_KEY) } } });
  const get = (k: YandexKind) => rows.find((r) => r.key === YANDEX_CARD_KEY[k])?.value || null;
  return { rental: get('rental'), sale: get('sale') };
}
