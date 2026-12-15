// Источники заявок: список по алфавиту, проверка канала.
import { describe, expect, it } from 'vitest';
import { CHANNEL_LIST, MANUAL_CHANNELS, isChannel } from '@/lib/channels';

describe('источники заявок', () => {
  it('по алфавиту: сначала русские названия, затем латинские', () => {
    expect(CHANNEL_LIST.map((c) => c.label)).toEqual(['Авито', 'Авто.ру', 'Звонок', 'Сайт', 'Создана в CRM', 'Яндекс', 'Instagram', 'Max', 'Telegram', 'WhatsApp']);
  });
  it('вручную нельзя поставить «Сайт»; неизвестный канал не принимается', () => {
    expect(MANUAL_CHANNELS.some((c) => c.key === 'site')).toBe(false);
    expect(isChannel('whatsapp')).toBe(true);
    expect(isChannel('max')).toBe(true);
    expect(isChannel('hack')).toBe(false);
  });
});

import { autoruPhotos } from '@/lib/autoru';
describe('фото для Авто.ру', () => {
  const many = JSON.stringify(Array.from({ length: 45 }, (_, i) => `/p${i}.webp`));
  it('машина на учёте: последнее фото с госномером всегда в объявлении', () => {
    const p = autoruPhotos({ photos: many, platePhoto: true });
    expect(p).toHaveLength(40);
    expect(p.at(-1)).toBe('/p44.webp');
  });
  it('без отметки — первые 40', () => {
    expect(autoruPhotos({ photos: many, platePhoto: false }).at(-1)).toBe('/p39.webp');
  });
});
