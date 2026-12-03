// Машины для Яндекс Бизнеса: общий источник для YML-фида и ручной выгрузки в Excel.
import ExcelJS from 'exceljs';
import { allVehicles } from './catalog';
import { yandexSaleCars } from './sales';
import { DIRECTION_URLS } from './site';
import { CATEGORIES, rentalOffer, rentPrice, saleOffer, type YandexOffer } from './yandex';

/** Почему машина проката не попадёт в прайс-лист. */
export async function rentalYandexProblem(id: string) {
  const v = (await allVehicles()).find((x) => x.id === id);
  return !v ? 'нет тарифа' : !rentPrice(v) ? 'нет цены' : null;
}

/** Все, кого можно отдать Яндексу: машины с сайта и отправленные в Яндекс. `on` — отправлена кнопкой, такие идут в фид. */
export async function yandexOffers(origin: string, only: string | null) {
  const abs = (u: string) => (u.startsWith('http') ? u : origin + u).replace(/\/$/, '');
  const rental = abs(DIRECTION_URLS.rental), sales = abs(DIRECTION_URLS.sales);
  // Фото на сайте в WebP — Яндексу отдаём JPEG тем же адресом, что и Авито.
  const photo = (p: string) => `${rental}/api/avito/photo${p.replace(/\.[a-z]+$/i, '')}.jpg`;
  const [vehicles, cars] = await Promise.all([only === 'sale' ? [] : allVehicles(), only === 'rental' ? [] : yandexSaleCars()]);
  return [
    ...vehicles.filter((v) => v.published || v.yandex).map((v) => ({ on: v.yandex, offer: rentalOffer(v, rental, photo) })),
    ...cars.map((c) => ({ on: c.on, offer: saleOffer(c.car, sales, photo, c.site) })),
  ].flatMap((x) => (x.offer ? [{ ...x.offer, on: x.on }] : []));
}

/** Прайс-лист по шаблону Яндекс Бизнеса (price-list-template.xls): названия и порядок столбцов менять нельзя. */
export async function yandexXlsx(offers: YandexOffer[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.columns = [
    { header: 'Категория', width: 22 }, { header: 'Название', width: 46 }, { header: 'Идентификатор', width: 32 }, { header: 'Описание', width: 60 },
    { header: 'Короткое описание', width: 46 }, { header: 'Цена', width: 12 }, { header: 'Фото', width: 40 }, { header: 'Популярный товар', width: 12 },
    { header: 'В наличии', width: 11 }, { header: 'Количество', width: 12 }, { header: 'Единицы измерения', width: 14 }, { header: 'Ссылка', width: 40 },
  ];
  for (const o of offers) ws.addRow([CATEGORIES[o.category], o.name, o.id, o.description, o.short, o.price, o.picture, 'Нет', o.available ? 'Да' : 'Нет', o.unit ? 1 : null, o.unit, o.url]);
  return wb.xlsx.writeBuffer();
}
