import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: ['/', '/api/yandex/', '/api/avito/photo/'], disallow: ['/crm', '/api', '/zayavka-poluchena'] }], sitemap: '/sitemap.xml' };
}
