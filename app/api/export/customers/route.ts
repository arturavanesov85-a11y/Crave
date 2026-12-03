// База клиентов — в Excel (.xlsx). Персональные данные: только для владельца, каждая выгрузка пишется в журнал.
import ExcelJS from 'exceljs';
import { currentUser } from '@/lib/auth';
import { channelLabel } from '@/lib/channels';
import { customerSearch } from '@/lib/customers';
import { db } from '@/lib/db';
import { audit, formatPhone } from '@/lib/orders';

export async function GET(req: Request) {
  const user = await currentUser();
  if (user?.role !== 'owner') return new Response('Нет доступа', { status: 403 });
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  const rows = await db.customer.findMany({ where: customerSearch(q), include: { directions: true, _count: { select: { orders: true, leads: true } } }, orderBy: { createdAt: 'desc' } });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'CRAVE CRM';
  const ws = wb.addWorksheet('Клиенты', { views: [{ state: 'frozen', ySplit: 1 }] });
  const date = { numFmt: 'dd.mm.yyyy' };
  ws.columns = [
    { header: '№', key: 'n', width: 6 },
    { header: 'Клиент', key: 'name', width: 30 },
    { header: 'Телефон', key: 'phone', width: 20 },
    { header: 'E-mail', key: 'email', width: 26 },
    { header: 'Автосалон', key: 'sales', width: 12 },
    { header: 'Прокат', key: 'rental', width: 10 },
    { header: 'Сервис', key: 'service', width: 10 },
    { header: 'Откуда пришёл', key: 'channel', width: 18 },
    { header: 'Заказов проката', key: 'orders', width: 12 },
    { header: 'Обращений', key: 'leads', width: 12 },
    { header: 'Дата рождения', key: 'birth', width: 14, style: date },
    { header: 'Стаж с', key: 'driving', width: 12, style: date },
    { header: 'Иностранец', key: 'foreign', width: 12 },
    { header: 'Заметки', key: 'notes', width: 50 },
    { header: 'В базе с', key: 'since', width: 12, style: date },
  ];
  // Excel не знает часовых поясов: сдвигаем на московское время, чтобы дата не «съезжала» на день.
  const msk = (d: Date | null) => (d ? new Date(d.getTime() + 3 * 3600000) : null);
  rows.forEach((c, i) => {
    const has = (d: string) => (c.directions.some((x) => x.direction === d) ? 'да' : '');
    ws.addRow({
      n: i + 1, name: c.fullName, phone: c.phone ? formatPhone(c.phone) : '', email: c.email, sales: has('sales'), rental: has('rental'), service: has('service'),
      channel: channelLabel(c.channel ?? 'site'), orders: c._count.orders, leads: c._count.leads, birth: msk(c.birthDate), driving: msk(c.drivingSince), foreign: c.isForeign ? 'да' : '', notes: c.notes, since: msk(c.createdAt),
    });
  });
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF141414' } };
  head.alignment = { vertical: 'middle', wrapText: true };
  head.height = 30;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };

  const buf = await wb.xlsx.writeBuffer();
  await audit(db, user.id, 'export.customers', 'customer', 'all', { rows: rows.length });
  return new Response(new Uint8Array(buf as ArrayBuffer), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="crave-clients-${new Date().toISOString().slice(0, 10)}.xlsx"`, 'Cache-Control': 'no-store' } });
}
