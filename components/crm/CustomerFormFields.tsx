// Поля карточки клиента — общие для «Добавить клиента» и «Редактировать».
import { MIN_AGE_YEARS, MIN_EXPERIENCE_YEARS } from '@/lib/customers';
import { toLocalInput } from '@/lib/dates';
import { formatPhone } from '@/lib/orders';
import { DIRECTION_LABEL, type Direction } from '@/lib/permissions';

type Card = { fullName: string; phone: string | null; email: string | null; birthDate: Date | null; drivingSince: Date | null; isForeign: boolean; notes: string | null; directions: { direction: string }[] };
const ORDER: Direction[] = ['sales', 'rental', 'service'];
const ymd = (d: Date | null | undefined) => (d ? toLocalInput(d).slice(0, 10) : '');

export function CustomerFormFields({ customer: c, mine }: { customer?: Card; mine: Direction[] }) {
  const has = (d: Direction) => (c ? c.directions.some((x) => x.direction === d) : mine.length === 1 && mine[0] === d);
  return (
    <>
      <label className="field">Имя и фамилия<input className="input" name="fullName" defaultValue={c?.fullName} required autoComplete="off" /></label>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="muted small" style={{ padding: 0 }}>Направления</legend>
        <div className="wrap-row" style={{ gap: '0 20px' }}>
          {/* Чужое направление можно добавить, но снять его может только сотрудник этого направления или владелец. */}
          {ORDER.map((d) => <label key={d} className="check"><input type="checkbox" name="directions" value={d} defaultChecked={has(d)} disabled={!!c && has(d) && !mine.includes(d)} />{DIRECTION_LABEL[d]}</label>)}
        </div>
      </fieldset>
      <div className="grid-2 stack-sm">
        <label className="field">Телефон<input className="input" name="phone" type="tel" defaultValue={c?.phone ? formatPhone(c.phone) : ''} required={!c || !!c.phone} placeholder="+7 999 123-45-67" autoComplete="off" /></label>
        <label className="field">E-mail<input className="input" name="email" type="email" defaultValue={c?.email ?? ''} autoComplete="off" /></label>
        <label className="field">Дата рождения<input className="input" name="birthDate" type="date" defaultValue={ymd(c?.birthDate)} /></label>
        <label className="field">Водительский стаж с<input className="input" name="drivingSince" type="date" defaultValue={ymd(c?.drivingSince)} /></label>
      </div>
      <label className="check"><input type="checkbox" name="isForeign" defaultChecked={c?.isForeign} />Иностранный гражданин (залог может быть увеличен)</label>
      <label className="field">Заметки<textarea className="input" name="notes" rows={3} defaultValue={c?.notes ?? ''} /></label>
      <p className="muted small">Требования к арендатору: от {MIN_AGE_YEARS} лет, стаж от {String(MIN_EXPERIENCE_YEARS).replace('.', ',')} лет.</p>
    </>
  );
}
