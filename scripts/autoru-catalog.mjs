// Каталог Авто.ру → компактный JSON для CRM (storage/autoru-catalog.json).
// Запуск: node scripts/autoru-catalog.mjs [путь к cars.xml]
// Без аргумента скачивает https://st.avto.ru/catalog/cars.xml (около 50 МБ).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const src = process.argv[2];
const xml = src ? await readFile(src, 'utf8') : await (await fetch('https://st.avto.ru/catalog/cars.xml')).text();
if (!xml.includes('<catalog')) throw new Error('Не похоже на каталог Авто.ру');

const un = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const val = (b, tag) => un((b.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1] ?? '').trim();
// [марка, модель (папка), модификация, tech_param_id, год с, год по (0 — по н.в.), кузов, комплектации]
const out = [];
const re = /<modification name="[^"]*" id="\d+">([\s\S]*?)<\/modification>/g;
for (let m; (m = re.exec(xml)); ) {
  const b = m[1];
  const years = val(b, 'years').match(/\d{4}/g) || [];
  const compl = [...b.matchAll(/<complectation[^>]*>([^<]*)<\/complectation>/g)].map((x) => un(x[1]).trim()).filter(Boolean);
  out.push([val(b, 'mark_id'), val(b, 'folder_id'), val(b, 'modification_id'), val(b, 'tech_param_id'), Number(years[0]) || 0, Number(years[1]) || 0, val(b, 'body_type'), compl]);
}
if (out.length < 1000) throw new Error(`Слишком мало модификаций: ${out.length}`);
const dir = join(process.cwd(), 'storage');
await mkdir(dir, { recursive: true });
await writeFile(join(dir, 'autoru-catalog.json'), JSON.stringify({ at: new Date().toISOString(), rows: out }));
console.log(`autoru-catalog: ${out.length} модификаций`);
