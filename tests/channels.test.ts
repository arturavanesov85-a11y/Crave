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
