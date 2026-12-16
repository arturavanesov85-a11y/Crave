// Смена ответственного по заявке: список — сотрудники с доступом к заявкам этого направления.
import { toSessionUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { can, type Perm, type SessionUser } from '@/lib/permissions';
import { leadAssignAction } from '@/app/crm/workspace-actions';
import { ActionForm } from './ActionForm';

export async function LeadAssign({ lead, user, staff }: { lead: { id: string; direction: string; assigneeId: string | null }; user: SessionUser; staff?: { id: string; fullName: string }[] }) {
  const perm = `leads.${lead.direction}` as Perm;
  const list = staff ?? (await assignableStaff(lead.direction));
  if (!can(user, perm)) return null;
  return (
    <ActionForm action={leadAssignAction} hidden={{ id: lead.id }} submit="Назначить" variant="ghost" keepValues className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <select className="input" name="assigneeId" defaultValue={lead.assigneeId ?? ''} aria-label="Ответственный" style={{ minWidth: 180, flex: '1 1 180px' }}>
        <option value="">не назначен</option>
        {list.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
      </select>
    </ActionForm>
  );
}

/** Активные сотрудники, которым доступны заявки направления. */
export async function assignableStaff(direction: string) {
  const perm = `leads.${direction}` as Perm;
  const users = await db.user.findMany({ where: { isActive: true, deletedAt: null }, orderBy: { fullName: 'asc' } });
  return users.filter((u) => can(toSessionUser(u), perm)).map((u) => ({ id: u.id, fullName: u.fullName }));
}
