'use server';

// «Отправить в Яндекс» и «Убрать из Яндекса» — для машин проката и салона.
import { revalidatePath } from 'next/cache';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { audit } from '@/lib/orders';
import { can, Forbidden } from '@/lib/permissions';
import { saleYandexProblem } from '@/lib/yandex';
import { rentalYandexProblem } from '@/lib/yandex-offers';

type ActionState = { error?: string; ok?: string } | undefined;

export async function yandexAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const user = await currentUser();
    if (!user) throw new Forbidden('Сессия истекла — войдите снова');
    const rental = fd.get('kind') === 'rental';
    if (!can(user, rental ? 'fleet.write' : 'sales.catalog')) throw new Forbidden();
    const id = String(fd.get('id') ?? ''), on = fd.get('on') === '1';
    if (rental) {
      const problem = on ? await rentalYandexProblem(id) : null;
      if (problem) throw new Error(`В Яндекс пока нельзя: ${problem}`);
      await db.vehicle.update({ where: { id }, data: { yandex: on } });
    } else {
      const car = await db.saleCar.findUniqueOrThrow({ where: { id } });
      const problem = !on ? null : !['published', 'reserved'].includes(car.status) ? 'машина не опубликована на сайте' : saleYandexProblem(car);
      if (problem) throw new Error(`В Яндекс пока нельзя: ${problem}`);
      await db.saleCar.update({ where: { id }, data: { yandex: on } });
    }
    await audit(db, user.id, rental ? 'vehicle.yandex' : 'salecar.yandex', rental ? 'vehicle' : 'salecar', id, { on });
    revalidatePath('/crm', 'layout');
    return { ok: on ? 'Добавлено в прайс-лист: Яндекс заберёт его при следующем обновлении' : 'Убрано из прайс-листа Яндекса' };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Не удалось сохранить' };
  }
}
