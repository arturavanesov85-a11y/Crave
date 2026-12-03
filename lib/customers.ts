// Требования к водителю заданы в карточке каждой машины; здесь — тексты и проверка клиента по ним.
export type DriverRules = { minAge: number; minExperience: number };
/** Для новой машины, пока в карточке не указано другое (как в schema.prisma). */
export const DEFAULT_RULES: DriverRules = { minAge: 20, minExperience: 2 };

/** Родительный падеж: «от 1 года», «от 19 лет», «от 21 года». */
export const yearsFrom = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'года' : 'лет'}`;
export const rulesText = (r: DriverRules) => `Возраст от ${yearsFrom(r.minAge)}, стаж от ${yearsFrom(r.minExperience)}.`;
/** Самые мягкие требования среди машин — для общих страниц сайта и карточки клиента. */
export const lowestRules = (cars: DriverRules[]): DriverRules => (cars.length ? { minAge: Math.min(...cars.map((c) => c.minAge)), minExperience: Math.min(...cars.map((c) => c.minExperience)) } : DEFAULT_RULES);

function yearsBetween(from: Date, to: Date) {
  return (to.getTime() - from.getTime()) / (365.2425 * 86400000);
}

export function eligibility(c: { birthDate: Date | null; drivingSince: Date | null; isForeign: boolean }, r: DriverRules, at = new Date()) {
  const age = c.birthDate ? Math.floor(yearsBetween(c.birthDate, at)) : null;
  const exp = c.drivingSince ? yearsBetween(c.drivingSince, at) : null;
  const issues: string[] = [];
  if (age != null && age < r.minAge) issues.push(`возраст ${age} — меньше ${yearsFrom(r.minAge)}`);
  if (exp != null && exp < r.minExperience) issues.push(`стаж ${(Math.floor(exp * 10) / 10).toFixed(1).replace('.', ',')} — меньше ${yearsFrom(r.minExperience)}`);
  const unknown: string[] = [];
  if (age == null) unknown.push('дата рождения');
  if (exp == null) unknown.push('начало стажа');
  return { age, exp, issues, unknown, foreign: c.isForeign };
}

export function experienceText(exp: number | null) {
  if (exp == null) return '—';
  const y = Math.floor(exp);
  const m = Math.floor((exp - y) * 12);
  return `${y} г.${m ? ` ${m} мес.` : ''}`;
}

/** Виды документов клиента (фото в закрытом хранилище). */
export const DOC_KIND: Record<string, string> = { passport: 'Паспорт', license: 'Водительское удостоверение', other: 'Другое' };

/** Поиск в списке клиентов: часть имени или от трёх цифр телефона. */
export function customerSearch(q: string) {
  const digits = q.replace(/\D/g, '');
  return q ? { OR: [{ fullName: { contains: q } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] } : {};
}
