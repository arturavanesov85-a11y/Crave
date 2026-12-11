// Реестр каналов. Каждый канал (Telegram, Instagram, позже Авито, WhatsApp, сайт) регистрирует здесь
// функцию отправки. Ядро не знает деталей платформ: окно ответа 24 часа, лимиты, формат — внутри адаптера.
import { PermanentError } from './queue';

export type OutConv = { id: string; channel: string; subtype: string; threadKey: string; lastInAt: Date | null; contact: { externalId: string } };
export type ChannelAdapter = {
  /** Отправить текст. Ошибка с PermanentError — повторять бессмысленно (нет разрешения платформы). */
  send(conv: OutConv, text: string): Promise<{ externalId?: string }>;
  /** «Печатает…», если платформа поддерживает. */
  typing?(conv: OutConv): Promise<void>;
};

const adapters = new Map<string, ChannelAdapter>();

export function registerChannel(name: string, a: ChannelAdapter) {
  adapters.set(name, a);
}

export function channelAdapter(name: string): ChannelAdapter {
  const a = adapters.get(name);
  if (!a) throw new PermanentError(`Канал «${name}» не подключён`);
  return a;
}

// Песочница CRM: сообщения никуда не уходят, остаются в истории диалога.
registerChannel('test', { async send() { return {}; } });
