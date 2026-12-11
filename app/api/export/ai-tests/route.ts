// Тесты песочницы AI — в Excel: каждое сообщение клиента и ответ AI с оценкой сотрудника и разбором. Для разбора и доработки инструкций.
import ExcelJS from 'exceljs';
import { currentUser } from '@/lib/auth';
import { db, json } from '@/lib/db';
import { can } from '@/lib/permissions';
import { audit } from '@/lib/orders';
import { usersById } from '@/lib/crm-data';
import { INTENTS, PRIORITIES, DEPARTMENTS, ALERT_LEVELS } from '@/lib/ai/intents';
import type { TestMeta } from '@/components/crm/AiTestChat';

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || !can(user, 'ai.manage')) return new Response('Нет доступа', { status: 403 });
  const sp = new URL(req.url).searchParams;
  const f = sp.get('f') ?? '';
  const u = sp.get('u') ?? '';
  const [convs, users] = await Promise.all([
    db.aiConversation.findMany({ where: { channel: 'test', ...(u ? { threadKey: { startsWith: `test:${u}:` } } : {}) }, orderBy: { createdAt: 'asc' }, include: { messages: { where: { role: { in: ['client', 'ai'] } }, orderBy: { createdAt: 'asc' } } } }),
    usersById(),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'CRAVE CRM';
  const ws = wb.addWorksheet('Тесты AI', { views: [{ state: 'frozen', ySplit: 1 }] });
  const wrap = { alignment: { wrapText: true, vertical: 'top' as const } };
  ws.columns = [
    { header: 'Тест №', key: 'test', width: 8 },
    { header: 'Дата', key: 'at', width: 17, style: { numFmt: 'dd.mm.yyyy hh:mm' } },
    { header: 'Сотрудник', key: 'author', width: 22 },
    { header: 'Канал', key: 'channel', width: 16 },
    { header: 'Сообщение клиента', key: 'client', width: 45, style: wrap },
    { header: 'Ответ AI', key: 'ai', width: 60, style: wrap },
    { header: 'Оценка', key: 'rating', width: 11 },
    { header: 'Как надо было ответить', key: 'note', width: 50, style: wrap },
    { header: 'Оценил', key: 'rater', width: 20 },
    { header: 'Намерение', key: 'intent', width: 20 },
    { header: 'Отдел', key: 'dep', width: 16 },
    { header: 'Приоритет', key: 'prio', width: 11 },
    { header: 'Негатив', key: 'neg', width: 12 },
    { header: 'Данные из CRM', key: 'tools', width: 28, style: wrap },
    { header: 'Было бы в CRM', key: 'actions', width: 40, style: wrap },
    { header: 'Проверка ответа', key: 'review', width: 30, style: wrap },
    { header: 'Стоимость, ₽', key: 'cost', width: 11 },
  ];
  const msk = (d: Date) => new Date(d.getTime() + 3 * 3600000);
  let n = 0, rowsOut = 0;
  for (const c of convs) {
    const ai = c.messages.filter((m) => m.role === 'ai');
    if (!ai.length) continue;
    if (f === 'bad' && !ai.some((m) => m.rating === 'bad')) continue;
    if (f === 'unrated' && !ai.some((m) => !m.rating)) continue;
    n++;
    const src = json<{ emulate?: string }>(c.source, {});
    const author = users.get(c.threadKey.split(':')[1] ?? '')?.fullName ?? '';
    let client: string[] = [];
    for (const m of c.messages) {
      if (m.role === 'client') { client.push(m.text ?? ''); continue; }
      const meta = json<TestMeta>(m.meta, {});
      const a = meta.trace?.analysis;
      ws.addRow({
        test: n, at: msk(m.createdAt), author, channel: `${src.emulate === 'ig' ? 'Instagram' : 'Telegram'}${c.subtype === 'comment' ? ', комментарий' : ''}`,
        client: client.join('\n'), ai: m.text, rating: m.rating === 'good' ? '👍 хорошо' : m.rating === 'bad' ? '👎 плохо' : '', note: m.ratingNote ?? '', rater: m.ratedById ? users.get(m.ratedById)?.fullName ?? '' : '',
        intent: a ? INTENTS[a.primary_intent]?.label ?? a.primary_intent : '', dep: a?.department ? DEPARTMENTS[a.department] : '', prio: a && a.priority !== 'none' ? PRIORITIES[a.priority] : '', neg: a && a.negative_level !== 'none' ? ALERT_LEVELS[a.negative_level] : '',
        tools: (meta.trace?.steps ?? []).map((s) => s.tool).join(', '), actions: (meta.trace?.actions ?? []).join('; '), review: meta.review ?? '', cost: meta.cost != null ? Math.round(meta.cost) / 100 : null,
      });
      rowsOut++;
      client = [];
    }
  }
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF141414' } };
  head.alignment = { vertical: 'middle', wrapText: true };
  head.height = 30;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
  ws.eachRow((r, i) => { if (i > 1 && String(r.getCell('rating').value ?? '').includes('плохо')) r.getCell('rating').font = { color: { argb: 'FFC0392B' }, bold: true }; });

  const buf = await wb.xlsx.writeBuffer();
  await audit(db, user.id, 'export.ai_tests', 'ai_conversation', 'test', { tests: n, rows: rowsOut, f, u });
  return new Response(new Uint8Array(buf as ArrayBuffer), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="crave-ai-tests-${new Date().toISOString().slice(0, 10)}.xlsx"`, 'Cache-Control': 'no-store' } });
}
