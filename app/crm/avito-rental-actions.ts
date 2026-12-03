'use server';

// Настройки выгрузки проката на Авито (раздел «Площадки → Авито»).
import { revalidatePath } from 'next/cache';
import { currentUser } from '@/lib/auth';
import { avitoPay, CAR_CLASS, carKey, DEPOSIT_PAY, EXTRA, HALF_HOURS, INSURANCE, rentalAvito, rentModification, TERMS_KEY, type RentCar, type RentTerms } from '@/lib/avito-rental';
import { db, json } from '@/lib/db';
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
  revalidatePath('/crm', 'layout');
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
      minDays: int('minDays', 'Минимум суток', 1, 31),
      from: HALF_HOURS.includes(str(fd, 'from')) ? str(fd, 'from') : '00:00',
      to: HALF_HOURS.slice(1).includes(str(fd, 'to')) ? str(fd, 'to') : '23:59',
      address: str(fd, 'address').slice(0, 256),
      phone: '',
      sign: str(fd, 'sign').replace(/\r/g, '').slice(0, 500),
      tags: str(fd, 'tags').replace(/\r/g, ''),
    };
    if (t.tags.length > 2500) throw new Error(`Ключевые фразы длиннее 2500 знаков: ${t.tags.length}`);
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
    const old = json<Partial<RentCar>>((await db.siteSetting.findUnique({ where: { key: carKey(id) } }))?.value ?? null, {});
    const c: RentCar = {
      on: !!old.on, since: old.since, avitoId: old.avitoId ?? '', make: str(fd, 'make'), model: str(fd, 'model'), generation: str(fd, 'generation'), modification, body,
      cls: CAR_CLASS.includes(str(fd, 'cls')) ? str(fd, 'cls') : 'Премиум', extra: picked(fd, 'extra', EXTRA), text: str(fd, 'text').replace(/\r/g, ''),
    };
    // Лимит Авито — 7500 знаков на всё объявление, вместе с условиями и подписью.
    if (c.text.length > 3000) throw new Error(`Описание для Авито длиннее 3000 знаков: ${c.text.length}`);
    if (!(await rentModification(c))) throw new Error('Выберите марку, модель, поколение и модификацию из списков');
    return await save(user.id, carKey(id), c, 'vehicle', id);
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Не удалось сохранить' };
  }
}

/** «Отправить на Авито», «Снять с Авито» и номер уже размещённого объявления — как у машин салона. */
export async function rentAvitoAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const user = await guard();
    const id = str(fd, 'id'), intent = str(fd, 'intent');
    const car = (await rentalAvito()).cars.find((c) => c.v.id === id);
    if (!car) throw new Error('Сначала задайте тариф');
    const put = async (set: RentCar, ok: string) => { await save(user.id, carKey(id), set, 'vehicle', id); return { ok }; };
    if (intent === 'link') {
      const avitoId = str(fd, 'avitoId').replace(/\D/g, '');
      if (avitoId && avitoId.length < 6) throw new Error('Номер объявления — цифры из ссылки на Авито, например 8546030713');
      return await put({ ...car.set, avitoId }, avitoId ? `Связано с объявлением №${avitoId}` : 'Связь с объявлением убрана');
    }
    if (intent === 'unpublish') return await put({ ...car.set, on: false, since: undefined }, 'Убрано из файла для Авито — объявление снимется при следующей загрузке');
    if (intent !== 'publish') throw new Error('Неизвестное действие');
    if (car.problems.length) throw new Error(`На Авито пока нельзя: ${car.problems.join('; ')}`);
    return await put({ ...car.set, on: true, since: new Date().toISOString() }, 'Отправлено: объявление появится на Авито при ближайшей автозагрузке');
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Не удалось сохранить' };
  }
}
