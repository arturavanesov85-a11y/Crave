// Яндекс Бизнес: попадает ли машина в прайс-лист. От сайта не зависит — снимается только кнопкой.
import { yandexAction } from '@/app/crm/platform-actions';
import { ActionForm } from '@/components/crm/ActionForm';
import { PlatformTags } from '@/components/crm/PlatformTags';
import { yandexPlatform } from '@/lib/yandex';
import { yandexCards } from '@/lib/yandex-card';

export async function YandexSection({ kind, id, on, problem, onSite, canWrite = true }: { kind: 'rental' | 'sale'; id: string; on: boolean; problem: string | null; onSite: boolean; canWrite?: boolean }) {
  const tag = yandexPlatform(on, problem, (await yandexCards())[kind]);
  return (
    <section className="card pad stack" style={{ gap: 8 }}>
      <div className="wrap-row" style={{ gap: 8, alignItems: 'center' }}>
        <h2>Яндекс</h2>
        <PlatformTags list={tag ? [tag] : []} empty="не размещается" />
      </div>
      <p className="muted small">Прайс-лист карточки компании в Яндекс Бизнесе (Карты и Поиск). Цена, описание и первое фото берутся из этой карточки.</p>
      {on && !onSite ? <p className="small">С сайта машина снята, но в прайс-листе Яндекса остаётся, пока не нажать «Убрать из Яндекса».</p> : null}
      {problem ? <p className="warn small">{on ? 'Сейчас в прайс-лист не попадает' : 'Чтобы отправить'}: {problem}.</p> : null}
      {canWrite
        ? <ActionForm action={yandexAction} hidden={{ kind, id, on: on ? '0' : '1' }} submit={on ? 'Убрать из Яндекса' : 'Отправить в Яндекс'} variant="quiet" confirm={on ? 'Убрать машину из прайс-листа Яндекса?' : 'Добавить машину в прайс-лист Яндекса?'} />
        : null}
    </section>
  );
}
