import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, eligibility, lowestRules, rulesText } from '@/lib/customers';

const at = new Date('2026-10-18T12:00:00Z');
const d = (s: string) => new Date(`${s}T12:00:00Z`);

describe('требования к арендатору', () => {
  it('подходит: 25 лет, стаж 3 года', () => {
    expect(eligibility({ birthDate: d('2001-05-01'), drivingSince: d('2023-09-01'), isForeign: false }, DEFAULT_RULES, at).issues).toEqual([]);
  });
  it('моложе 20 лет и стаж меньше 2 лет', () => {
    const r = eligibility({ birthDate: d('2007-01-01'), drivingSince: d('2025-10-01'), isForeign: false }, DEFAULT_RULES, at);
    expect(r.age).toBe(19);
    expect(r.issues).toHaveLength(2);
  });
  it('стаж 1,9 года уже не подходит', () => {
    expect(eligibility({ birthDate: null, drivingSince: new Date(at.getTime() - 1.96 * 365.2425 * 86400000), isForeign: false }, DEFAULT_RULES, at).issues).toEqual(['стаж 1,9 — меньше 2 лет']);
  });
  it('граница: ровно 20 лет — подходит', () => {
    expect(eligibility({ birthDate: d('2006-10-18'), drivingSince: null, isForeign: false }, DEFAULT_RULES, at).issues).toEqual([]);
  });
  it('незаполненные данные перечисляются', () => {
    expect(eligibility({ birthDate: null, drivingSince: null, isForeign: false }, DEFAULT_RULES, at).unknown).toEqual(['дата рождения', 'начало стажа']);
  });
  it('у каждой машины свои требования', () => {
    const c = { birthDate: d('2004-01-01'), drivingSince: d('2024-01-01'), isForeign: false }; // 22 года, стаж 2,8
    expect(eligibility(c, { minAge: 25, minExperience: 5 }, at).issues).toEqual(['возраст 22 — меньше 25 лет', 'стаж 2,7 — меньше 5 лет']);
    expect(eligibility(c, { minAge: 19, minExperience: 1 }, at).issues).toEqual([]);
    expect(rulesText({ minAge: 21, minExperience: 1 })).toBe('Возраст от 21 года, стаж от 1 года.');
    expect(lowestRules([{ minAge: 25, minExperience: 1 }, { minAge: 19, minExperience: 5 }])).toEqual({ minAge: 19, minExperience: 1 });
  });
});
