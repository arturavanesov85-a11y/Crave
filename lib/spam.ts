// Спам в заявках с сайта: номер, который сотрудник уже отметил спамом, дальше уведомлений не создаёт.
import { db } from '@/lib/db';

export const SPAM_AUTO = 'Спам: номер ранее отмечен как спам';

/** Есть ли у номера заявка, отмеченная спамом. */
export async function knownSpam(phone: string) {
  return !!(await db.lead.findFirst({ where: { phone, status: 'spam' }, select: { id: true } }));
}
