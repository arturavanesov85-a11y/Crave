// Уменьшенные копии фото для списков машин: /api/thumb/800/media/sales/x/a.webp → фото шириной 800 px.
// Оригиналы (1400–1600 px) нужны только на странице машины; в карточке каталога хватает уменьшенной копии.
// Копия делается один раз и хранится в storage/thumbs.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import sharp from 'sharp';
import { PUBLIC_MEDIA_DIR } from '@/lib/public-media';

const WIDTHS = [800, 1200];
const IMAGE = /\.(webp|jpe?g|png)$/i;
const THUMBS = join(process.cwd(), 'storage', 'thumbs');
const headers = { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' };

export async function GET(_: Request, { params }: { params: Promise<{ w: string; path: string[] }> }) {
  const { w, path: parts } = await params;
  const width = Number(w);
  const name = parts.at(-1) ?? '';
  const bad = !WIDTHS.includes(width) || !['cars', 'media'].includes(parts[0]) || parts.some((p) => p === '..' || p.includes('\\')) || !IMAGE.test(name);
  if (bad) return new Response('Не найдено', { status: 404 });
  const root = parts[0] === 'media' ? PUBLIC_MEDIA_DIR : join(process.cwd(), 'public', 'cars');
  const src = normalize(join(root, ...parts.slice(1)));
  const out = normalize(join(THUMBS, String(width), ...parts).replace(/\.[a-z]+$/i, '.webp'));
  if (!src.startsWith(root) || !out.startsWith(THUMBS)) return new Response('Не найдено', { status: 404 });
  const cached = await readFile(out).catch(() => null);
  if (cached) return new Response(new Uint8Array(cached), { headers });
  const buf = await readFile(src).catch(() => null);
  if (!buf) return new Response('Не найдено', { status: 404 });
  const img = await sharp(buf).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, img).catch(() => {});
  return new Response(new Uint8Array(img), { headers });
}
