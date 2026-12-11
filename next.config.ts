import type { NextConfig } from 'next';

// Постоянные перенаправления со старых адресов WordPress (docs/00-audit.md).
const legacyCars = [
  ['/mercedes-amg-gt63-s', 'mercedes-amg-gt63-s'],
  ['/bmw-m5-f90-competition-stage', 'bmw-m5-f90-competition'],
  ['/porsche-cayenne-s-iii', 'porsche-cayenne-s-iii'],
  ['/mercedes-benz-g63-first-edition', 'mercedes-benz-g63-first-edition'],
  ['/bmw-m340i-xdrive-lci', 'bmw-m340i-xdrive-lci'],
  ['/bmw-540i', 'bmw-540i'],
  ['/dodge-ram-trx', 'dodge-ram-trx'],
  ['/toyota-land-cruiser-300-70th-anniversary', 'toyota-land-cruiser-300-70th-anniversary'],
];

const config: NextConfig = {
  // На сервере новая версия собирается в отдельную папку (NEXT_DIST_DIR=.next-new) и подменяет .next
  // только при перезапуске — пока идёт сборка, работающий сайт не теряет свои файлы.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Эти пакеты читают свои файлы с диска (декодер HEIC, шрифты PDF, Excel) — грузятся из node_modules как есть.
  serverExternalPackages: ['heic-decode', 'libheif-js', 'pdfkit', 'exceljs', 'unpdf'],
  // Логотип и фото с сайта лежат в public и по умолчанию не кешируются браузером (max-age=0):
  // при каждом заходе они скачивались заново. Имена этих файлов меняются редко — неделя в кеше.
  async headers() {
    return ['/brand/:path*', '/cars/:path*'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=86400' }] }));
  },
  async redirects() {
    return [
      { source: '/prajs', destination: '/ceny', permanent: true },
      { source: '/contact', destination: '/kontakty', permanent: true },
      { source: '/politika-konfidenczialnosti', destination: '/politika-konfidencialnosti', permanent: true },
      { source: '/en/:path*', destination: '/', permanent: true },
      ...legacyCars.map(([from, slug]) => ({ source: from, destination: `/avtopark/${slug}`, permanent: true })),
    ];
  },
  // Фото с телефона весят 5–10 МБ: без этих лимитов форма с несколькими фото обрезается
  // (middleware по умолчанию пропускает только 10 МБ тела запроса — ошибка «Unexpected end of form»).
  experimental: { serverActions: { bodySizeLimit: '300mb' }, middlewareClientMaxBodySize: '300mb' },
};

export default config;
