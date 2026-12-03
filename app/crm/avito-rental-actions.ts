'use server';

// Настройки выгрузки проката на Авито (раздел «Площадки → Авито»).
import { revalidatePath } from 'next/cache';
import { currentUser } from '@/lib/auth';
import { avitoPay, CAR_CLASS, carKey, DEPOSIT_PAY, EXTRA, HALF_HOURS, INSURANCE, rentModification, TERMS_KEY, type RentCar, type RentTerms } from '@/lib/avito-rental';
import { db } from '@/lib/db';
import { audit, normalizePhone } from '@/lib/orders';
import { can, Forbidden } from '@/lib/permissions';

type ActionState = { error?: string; ok?: string } | undefined;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const picked = (fd: FormData, k: string, all: string[]) => all.filter((x) => fd.getAll(k).includes(x));

async function guard() {
  const user = await currentUser();
  if (!user) throw new Forbidden('Сессия истекла — войдите снова');
  if (!can(user, 'fleet.write')) throw new Forbidden();
  return user;
}

async function save(userId: string, key: string, value: object, entity: string, entityId: string): Promise<ActionState> {
  const v = JSON.stringify(value);
  await db.siteSetting.upsert({ where: { key }, update: { value: v }, create: { key, value: v } });
  await audit(db, userId, 'avito.rental', entity, entityId, value);
  revalidatePath('/crm/avito');
  return { ok: 'Сохранено' };
}

export async function rentTermsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const user = await guard();
    const int = (k: string, label: string, min: number, max: number) => {
      const n = Number(str(fd, k));
      if (!str(fd, k) || !Number.isInteger(n) || n < min || n > max) throw new Error(`«${label}» — целое число от ${min} до ${max}`);
      return n;
    };
    const t: RentTerms = {
      insurance: INSURANCE.includes(str(fd, 'insurance')) ? str(fd, 'insurance') : '',
      depositPay: picked(fd, 'depositPay', DEPOSIT_PAY),
      depositDays: int('depositDays', 'Залог возвращается через, дней', 0, 60),
      experience: int('experience', 'Минимальный стаж, лет', 0, 30),
      minDays: int('minDays', 'Минимум суток', 1, 31),
      from: HALF_HOURS.includes(str(fd, 'from')) ? str(fd, 'from') : '00:00',
      to: HALF_HOURS.slice(1).includes(str(fd, 'to')) ? str(fd, 'to') : '23:59',
      address: str(fd, 'address').slice(0, 256),
      phone: '',
    };
    if (!t.insurance) throw new Error('Выберите страховку');
    if (!avitoPay(t.depositPay).length) throw new Error('Отметьте, как вносится залог: Авито требует «Наличные» или «Банковская карта»');
    if (!t.address) throw new Error('Укажите адрес');
    if (str(fd, 'phone')) {
      const p = normalizePhone(str(fd, 'phone'));
      if (!p) throw new Error('Проверьте телефон');
      t.phone = `+${p}`;
    }
    return await save(user.id, TERMS_KEY, t, 'setting', TERMS_KEY);
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Не удалось сохранить' };
  }
}

export async function rentCarAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const user = await guard();
    const id = str(fd, 'vehicleId');
    if (!(await db.vehicle.findUnique({ where: { id }, select: { id: true } }))) throw new Error('Автомобиль не найден');
    const [modification = '', body = ''] = str(fd, 'modification').split('||');
    const c: RentCar = {
      on: fd.get('on') === 'on', make: str(fd, 'make'), model: str(fd, 'model'), generation: str(fd, 'generation'), modification, body,
      cls: CAR_CLASS.includes(str(fd, 'cls')) ? str(fd, 'cls') : 'Премиум', extra: picked(fd, 'extra', EXTRA), avitoId: str(fd, 'avitoId').replace(/\D/g, ''),
    };
    if (!(await rentModification(c))) throw new Error('Выберите марку, модель, поколение и модификацию из списков');
    return await save(user.id, carKey(id), c, 'vehicle', id);
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Не удалось сохранить' };
  }
}
