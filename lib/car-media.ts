// Фото и документы автомобиля для отправки в Telegram (бот сотрудников).
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import type { CarFile } from '@prisma/client';
import { STORAGE_DIR } from './files';
import { toJpeg, PUBLIC_MEDIA_DIR } from './public-media';

export const CAR_FILE_KIND: Record<string, string> = { pts: 'ПТС', sts: 'СТС', osago: 'ОСАГО', kasko: 'КАСКО', contract: 'Договор', autoteka: 'Автотека', report: 'Отчёт диагностики', diagnostic: 'Диагностическая карта', other: 'Другое' };

/** Вид документа словами. Автотеку узнаём и по подписи: её могли загрузить как отчёт диагностики. */
export const carFileLabel = (f: Pick<CarFile, 'kind' | 'title'>) => (/автотек|avtotek|autotek/i.test(f.title) ? CAR_FILE_KIND.autoteka : CAR_FILE_KIND[f.kind] ?? CAR_FILE_KIND.other);

/** Имя файла с расширением: подпись из CRM или исходное имя. */
export const carFileName = (f: Pick<CarFile, 'title' | 'path'>) => (/\.(pdf|docx?|xlsx?|jpe?g|png|webp|heic|heif)$/i.test(f.title) ? f.title : `${f.title}.${f.path.split('.').pop()}`);

export async function readCarFile(f: Pick<CarFile, 'path'>): Promise<Buffer | null> {
  const file = normalize(join(STORAGE_DIR, f.path));
  return file.startsWith(STORAGE_DIR) ? readFile(file).catch(() => null) : null;
}

/** Фото с сайта (/media/… или /cars/…) в JPEG. */
export async function readCarPhoto(url: string): Promise<Buffer | null> {
  const [root, inner] = url.startsWith('/media/') ? [PUBLIC_MEDIA_DIR, url.slice(7)] : url.startsWith('/cars/') ? [join(process.cwd(), 'public', 'cars'), url.slice(6)] : ['', ''];
  const file = root && normalize(join(root, inner));
  if (!file || !file.startsWith(root)) return null;
  try { return (await toJpeg(await readFile(file), url, 1920, 85)).data; } catch { return null; }
}
