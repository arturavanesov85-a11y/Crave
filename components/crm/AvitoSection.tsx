// Авито: объявление собирается из карточки машины (каталог Авито, цена, описание, фото),
// здесь — только статус и кнопка отправки. Один блок для салона и проката.
import { ActionForm } from '@/components/crm/ActionForm';
import { PlatformTags, type Platform } from '@/components/crm/PlatformTags';

type Action = (prev: { error?: string; ok?: string } | undefined, fd: FormData) => Promise<{ error?: string; ok?: string } | undefined>;

type Props = {
  carId: string; live: boolean; sold?: boolean; onSite: boolean; problems: string[]; since: string | null; avitoId: string; tag: Platform | null; about: string; action: Action; canWrite?: boolean;
  preview?: string; // текст объявления целиком
  children?: React.ReactNode; // «Настроить» у проката
};

export function AvitoSection({ carId, live, sold = false, onSite, problems, since, avitoId, tag, about, action, canWrite = true, preview, children }: Props) {
  return (
    <section className="card pad stack" style={{ gap: 8 }}>
      <div className="wrap-row" style={{ gap: 8, alignItems: 'center' }}>
        <h2>Авито</h2>
        <PlatformTags list={tag ? [tag] : []} empty="не размещается" />
        {live && !sold && since ? <span className="muted small">отправлено {since}</span> : null}
      </div>
      {tag?.bad && !sold ? <p className="warn small">{tag.title}.</p> : null}
      <p className="muted small">{about}</p>
      {sold ? (
        <p className="small">Машина продана: в файле для Авито её больше нет, и Авито снимет объявление при ближайшей автозагрузке. Причину «продано» через автозагрузку передать нельзя. Если она нужна, закройте объявление в кабинете Авито сами.</p>
      ) : live ? (
        <p className="small">Изменения в карточке уходят на Авито сами при ближайшей автозагрузке, повторно отправлять не нужно.{onSite ? '' : ' С сайта машина снята, но на Авито остаётся, пока не нажать «Снять с Авито».'}</p>
      ) : null}
      {avitoId ? <p className="small">Связано с объявлением на Авито: <a href={`https://www.avito.ru/${avitoId}`} target="_blank" rel="noreferrer">№{avitoId}</a>. {live || sold ? '' : 'После отправки автозагрузка обновит это объявление данными из карточки, второе не появится.'}</p> : null}
      {preview ? (
        <details>
          <summary className="small muted" style={{ cursor: 'pointer' }}>Посмотреть текст объявления</summary>
          <p className="small text-2" style={{ whiteSpace: 'pre-line', marginTop: 6 }}>{preview}</p>
        </details>
      ) : null}
      {canWrite && !sold ? (
        <>
          <details>
            <summary className="small muted" style={{ cursor: 'pointer' }}>{avitoId ? 'Изменить номер объявления' : 'Машина уже размещена на Авито вручную?'}</summary>
            <ActionForm action={action} hidden={{ id: carId, intent: 'link' }} submit="Сохранить" variant="quiet" className="row" style={{ gap: 6, marginTop: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="field" style={{ flex: 1, minWidth: 200 }}>Номер объявления (цифры в конце ссылки)<input className="input" name="avitoId" defaultValue={avitoId} inputMode="numeric" placeholder="8546030713" /></label>
            </ActionForm>
          </details>
          {problems.length && !live ? <p className="warn small">Чтобы отправить: {problems.join('; ')}.</p> : null}
          <div className="wrap-row" style={{ gap: 8, alignItems: 'flex-start' }}>
            {children}
            {live
              ? <ActionForm action={action} hidden={{ id: carId, intent: 'unpublish' }} submit="Снять с Авито" variant="quiet" confirm="Снять объявление с Авито?" />
              : <ActionForm action={action} hidden={{ id: carId, intent: 'publish' }} submit="Отправить на Авито" variant="quiet" confirm="Отправить объявление на Авито? Оно займёт место в пакете тарифа." />}
          </div>
        </>
      ) : null}
    </section>
  );
}
