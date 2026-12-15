// Авто.ру в карточке машины салона: модификация по каталогу Авто.ру (подобрана по модификации Авито),
// что мешает отправке и кнопка «Отправить на Авто.ру» / «Снять с Авто.ру».
import { ActionForm } from '@/components/crm/ActionForm';
import { PlatformTags, type Platform } from '@/components/crm/PlatformTags';
import type { AutoruMatch, AutoruSet } from '@/lib/autoru';

type Action = (prev: { error?: string; ok?: string } | undefined, fd: FormData) => Promise<{ error?: string; ok?: string } | undefined>;

export function autoruPlatform(set: AutoruSet, problems: string[]): Platform | null {
  if (!set.on) return null;
  const href = set.url || undefined;
  return problems.length
    ? { name: 'Авто.ру', label: 'Авто.ру: не уходит', title: problems.join('; '), bad: true, href }
    : { name: 'Авто.ру', title: href ? 'Открыть объявление на Авто.ру' : 'В файле для Авто.ру. Ссылку на объявление можно вставить в карточке машины', href };
}

export function AutoruSection({ carId, set, match, problems, since, sold, feedUrl, action }: { carId: string; set: AutoruSet; match: AutoruMatch; problems: string[]; since: string | null; sold: boolean; feedUrl: string; action: Action }) {
  const tag = autoruPlatform(set, problems);
  const { mod } = match;
  const others = match.candidates.filter((c) => c.techParamId !== mod?.techParamId);
  return (
    <section className="card pad stack" style={{ gap: 8 }}>
      <div className="wrap-row" style={{ gap: 8, alignItems: 'center' }}>
        <h2>Авто.ру</h2>
        <PlatformTags list={tag ? [tag] : []} empty="не размещается" />
        {set.on && !sold && since ? <span className="muted small">отправлено {since}</span> : null}
      </div>
      <p className="muted small">Объявление берётся из этой карточки. Модификацию по каталогу Авто.ру CRM подбирает сама по модификации Авито — вводить второй раз не нужно. Раздел на Авто.ру — «С пробегом».</p>
      {mod ? (
        <p className="small">
          Модификация на Авто.ру: <b>{mod.folder} · {mod.modification}</b> · {mod.body} · {mod.years}
          {match.auto ? <span className="muted"> — подобрано автоматически</span> : <span className="muted"> — выбрано вручную</span>}
        </p>
      ) : match.reason ? <p className="warn small">Модификация Авто.ру: {match.reason}.</p> : null}
      {!sold && (others.length || !match.auto) && match.candidates.length ? (
        <details open={!mod}>
          <summary className="small muted" style={{ cursor: 'pointer' }}>{mod ? 'Выбрать другую модификацию' : 'Выбрать модификацию'}</summary>
          <ActionForm action={action} hidden={{ id: carId, intent: 'pick' }} submit="Сохранить" variant="quiet" className="stack" style={{ gap: 6, marginTop: 6 }}>
            {match.candidates.slice(0, 12).map((c) => (
              <label key={c.techParamId} className="small row" style={{ gap: 6, alignItems: 'center' }}>
                <input type="radio" name="pick" value={c.techParamId} defaultChecked={c.techParamId === mod?.techParamId} />
                {c.folder} · {c.modification} · {c.body} · {c.years}{c.complectations.length ? <span className="muted"> · {c.complectations.slice(0, 4).join(', ')}</span> : null}
              </label>
            ))}
            {!match.auto && mod ? (
              <label className="small row" style={{ gap: 6, alignItems: 'center' }}><input type="radio" name="pick" value="" /> Подобрать автоматически</label>
            ) : null}
          </ActionForm>
        </details>
      ) : null}
      {sold ? <p className="small">Машина продана: в файле для Авто.ру её больше нет.</p> : null}
      {!sold && problems.length ? <p className="warn small">{set.on ? 'Сейчас в файл не попадает' : 'Чтобы отправить'}: {problems.join('; ')}.</p> : null}
      {!sold ? (
        <div className="wrap-row" style={{ gap: 8, alignItems: 'flex-start' }}>
          {set.on
            ? <ActionForm action={action} hidden={{ id: carId, intent: 'unpublish' }} submit="Снять с Авто.ру" variant="quiet" confirm="Снять объявление с Авто.ру?" />
            : <ActionForm action={action} hidden={{ id: carId, intent: 'publish' }} submit="Отправить на Авто.ру" variant="quiet" confirm="Отправить объявление на Авто.ру? Размещение платное: Авто.ру списывает плату за каждые сутки." />}
        </div>
      ) : null}
      {!sold ? (
        <details open={set.on && !set.url}>
          <summary className="small muted" style={{ cursor: 'pointer' }}>{set.url ? 'Изменить ссылку на объявление' : 'Ссылка на объявление на Авто.ру'}</summary>
          <ActionForm action={action} hidden={{ id: carId, intent: 'url' }} submit="Сохранить" variant="quiet" keepValues className="wrap-row" style={{ gap: 8, marginTop: 6 }}>
            <input className="input" name="url" defaultValue={set.url ?? ''} placeholder="https://auto.ru/cars/used/sale/…" aria-label="Ссылка на объявление Авто.ру" style={{ flex: '1 1 320px' }} />
          </ActionForm>
          <p className="muted small" style={{ marginTop: 4 }}>Когда объявление появится на Авто.ру, откройте его и скопируйте адрес — тогда «Авто.ру» в списке машин станет ссылкой. Если покупатель напишет в чат Авто.ру по этой машине, ссылка сохранится сама.</p>
        </details>
      ) : null}
      <details>
        <summary className="small muted" style={{ cursor: 'pointer' }}>Ссылка на файл для кабинета Авто.ру</summary>
        <p className="small" style={{ marginTop: 6 }}>Кабинет Авто.ру → Фиды → категория «Легковые с пробегом», тип загрузки «Автоматический», отметьте «Удалять объявления». Ссылка: <code style={{ wordBreak: 'break-all' }}>{feedUrl}</code></p>
      </details>
    </section>
  );
}
