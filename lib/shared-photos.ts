// Одни и те же файлы фото могут стоять и в прокате, и в продаже, и в копии объявления.
// Файл стираем с диска, только когда его не использует ни одна другая карточка.
import type { PrismaClient } from '@prisma/client';
import { removePublicFolder, removePublicPhoto } from './public-media';

type Owner = { vehicleId?: string; saleCarId?: string };

/** Есть ли фото (или папка с фото) в других карточках — проката или продажи. */
export async function photoUsedElsewhere(db: PrismaClient, urlPart: string, except: Owner) {
  const [vehicles, sales] = await Promise.all([
    db.vehicle.count({ where: { photos: { contains: urlPart }, ...(except.vehicleId ? { id: { not: except.vehicleId } } : {}) } }),
    db.saleCar.count({ where: { photos: { contains: urlPart }, ...(except.saleCarId ? { id: { not: except.saleCarId } } : {}) } }),
  ]);
  return vehicles + sales > 0;
}

export async function dropPhotoIfUnused(db: PrismaClient, url: string, except: Owner) {
  if (!(await photoUsedElsewhere(db, url, except))) await removePublicPhoto(url);
}

/** Папка удалённого объявления: остаётся, если её фото стоят в другой карточке. */
export async function dropSaleFolderIfUnused(db: PrismaClient, saleCarId: string) {
  if (!(await photoUsedElsewhere(db, `/media/sales/${saleCarId}/`, { saleCarId }))) await removePublicFolder(`sales/${saleCarId}`);
}
