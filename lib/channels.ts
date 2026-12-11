// Каналы привлечения клиентов и заявок. Новый канал — добавить сюда строку.
export const CHANNELS: Record<string, { label: string; color: string }> = {
  site: { label: 'Сайт', color: '#c4aa88' },
  avito: { label: 'Авито', color: '#3ab4ff' },
  yandex: { label: 'Яндекс', color: '#ffcc00' },
  autoru: { label: 'Авто.ру', color: '#e3313a' },
  max: { label: 'Max', color: '#8b6cff' },
  crm: { label: 'Создана в CRM', color: '#9a9a9a' },
  telegram: { label: 'Telegram', color: '#5aa9e6' },
  phone: { label: 'Звонок', color: '#7fc28a' },
  instagram: { label: 'Instagram', color: '#e1306c' },
  whatsapp: { label: 'WhatsApp', color: '#25d366' },
};
/** Каналы по алфавиту — для фильтров, выбора и аналитики. */
export const CHANNEL_LIST = Object.entries(CHANNELS)
  .map(([key, c]) => ({ key, ...c }))
  .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
/** Каналы, которые сотрудник выбирает, создавая заявку вручную. */
export const MANUAL_CHANNELS = CHANNEL_LIST.filter((c) => c.key !== 'site');
export const isChannel = (c: string | null | undefined): c is string => !!c && c in CHANNELS;
/** Канал заявки с сайта по рекламной метке: переход из карточки Яндекса — «Яндекс Карты». */
export const channelFromUtm = (utm?: Record<string, string>) => (utm?.utm_source === 'yandex_maps' ? 'yandex' : 'site');
export const channelLabel = (c: string | null | undefined) => (c ? CHANNELS[c]?.label ?? c : '—');
