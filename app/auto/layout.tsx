import { SiteFooter, SiteHeader } from '@/components/site/SiteHeader';
import { YandexMetrika } from '@/components/site/YandexMetrika';
import { METRIKA } from '@/lib/metrika';

export const metadata = { title: { absolute: 'CRAVE Auto — покупка автомобиля', template: '%s — CRAVE Auto' }, description: 'CRAVE Auto: автомобили в наличии и поставка под заказ.' };

const NAV = [
  { href: '/auto#stock', label: 'В наличии' },
  { href: '/auto?tab=transit#stock', label: 'В пути' },
  { href: '/auto?tab=order#stock', label: 'Под заказ' },
  { href: '/auto#contact', label: 'Контакты' },
];

export default function AutoLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader active="sales" home="/auto" nav={NAV} />
      <main>{children}</main>
      <SiteFooter active="sales" name="Продажа автомобилей" links={[{ href: '/politika-konfidencialnosti', label: 'Политика конфиденциальности' }]} />
      <YandexMetrika id={METRIKA.auto} />
    </>
  );
}
