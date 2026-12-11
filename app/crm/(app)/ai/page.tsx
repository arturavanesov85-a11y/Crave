// «AI-менеджер» — состояние платформы и настройки: аварийная остановка, модели, режимы по каналам,
// лимиты расходов, ссылки каталога, очередь задач и сигналы. Диалоги, инструкции и база знаний — следующие этапы.
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { fmtDateTime } from '@/lib/dates';
import { can } from '@/lib/permissions';
import { usersById } from '@/lib/crm-data';
import { ActionForm } from '@/components/crm/ActionForm';
import { SectionTabs } from '@/components/crm/SectionTabs';
import { aiTabs } from '@/lib/crm-sections';
import { AI_CHANNELS, AI_MODES, AI_SUBTYPES, DEFAULT_MODE, aiSettings, type ProviderName } from '@/lib/ai/settings';
import { providerReady, spent } from '@/lib/ai/llm';
import { queueStats } from '@/lib/ai/jobs';
import { ALERT_LEVELS, type AlertLevel } from '@/lib/ai/intents';
import { aiAlertCloseAction, aiLimitsAction, aiLinksAction, aiModelsAction, aiModesAction, aiPingAction, aiPricesAction, aiRetryJobAction, aiStopAction } from '../../ai-actions';

export const metadata = { title: 'AI-менеджер' };

const rub = (kop: number) => `${(kop / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;
const PROVIDERS: Record<ProviderName, string> = { openai: 'OpenAI (GPT)', yandex: 'Yandex AI Studio' };
// Какие типы обращений есть у каналов (у Авито и сайта — только личные сообщения).
const SUBTYPES_OF: Record<string, (keyof typeof AI_SUBTYPES)[]> = { tg: ['direct', 'button', 'discussion'], ig: ['direct', 'comment'], avito: ['direct'], wa: ['direct'], web: ['direct'] };

export default async function AiPage() {
  const user = await requireUser(['ai.dialogs', 'ai.manage']);
  if (!can(user, 'ai.manage')) redirect('/crm/ai/sandbox'); // с правом «Диалоги AI» обзор не показываем
  const manage = can(user, 'ai.manage');
  const [s, money, queue, failed, alerts, byId] = await Promise.all([
    aiSettings(),
    spent(),
    queueStats(),
    db.aiJob.findMany({ where: { status: 'failed' }, orderBy: { createdAt: 'desc' }, take: 10 }),
    db.aiAlert.findMany({ where: { status: { not: 'closed' } }, orderBy: { createdAt: 'desc' }, take: 20 }),
    usersById(),
  ]);
  const ready = { openai: providerReady('openai'), yandex: providerReady('yandex') };
  const relay = Boolean(process.env.OPENAI_BASE_URL);

  return (
    <>
      <SectionTabs title="AI-менеджер" tabs={aiTabs(user)} current="/crm/ai" />

      <section className="card pad stack" style={s.stop.on ? { borderColor: 'var(--warn)' } : undefined}>
        <div className="row">
          <h2>{s.stop.on ? 'Автоматические ответы остановлены' : 'Автоматические ответы работают по режимам каналов'}</h2>
          {manage ? (
            s.stop.on ? (
              <ActionForm action={aiStopAction} hidden={{ on: '0' }} submit="Включить ответы снова" confirm="Включить автоматические ответы снова?" />
            ) : (
              <ActionForm action={aiStopAction} hidden={{ on: '1' }} submit="Остановить все ответы" variant="danger" confirm="Остановить автоматические ответы во всех каналах? Анализ обращений и заявки продолжат работать." className="wrap-row">
                <input className="input" name="reason" placeholder="Причина (необязательно)" style={{ maxWidth: 260 }} />
              </ActionForm>
            )
          ) : null}
        </div>
        {s.stop.on ? <p className="warn small">Остановил {s.stop.by ? byId.get(s.stop.by)?.fullName ?? 'сотрудник' : 'сотрудник'}{s.stop.at ? `, ${fmtDateTime(new Date(s.stop.at))}` : ''}{s.stop.reason ? ` — ${s.stop.reason}` : ''}. Сообщения клиентов принимаются, анализируются и попадают в заявки; ответы не отправляются.</p> : null}
        <div className="wrap-row small">
          <span className={`tag ${ready.openai ? 'ok' : 'warn'}`}>OpenAI: {ready.openai ? `ключ задан${relay ? ', через посредника' : ''}` : 'нет ключа'}</span>
          <span className={`tag ${ready.yandex ? 'ok' : 'warn'}`}>Яндекс: {ready.yandex ? 'ключ задан' : 'нет ключа'}</span>
          <span className="tag">Расход сегодня: {rub(money.dayKop)}{s.limits.dayKop ? ` из ${rub(s.limits.dayKop)}` : ''}</span>
          <span className="tag">За месяц: {rub(money.monthKop)}{s.limits.monthKop ? ` из ${rub(s.limits.monthKop)}` : ''}</span>
          <span className="tag">Очередь: {queue.pending ?? 0} ждут · {queue.running ?? 0} в работе · {queue.failed ?? 0} с ошибкой</span>
        </div>
        <p className="muted small">Каналы (Telegram, Instagram) подключаются на следующих этапах. Ключи моделей вносятся только в файл .env на сервере.</p>
      </section>

      {alerts.length ? (
        <section className="card pad stack">
          <h2>Сигналы · {alerts.length}</h2>
          <ul className="list">
            {alerts.map((a) => (
              <li key={a.id}>
                <span className={`tag ${a.level === 'high' || a.level === 'critical' ? 'warn' : ''}`}>{ALERT_LEVELS[a.level as AlertLevel] ?? a.level}</span>
                <span className="grow small"><strong>{a.text}</strong>{a.explanation ? <><br /><span className="muted">{a.explanation.slice(0, 300)}</span></> : null}{a.recommendation ? <><br />{a.recommendation}</> : null}</span>
                <span className="muted small">{fmtDateTime(a.createdAt)}</span>
                <ActionForm action={aiAlertCloseAction} hidden={{ id: a.id }} submit="Закрыть" variant="quiet" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {manage ? (
        <>
          <section className="card pad stack">
            <h2>Режимы по каналам</h2>
            <p className="muted small">По умолчанию — «{AI_MODES[DEFAULT_MODE]}»: AI готовит ответ, сотрудник отправляет. Полностью автоматический режим включается после приёмки.</p>
            <ActionForm action={aiModesAction} submit="Сохранить режимы" className="stack" keepValues>
              <div className="stack" style={{ gap: 8 }}>
                {Object.entries(AI_CHANNELS).map(([ch, label]) => (
                  <div key={ch} className="wrap-row" style={{ alignItems: 'center' }}>
                    <strong style={{ flex: '0 0 130px' }}>{label}</strong>
                    {SUBTYPES_OF[ch].map((sub) => (
                      <label key={sub} className="field" style={{ flex: '1 1 200px' }}>
                        <span className="small muted">{AI_SUBTYPES[sub]}</span>
                        <select className="input" name={`${ch}.${sub}`} defaultValue={s.modes[`${ch}.${sub}`] ?? DEFAULT_MODE}>
                          {Object.entries(AI_MODES).map(([m, l]) => <option key={m} value={m}>{l}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </ActionForm>
          </section>

          <section className="card pad stack">
            <h2>Модели</h2>
            <p className="muted small">Основная модель отвечает клиентам; если она недоступна — запрос уходит резервной. Модель анализа определяет намерение, тональность и приоритет. Названия моделей — как в документации провайдера.</p>
            <ActionForm action={aiModelsAction} submit="Сохранить модели" className="stack" keepValues>
              <div className="wrap-row">
                <label className="field" style={{ flex: '1 1 200px' }}>Основной провайдер<select className="input" name="provider" defaultValue={s.models.provider}>{Object.entries(PROVIDERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="field" style={{ flex: '1 1 200px' }}>Резерв<select className="input" name="fallback" defaultValue={s.models.fallback ?? ''}><option value="">Без резерва</option>{Object.entries(PROVIDERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="field" style={{ flex: '0 1 160px' }}>Температура (Яндекс)<input className="input" name="temperature" defaultValue={String(s.models.temperature)} inputMode="decimal" /></label>
              </div>
              {(['openai', 'yandex'] as const).map((p) => (
                <div key={p} className="wrap-row">
                  <strong style={{ flex: '0 0 130px', alignSelf: 'center' }}>{PROVIDERS[p]}</strong>
                  <label className="field" style={{ flex: '1 1 180px' }}>Ответы<input className="input" name={`${p}.reply`} defaultValue={s.models[p].reply} required /></label>
                  <label className="field" style={{ flex: '1 1 180px' }}>Анализ<input className="input" name={`${p}.analyze`} defaultValue={s.models[p].analyze} required /></label>
                  <label className="field" style={{ flex: '1 1 180px' }}>Эмбеддинги<input className="input" name={`${p}.embed`} defaultValue={s.models[p].embed} required /></label>
                </div>
              ))}
            </ActionForm>
            <div className="wrap-row">
              {(['openai', 'yandex'] as const).map((p) => <ActionForm key={p} action={aiPingAction} hidden={{ provider: p }} submit={`Проверить связь: ${PROVIDERS[p]}`} variant="quiet" />)}
            </div>
          </section>

          <section className="card pad stack">
            <h2>Лимиты и паузы</h2>
            <ActionForm action={aiLimitsAction} submit="Сохранить" className="stack" keepValues>
              <div className="wrap-row">
                <label className="field" style={{ flex: '1 1 180px' }}>Расход в сутки, ₽ (0 — без лимита)<input className="input" name="dayRub" defaultValue={String(s.limits.dayKop / 100)} inputMode="decimal" /></label>
                <label className="field" style={{ flex: '1 1 180px' }}>Расход в месяц, ₽<input className="input" name="monthRub" defaultValue={String(s.limits.monthKop / 100)} inputMode="decimal" /></label>
                <label className="field" style={{ flex: '1 1 180px' }}>Ответов AI в одном диалоге за час<input className="input" name="repliesPerConversationHour" defaultValue={String(s.limits.repliesPerConversationHour)} inputMode="numeric" /></label>
                <label className="field" style={{ flex: '1 1 180px' }}>Сообщений клиента в минуту (больше — спам)<input className="input" name="clientMessagesPerMinute" defaultValue={String(s.limits.clientMessagesPerMinute)} inputMode="numeric" /></label>
              </div>
              <div className="wrap-row">
                <label className="field" style={{ flex: '1 1 260px' }}>Пауза для склейки сообщений клиента, сек<input className="input" name="debounceSec" defaultValue={String(s.timing.debounceSec)} inputMode="decimal" /></label>
                <label className="wrap-row small" style={{ alignItems: 'center' }}><input type="checkbox" name="typing" defaultChecked={s.timing.typing} /> Показывать «печатает…», пока готовится ответ</label>
              </div>
            </ActionForm>
          </section>

          <section className="card pad stack">
            <h2>Цены моделей</h2>
            <p className="muted small">Для учёта расходов и лимитов. Строка: модель; ₽ за 1 млн входящих токенов; ₽ за 1 млн исходящих.</p>
            <ActionForm action={aiPricesAction} submit="Сохранить цены" className="stack" keepValues>
              <textarea className="input" name="prices" rows={5} defaultValue={Object.entries(s.prices).map(([m, p]) => `${m}; ${p.inKop / 100}; ${p.outKop / 100}`).join('\n')} />
            </ActionForm>
          </section>

          <section className="card pad stack">
            <h2>Ссылки каталога</h2>
            <p className="muted small">Для меню бота и закреплённой публикации в канале.</p>
            <ActionForm action={aiLinksAction} submit="Сохранить ссылки" className="stack" keepValues>
              <div className="wrap-row">
                {([['sales', 'Автомобили в продаже'], ['rental', 'Автомобили в аренде'], ['order', 'Автомобили под заказ'], ['service', 'Сервисное обслуживание'], ['lead', 'Оставить заявку (ссылка на бота)']] as const).map(([k, l]) => (
                  <label key={k} className="field" style={{ flex: '1 1 260px' }}>{l}<input className="input" name={k} defaultValue={s.links[k]} placeholder="https://" /></label>
                ))}
              </div>
            </ActionForm>
          </section>

          {failed.length ? (
            <section className="card pad stack">
              <h2>Задачи с ошибкой</h2>
              <ul className="list">
                {failed.map((j) => (
                  <li key={j.id}>
                    <span className="small" style={{ flex: '0 0 120px' }}>{j.kind}</span>
                    <span className="grow small muted">{j.error?.slice(0, 200)}</span>
                    <span className="muted small">{fmtDateTime(j.createdAt)} · попыток {j.attempts}</span>
                    <ActionForm action={aiRetryJobAction} hidden={{ id: j.id }} submit="Повторить" variant="quiet" />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </>
  );
}
