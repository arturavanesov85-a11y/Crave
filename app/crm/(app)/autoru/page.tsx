import { headers } from 'next/headers';
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { autoruSet } from '@/lib/autoru';
import { autoruChatConfigured, autoruChatId } from '@/lib/autoru-chat';
import { CopyLink } from '@/components/crm/CopyLink';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { platformTabs } from '@/lib/crm-sections';
import { db } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { DIRECTION_URLS } from '@/lib/site';

export const metadata = { title: 'Авто.ру' };

export default async function AutoruPage() {
  const user = await requireUser('sales.catalog');
  const h = await headers();
  const base = DIRECTION_URLS.sales.startsWith('http') ? DIRECTION_URLS.sales.replace(/\/$/, '') : `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
  const feedKey = process.env.AVITO_FEED_KEY;
  const cars = (await db.saleCar.findMany({ where: { avito: { contains: '"autoru"' } }, select: { id: true, title: true, year: true, status: true, avito: true }, orderBy: { sortOrder: 'asc' } }))
    .map((c) => ({ ...c, set: autoruSet(c) })).filter((c) => c.set.on && c.status !== 'sold');
  const [last, leads] = await Promise.all([
    db.notification.findFirst({ where: { key: { startsWith: 'autoru-msg:' } }, orderBy: { sentAt: 'desc' } }),
    db.lead.count({ where: { channel: 'autoru' } }),
  ]);
  return (
    <>
      <SectionTabs title="Площадки" tabs={platformTabs(user)} current="/crm/autoru" />
      <section className="card pad stack" style={{ gap: 12 }}>
        <h2>Чаты Авто.ру → заявки CRM</h2>
        <p className="text-2 small">Кабинет Авто.ру → «Настройки» → «Чаты» → «Подключить чаты» → «Добавить свой». Название канала — любое, например «CRAVE CRM». Скопируйте сюда два поля ниже и нажмите «Подключить».</p>
        {autoruChatConfigured() ? (
          <>
            <CopyLink label="URL для webhooks" url={`${base}/api/autoru/chat?key=${encodeURIComponent(autoruChatId())}`} open={false} />
            <CopyLink label="ChatId" url={autoruChatId()} open={false} />
            <p className="muted small">ChatId — секретный ключ канала: по нему CRM узнаёт сообщения от Авто.ру. Он есть и в адресе для webhooks — не пересылайте их посторонним.</p>
          </>
        ) : <p className="warn small">На сервере не задан AUTORU_CHAT_ID — чаты пока не подключить.</p>}
        <p className="small">Каждое новое обращение — заявка в «Продажах» с источником «Авто.ру», покупателю уходит автоответ, сотрудникам продаж — уведомление в Telegram. Ответить можно прямо из заявки. Телефон Авто.ру в чатах не передаёт — его нужно спросить у покупателя.</p>
        <p className="muted small">{last ? `Последнее сообщение с Авто.ру: ${fmtDateTime(last.sentAt)}` : 'Сообщений с Авто.ру ещё не было'} · заявок с Авто.ру: {leads}</p>
      </section>
      <section className="card pad stack" style={{ gap: 12 }}>
        <h2>Файл объявлений</h2>
        <p className="text-2 small">Кабинет Авто.ру → «Фиды» → «Легковые с пробегом», тип загрузки «Автоматический», отметьте «Удалять объявления».</p>
        <CopyLink label="Ссылка на файл" url={`${base}/api/autoru/feed${feedKey ? `?key=${encodeURIComponent(feedKey)}` : ''}`} />
        <p className="small">В файле: {cars.length} {cars.length === 1 ? 'машина' : cars.length < 5 && cars.length ? 'машины' : 'машин'}. Добавить или убрать — кнопкой в карточке машины.</p>
        {cars.length ? (
          <ul className="list">
            {cars.map((c) => (
              <li key={c.id}>
                <Link href={`/crm/sales-cars/${c.id}`}>{c.title}, {c.year}</Link>
                {c.set.url ? <a className="small" href={c.set.url} target="_blank" rel="noreferrer">объявление на Авто.ру</a> : <span className="muted small">ссылки на объявление нет</span>}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </>
  );
}
