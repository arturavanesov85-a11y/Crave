// Что на самом деле с объявлениями на Авито: активно, заблокировано, снято. Только чтение.
// Списки машин не ждут Авито: показываем последнее известное, обновляем в фоне раз в 10 минут.
import type { Platform } from '@/components/crm/PlatformTags';
import { avitoApi, avitoConfigured, type AvitoAccount } from './avito-api';

export type AdState = { id: string; status: string; reason: string | null };
export type Ads = { byId: Map<string, AdState>; /** наш Id из файла → номер объявления */ byAd: Map<string, string> };

type Item = { id: number; status: string };
type Upload = { ad_id: string; avito_id?: number | null; messages?: { type: string; title?: string }[] };

async function load(acc: AvitoAccount): Promise<Ads> {
  const byId: Ads['byId'] = new Map(), byAd: Ads['byAd'] = new Map();
  for (let page = 1; page <= 10; page++) {
    const { resources } = await avitoApi<{ resources: Item[] }>(`/core/v1/items?per_page=100&page=${page}&status=active,blocked,rejected,removed,old`, undefined, acc);
    for (const x of resources) byId.set(String(x.id), { id: String(x.id), status: x.status, reason: null });
    if (resources.length < 100) break;
  }
  // Отчёт автозагрузки: номера объявлений, созданных из файла, и причины блокировки. Пока автозагрузка не настроена, его нет.
  try {
    for (let page = 1, pages = 1; page <= Math.min(pages, 10); page++) {
      const r = await avitoApi<{ items: Upload[]; meta?: { pages?: number } }>(`/autoload/v4/uploads/last_successful/items?page=${page}`, undefined, acc);
      pages = r.meta?.pages ?? 1;
      for (const x of r.items) {
        if (!x.avito_id) continue;
        byAd.set(x.ad_id, String(x.avito_id));
        const ad = byId.get(String(x.avito_id));
        if (ad) ad.reason = x.messages?.find((m) => m.type === 'error' && m.title)?.title?.replace(/[.]$/, '') ?? null;
      }
    }
  } catch { /* без отчёта остаются статусы по номерам объявлений */ }
  // «Последняя успешная» загрузка у Авито бывает не самой свежей: объявления, созданные позже
  // (например, «Выложить как новое»), в отчёте ещё нет. Про такие спрашиваем Авито напрямую —
  // один раз на объявление: ответ запоминаем, повторно не спрашиваем.
  const memo = (asked[acc] ??= new Map());
  const known = new Set(byAd.values());
  const fresh = [...byId.keys()].filter((id) => !known.has(id) && !memo.has(id));
  try {
    for (let i = 0; i < fresh.length; i += 50) {
      const part = fresh.slice(i, i + 50);
      const r = await avitoApi<{ items: { ad_id: string; avito_id: number }[] }>(`/autoload/v2/items/ad_ids?query=${part.join(',')}`, undefined, acc);
      for (const id of part) memo.set(id, null); // объявление выложено вручную — не из файла
      for (const x of r.items ?? []) if (x.ad_id && x.avito_id) memo.set(String(x.avito_id), x.ad_id);
    }
  } catch { /* спросим при следующем обновлении */ }
  for (const [avitoId, adId] of memo) if (adId && byId.has(avitoId)) byAd.set(adId, avitoId);
  return { byId, byAd };
}

/** номер объявления → наш Id из файла (null — не из файла); спрашиваем у Авито один раз */
const asked: Partial<Record<AvitoAccount, Map<string, string | null>>> = {};

const cache: Partial<Record<AvitoAccount, { at: number; data: Ads | null; job: Promise<void> | null }>> = {};

/** null — Авито не подключено или не ответило: статус неизвестен. */
export async function avitoAds(acc: AvitoAccount): Promise<Ads | null> {
  if (!avitoConfigured(acc)) return null;
  const c = (cache[acc] ??= { at: 0, data: null, job: null });
  if (!c.job && Date.now() - c.at > 10 * 60_000) {
    c.job = load(acc)
      .then((d) => { c.data = d; }, (e) => { console.error('avito status', acc, e instanceof Error ? e.message : e); })
      .finally(() => { c.at = Date.now(); c.job = null; });
  }
  if (!c.data && c.job) await Promise.race([c.job, new Promise((r) => setTimeout(r, 4000))]);
  return c.data;
}

/** undefined — статус неизвестен, null — такого объявления на Авито нет. */
export function findAd(ads: Ads | null, adId: string, avitoId?: string): AdState | null | undefined {
  if (!ads) return undefined;
  return ads.byId.get(avitoId || ads.byAd.get(adId) || '') ?? null;
}

const OFF: Record<string, string> = { blocked: 'заблокировано', rejected: 'отклонено', removed: 'снято', old: 'снято' };

/** Пометка «Авито»: что отправлено из CRM и что с объявлением на самом деле. */
export function avitoPlatform(p: { sent: boolean; sold?: boolean; problems: string[]; ad: AdState | null | undefined; avitoId?: string }): Platform | null {
  const id = p.ad?.id ?? p.avitoId;
  const tag = (note: string, title: string, bad = false): Platform => ({ name: 'Авито', label: note ? `Авито: ${note}` : 'Авито', title, bad, href: id ? `https://www.avito.ru/${id}` : undefined });
  const active = p.ad?.status === 'active';
  if (p.sold) return active ? tag('ещё активно', 'Машина продана. Авито снимет объявление при ближайшей автозагрузке; закрыть его именно как проданное можно только в кабинете Авито', true) : null;
  if (!p.sent) return active ? tag('ещё активно', 'Объявление активно на Авито, но из CRM не отправлено') : null;
  if (p.problems.length) return tag('не уходит', p.problems.join('; '), true);
  if (p.ad === undefined) return tag('', 'Отправлено из CRM; статус на Авито сейчас неизвестен');
  if (!p.ad) return tag('ждёт загрузки', 'Появится после ближайшей автозагрузки');
  if (active) return tag('', 'Объявление активно на Авито');
  return tag(OFF[p.ad.status] ?? p.ad.status, p.ad.reason ?? 'Подробности — в кабинете Авито', true);
}
