import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';

export default async function robots(): Promise<MetadataRoute.Robots> {
  // Карта сайта — полным адресом того сайта, с которого запросили robots.txt.
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return { rules: [{ userAgent: '*', allow: ['/', '/api/yandex/', '/api/avito/photo/', '/api/thumb/'], disallow: ['/crm', '/api', '/zayavka-poluchena'] }], sitemap: `${proto}://${host}/sitemap.xml` };
}
