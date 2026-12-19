import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { derivedSecret, env } from '../../config/env';
import { prisma } from '../../lib/prisma';

export const INTEGRITY_KEY_VERSION = 1;
// Chỉ dùng khi chạy dev/test; production thiếu INVOICE_INTEGRITY_SECRET thì dẫn xuất từ JWT_SECRET (config/env.ts).
const DEV_SECRET = 'dev-only-invoice-integrity-secret-not-for-production';

function secret(version: number) {
  // shortcut: mới có khóa phiên bản 1; khi xoay khóa thì thêm biến *_V2 và chọn theo version tại đây.
  if (version !== INTEGRITY_KEY_VERSION) throw new Error(`Không có khóa toàn vẹn phiên bản ${version}`);
  return env.INVOICE_INTEGRITY_SECRET
    ?? (env.NODE_ENV === 'production' ? derivedSecret('invoice-integrity').toString('hex') : DEV_SECRET);
}

/** JSON có thứ tự khóa cố định, để cùng một dữ liệu luôn cho cùng một chuỗi băm dù Postgres jsonb đảo khóa. */
export function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function integrityHmac(value: unknown, version = INTEGRITY_KEY_VERSION) {
  return createHmac('sha256', secret(version)).update(canonicalJson(value)).digest('hex');
}

export function sameHash(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const sealedItemFields = { type: true, description: true, quantity: true, unitPrice: true, amount: true } satisfies Prisma.InvoiceItemSelect;

/** Các trường tài chính đọc lại được từ DB để đối chiếu với bản niêm phong. */
const financialFields = {
  id: true, contractId: true, period: true, revision: true, paymentCode: true, totalAmount: true, dueDate: true, issuedAt: true,
  items: { select: sealedItemFields, orderBy: { id: 'asc' } },
} satisfies Prisma.InvoiceSelect;

type FinancialRow = Prisma.InvoiceGetPayload<{ select: typeof financialFields }>;

function financialPart({ id, contractId, period, revision, paymentCode, totalAmount, dueDate, issuedAt, items }: FinancialRow) {
  return {
    invoiceId: id, contractId, period, revision, paymentCode, totalAmount,
    dueDate: dueDate.toISOString(), issuedAt: issuedAt?.toISOString() ?? null, items,
  };
}

export type SealedBankAccount = {
  bankBin: string;
  bankAccountNo: string;
  bankAccountName: string;
};

type SealedInvoice = ReturnType<typeof financialPart> & {
  buildingName: string;
  buildingAddress: string;
  roomName: string;
  bankAccount?: SealedBankAccount | null;
};

/** sealed được băm; party (tên khách) tách riêng, không băm, để ẩn danh hóa được mà không phá niêm phong. */
export type IssuedSnapshot = {
  sealed: SealedInvoice;
  party: { primaryTenantId?: number | null; primaryTenantName: string | null };
};

function normalizeSealedBankAccount(raw: {
  bankBin?: unknown;
  bankAccountNo?: unknown;
  bankAccountName?: unknown;
} | null | undefined): SealedBankAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const { bankBin, bankAccountNo, bankAccountName } = raw;
  if (typeof bankBin !== 'string' || typeof bankAccountNo !== 'string' || typeof bankAccountName !== 'string') {
    return null;
  }
  const bin = bankBin.trim();
  const accountNo = bankAccountNo.trim();
  const accountName = bankAccountName.trim();
  if (!bin || !accountNo || !accountName) return null;
  return { bankBin: bin, bankAccountNo: accountNo, bankAccountName: accountName };
}

/** Đọc tài khoản nhận tiền đã được niêm phong cùng hóa đơn; trả null nếu thiếu hoặc cũ chưa niêm phong. */
export function extractSealedBankAccount(snapshot: Prisma.JsonValue | null): SealedBankAccount | null {
  const sealed = (snapshot ?? {}) as Partial<IssuedSnapshot>;
  return normalizeSealedBankAccount(sealed.sealed?.bankAccount);
}

const sealSource = {
  ...financialFields,
  contract: {
    select: {
      room: {
        select: {
          name: true,
          building: {
            select: { name: true, address: true, bankBin: true, bankAccountNo: true, bankAccountName: true },
          },
        },
      },
      tenants: { where: { isPrimary: true }, select: { tenantId: true, tenant: { select: { fullName: true } } }, orderBy: { tenantId: 'asc' }, take: 1 },
    },
  },
} satisfies Prisma.InvoiceSelect;

/**
 * Niêm phong hóa đơn ngay trong transaction phát hành: chụp tên tòa/phòng/khách, tài khoản nhận tiền và mọi con số,
 * tính HMAC rồi ghi cùng issuedAt. Trả về integrityHash theo id để ghi vào nhật ký kiểm toán.
 */
export async function sealInvoices(tx: Prisma.TransactionClient, ids: number[], issuedAt: Date) {
  const rows = ids.length ? await tx.invoice.findMany({ where: { id: { in: ids } }, select: sealSource }) : [];
  const hashes = new Map<number, string>();
  for (const { contract, ...row } of rows) {
    const sealed: SealedInvoice = {
      ...financialPart({ ...row, issuedAt }),
      buildingName: contract.room.building.name,
      buildingAddress: contract.room.building.address,
      roomName: contract.room.name,
      bankAccount: normalizeSealedBankAccount(contract.room.building),
    };
    const integrityHash = integrityHmac(sealed);
    const primaryTenant = contract.tenants[0];
    const snapshot: IssuedSnapshot = {
      sealed,
      party: { primaryTenantId: primaryTenant?.tenantId ?? null, primaryTenantName: primaryTenant?.tenant.fullName ?? null },
    };
    await tx.invoice.update({
      where: { id: row.id },
      data: {
        issuedAt, issuedSnapshot: snapshot as unknown as Prisma.InputJsonObject, integrityHash,
        integrityKeyVersion: INTEGRITY_KEY_VERSION, integrityAlgorithm: 'HMAC_SHA256',
      },
    });
    hashes.set(row.id, integrityHash);
  }
  return hashes;
}

export type IntegrityStatus = 'VALID' | 'TAMPERED' | 'NOT_SEALED';
export type IntegrityReport = { status: IntegrityStatus; mismatches: string[] };

const FIELD_LABELS: Record<string, string> = {
  invoiceId: 'mã hóa đơn', contractId: 'hợp đồng', period: 'kỳ', revision: 'phiên bản', paymentCode: 'mã thanh toán',
  totalAmount: 'tổng tiền', dueDate: 'hạn đóng', issuedAt: 'ngày phát hành', items: 'các khoản tiền',
};

/** Một dòng nhật ký bị xóa, sửa hoặc chèn: trả về seq đầu tiên lệch chuỗi, hoặc null nếu chuỗi liền mạch. */
export async function findBrokenAuditLink(invoiceId: number, db: Pick<Prisma.TransactionClient, 'invoiceAuditLog'> = prisma) {
  const logs = await db.invoiceAuditLog.findMany({ where: { invoiceId }, orderBy: { seq: 'asc' } });
  let prevLogHash: string | null = null;
  for (const [index, { logHash, id: _id, ...log }] of logs.entries()) {
    if (log.seq !== index + 1 || log.prevLogHash !== prevLogHash || !sameHash(integrityHmac(log), logHash)) return index + 1;
    prevLogHash = logHash;
  }
  return null;
}

/**
 * Kiểm chứng toàn vẹn: (1) HMAC của bản niêm phong còn khớp, (2) số liệu đang lưu trong DB khớp bản niêm phong,
 * (3) chuỗi nhật ký kiểm toán không đứt. Hóa đơn nháp hoặc phát hành trước khi có tính năng này là NOT_SEALED.
 */
export async function verifyInvoiceIntegrity(invoiceId: number, db: Pick<Prisma.TransactionClient, 'invoice' | 'invoiceAuditLog'> = prisma): Promise<IntegrityReport> {
  const invoice = await db.invoice.findUnique({
    where: { id: invoiceId },
    select: { ...financialFields, issuedSnapshot: true, integrityHash: true, integrityKeyVersion: true },
  });
  if (!invoice) return { status: 'NOT_SEALED', mismatches: [] };
  const mismatches: string[] = [];
  const brokenAt = await findBrokenAuditLink(invoiceId, db);
  if (brokenAt !== null) mismatches.push(`nhật ký kiểm toán (từ dòng ${brokenAt})`);

  const { issuedSnapshot, integrityHash, integrityKeyVersion, ...row } = invoice;
  if (integrityHash) {
    const sealed = (issuedSnapshot as Partial<IssuedSnapshot> | null)?.sealed;
    if (!sealed || typeof sealed !== 'object' || !sameHash(integrityHmac(sealed, integrityKeyVersion ?? INTEGRITY_KEY_VERSION), integrityHash)) {
      mismatches.push('bản niêm phong');
    }
    const live = financialPart(row);
    for (const key of Object.keys(live) as (keyof typeof live)[]) {
      if (canonicalJson(live[key]) !== canonicalJson(sealed?.[key])) mismatches.push(FIELD_LABELS[key]);
    }
  }
  if (mismatches.length) {
    console.warn(`[an ninh] Hóa đơn #${invoiceId} lệch dữ liệu đã niêm phong: ${mismatches.join(', ')}`);
    return { status: 'TAMPERED', mismatches };
  }
  return { status: integrityHash ? 'VALID' : 'NOT_SEALED', mismatches };
}

type Named = { building: { name: string; address: string }; room: { name: string }; primaryTenant: { fullName: string } | null };

/** Chứng từ đã phát hành hiển thị tên lúc phát hành, không theo tên tòa/phòng/khách đổi về sau. */
export function withSnapshotNames<T extends Named>(view: T, snapshot: Prisma.JsonValue | null): T {
  const { sealed, party } = (snapshot ?? {}) as Partial<IssuedSnapshot>;
  if (!sealed) return view;
  return {
    ...view,
    building: { ...view.building, name: sealed.buildingName, address: sealed.buildingAddress },
    room: { ...view.room, name: sealed.roomName },
    primaryTenant: party?.primaryTenantName ? { ...view.primaryTenant, fullName: party.primaryTenantName } : view.primaryTenant,
  };
}
