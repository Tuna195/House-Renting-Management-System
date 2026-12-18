import type { AuditActorType, InvoiceAuditAction, Prisma } from '@prisma/client';
import { integrityHmac } from './invoice-integrity';

export type AuditActor = { type: AuditActorType; id: number | null };
export type AuditEntry = { invoiceId: number; action: InvoiceAuditAction; payload: Prisma.InputJsonObject };

export const CRON_ACTOR: AuditActor = { type: 'CRON', id: null };
export const landlordActor = (ownerId: number): AuditActor => ({ type: 'LANDLORD', id: ownerId });

/**
 * Ghi nhật ký kiểm toán trong cùng transaction với thay đổi hóa đơn. Mỗi dòng nối logHash của dòng trước cùng hóa đơn;
 * lời gọi đã khóa dòng Invoice (UPDATE trước đó) nên hai lượt ghi cùng hóa đơn không chen nhau.
 * payload chỉ chứa giá trị JSON thuần (không Date) để băm lại được sau khi đọc từ jsonb.
 */
export async function appendInvoiceAudit(
  tx: Pick<Prisma.TransactionClient, 'invoiceAuditLog'>, actor: AuditActor, entries: AuditEntry[],
) {
  if (!entries.length) return;
  const heads = await tx.invoiceAuditLog.findMany({
    where: { invoiceId: { in: [...new Set(entries.map(({ invoiceId }) => invoiceId))] } },
    distinct: ['invoiceId'],
    orderBy: [{ invoiceId: 'asc' }, { seq: 'desc' }],
    select: { invoiceId: true, seq: true, logHash: true },
  });
  const head = new Map(heads.map(({ invoiceId, seq, logHash }) => [invoiceId, { seq, logHash }]));
  const createdAt = new Date();
  const rows = entries.map(({ invoiceId, action, payload }) => {
    const previous = head.get(invoiceId);
    const row = {
      invoiceId, seq: (previous?.seq ?? 0) + 1, action, actorType: actor.type, actorId: actor.id,
      payload, prevLogHash: previous?.logHash ?? null, createdAt,
    };
    const logHash = integrityHmac(row);
    head.set(invoiceId, { seq: row.seq, logHash });
    return { ...row, logHash };
  });
  await tx.invoiceAuditLog.createMany({ data: rows });
}
