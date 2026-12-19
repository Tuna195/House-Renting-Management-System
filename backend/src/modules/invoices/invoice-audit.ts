import type { AuditActorType, InvoiceAuditAction, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { integrityHmac, type SealedBankAccount } from './invoice-integrity';

export type AuditActor = { type: AuditActorType; id: number | null };
export type AuditEntry = { invoiceId: number; action: InvoiceAuditAction; payload: Prisma.InputJsonObject };

export const CRON_ACTOR: AuditActor = { type: 'CRON', id: null };
export const landlordActor = (ownerId: number): AuditActor => ({ type: 'LANDLORD', id: ownerId });
export const tenantActor = (userId: number): AuditActor => ({ type: 'TENANT', id: userId });

export interface TransferReportView {
  id: number;
  amount: number;
  transferredAt: string;
  note: string | null;
  createdAt: string;
}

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

function parsePaymentInstructionPayload(payload: Prisma.JsonValue): SealedBankAccount | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const { bankBin, bankAccountNo, bankAccountName } = payload as Record<string, unknown>;
  if (typeof bankBin !== 'string' || typeof bankAccountNo !== 'string' || typeof bankAccountName !== 'string') {
    return null;
  }
  const bin = bankBin.trim();
  const accountNo = bankAccountNo.trim();
  const accountName = bankAccountName.trim();
  if (!bin || !accountNo || !accountName) return null;
  return { bankBin: bin, bankAccountNo: accountNo, bankAccountName: accountName };
}

/** undefined: dùng bản niêm phong; null: chỉ dẫn đã bị thu hồi hoặc không còn hợp lệ. */
export async function findLatestPaymentInstruction(
  invoiceId: number,
  db: Partial<Pick<Prisma.TransactionClient, 'invoiceAuditLog'>> = prisma,
): Promise<SealedBankAccount | null | undefined> {
  const row = await db.invoiceAuditLog?.findFirst({
    where: { invoiceId, action: 'PAYMENT_INSTRUCTION_CHANGED' },
    orderBy: { seq: 'desc' },
    select: { payload: true },
  });
  return row ? parsePaymentInstructionPayload(row.payload) : undefined;
}

/** Tối đa 5 lần báo chuyển khoản gần nhất do khách gửi, mới nhất lên đầu. */
export async function listTransferReports(
  invoiceId: number,
  db: Partial<Pick<Prisma.TransactionClient, 'invoiceAuditLog'>> = prisma,
): Promise<TransferReportView[]> {
  const rows = await db.invoiceAuditLog?.findMany({
    where: { invoiceId, action: 'TENANT_TRANSFER_REPORTED' },
    orderBy: { seq: 'desc' },
    take: 5,
    select: { id: true, payload: true, createdAt: true },
  });
  if (!rows) return [];
  return rows.flatMap(({ id, payload, createdAt }) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
    const { amount, transferredAt, note } = payload as Record<string, unknown>;
    if (typeof amount !== 'number' || typeof transferredAt !== 'string') return [];
    return [{
      id,
      amount,
      transferredAt,
      note: typeof note === 'string' && note.trim() ? note : null,
      createdAt: createdAt.toISOString(),
    }];
  });
}
