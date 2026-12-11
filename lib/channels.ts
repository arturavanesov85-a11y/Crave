// Каналы привлечения клиентов и заявок. Новый канал — добавить сюда строку.
export const CHANNELS: Record<string, { label: string; color: string }> = {
  site: { label: 'Сайт', color: '#c4aa88' },
  avito: { label: 'Авито', color: '#3ab4ff' },
  yandex: { label: 'Яндекс Карты', color: '#ffcc00' },
  crm: { label: 'Создана в CRM', color: '#9a9a9a' },
  telegram: { label: 'Telegram', color: '#5aa9e6' },
  phone: { label: 'Звонок', color: '#7fc28a' },
  instagram: { label: 'Instagram', color: '#e1306c' },
  whatsapp: { label: 'WhatsApp', color: '#25d366' },
};
/** Канал заявки с сайта по рекламной метке: переход из карточки Яндекса — «Яндекс Карты». */
export const channelFromUtm = (utm?: Record<string, string>) => (utm?.utm_source === 'yandex_maps' ? 'yandex' : 'site');
export const channelLabel = (c: string | null | undefined) => (c ? CHANNELS[c]?.label ?? c : '—');
