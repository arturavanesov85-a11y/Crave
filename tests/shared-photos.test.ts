import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PUBLIC_MEDIA_DIR } from '@/lib/public-media';
import { dropPhotoIfUnused, dropSaleFolderIfUnused } from '@/lib/shared-photos';

const db = new PrismaClient();
const ROOT = 'test-shared-photos';
const shared = `/media/${ROOT}/shared.webp`, own = `/media/${ROOT}/own.webp`;
const file = (u: string) => join(PUBLIC_MEDIA_DIR, u.slice('/media/'.length));
const put = async (u: string) => { await mkdir(dirname(file(u)), { recursive: true }); await writeFile(file(u), 'x'); };
const base = { make: 'BMW', model: 'M5', title: 'BMW M5 (тест фото)', year: 2020 };
let vehicleId = '', saleCarId = '', folderPhoto = '';

beforeAll(async () => {
  const sale = await db.saleCar.create({ data: { ...base, slug: 'test-shared-sale', photos: JSON.stringify([shared, own]) } });
  saleCarId = sale.id;
  folderPhoto = `/media/sales/${saleCarId}/a.webp`;
  const v = await db.vehicle.create({ data: { ...base, slug: 'test-shared-rent', bodyType: 'sedan', powerHp: 625, accel: '3,3', drive: 'полный', fuel: 'бензин', isPublished: false, photos: JSON.stringify([shared, folderPhoto]) } });
  vehicleId = v.id;
  await Promise.all([shared, own, folderPhoto].map(put));
});
afterAll(async () => {
  await db.vehicle.deleteMany({ where: { id: vehicleId } });
  await db.saleCar.deleteMany({ where: { id: saleCarId } });
  await rm(join(PUBLIC_MEDIA_DIR, ROOT), { recursive: true, force: true });
  await rm(join(PUBLIC_MEDIA_DIR, 'sales', saleCarId), { recursive: true, force: true });
  await db.$disconnect();
});

describe('Общие фото проката и продажи', () => {
  it('удаление объявления продажи не стирает фото машины проката', async () => {
    await dropPhotoIfUnused(db, shared, { saleCarId });
    await dropPhotoIfUnused(db, own, { saleCarId });
    await dropSaleFolderIfUnused(db, saleCarId);
    expect([shared, own, folderPhoto].map((u) => existsSync(file(u)))).toEqual([true, false, true]);
  });

  it('фото проката, которое стоит в продаже, тоже остаётся; ничьё — удаляется', async () => {
    await dropPhotoIfUnused(db, shared, { vehicleId });
    expect(existsSync(file(shared))).toBe(true);
    await db.saleCar.update({ where: { id: saleCarId }, data: { photos: '[]' } });
    await dropPhotoIfUnused(db, shared, { vehicleId });
    expect(existsSync(file(shared))).toBe(false);
  });
});
