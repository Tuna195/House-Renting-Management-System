import type { InvoiceStatus, Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { getBankName } from '../buildings/bank-bins';
import { findLatestPaymentInstruction } from './invoice-audit';
import { extractSealedBankAccount, type IntegrityReport } from './invoice-integrity';
import { buildVietQrPayload } from './vietqr';

export type QrUnavailableReason =
  | 'INTEGRITY_TAMPERED'
  | 'INVOICE_NOT_PAYABLE'
  | 'NO_REMAINING_AMOUNT'
  | 'NO_BANK_ACCOUNT'
  | 'DEMO_ACCOUNT_NOT_ALLOWED';

export interface InvoiceQrData {
  payload: string;
  bankBin: string;
  bankName: string;
  accountNo: string;
  accountName: string;
  amount: number;
  asOf: string;
  demo: boolean;
}

export interface InvoiceQrResult {
  qr: InvoiceQrData | null;
  qrUnavailableReason: QrUnavailableReason | null;
}

export interface ResolveInvoiceQrInput {
  invoiceId: number;
  status: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  paymentCode: string;
  issuedSnapshot: Prisma.JsonValue | null;
  integrity: IntegrityReport;
  now?: Date;
}

export function isDemoAccountAllowed(bin: string, accountNo: string, rawList: string | undefined): boolean {
  if (!rawList) return false;
  const target = `${bin}:${accountNo}`;
  return rawList
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .includes(target);
}

/**
 * Hàm dựng dữ liệu VietQR dùng chung cho API của chủ nhà và khách thuê.
 * Luôn đọc tài khoản từ chỉ dẫn mới nhất trong nhật ký hóa đơn hoặc bản niêm phong,
 * tuyệt đối không đọc tài khoản hiện tại của tòa nhà.
 */
export async function resolveInvoiceQr({
  invoiceId,
  status,
  totalAmount,
  paidAmount,
  paymentCode,
  issuedSnapshot,
  integrity,
  now = new Date(),
}: ResolveInvoiceQrInput, db?: Pick<Prisma.TransactionClient, 'invoiceAuditLog'>): Promise<InvoiceQrResult> {
  if (integrity.status === 'TAMPERED') {
    return { qr: null, qrUnavailableReason: 'INTEGRITY_TAMPERED' };
  }
  if (status !== 'UNPAID' && status !== 'PARTIAL') {
    return { qr: null, qrUnavailableReason: 'INVOICE_NOT_PAYABLE' };
  }
  const remaining = Math.max(0, totalAmount - paidAmount);
  if (remaining <= 0) {
    return { qr: null, qrUnavailableReason: 'NO_REMAINING_AMOUNT' };
  }

  const instruction = db ? await findLatestPaymentInstruction(invoiceId, db) : await findLatestPaymentInstruction(invoiceId);
  const bankAccount = instruction === undefined ? extractSealedBankAccount(issuedSnapshot) : instruction;
  if (!bankAccount) {
    return { qr: null, qrUnavailableReason: 'NO_BANK_ACCOUNT' };
  }

  const isDemo = (env.VIETQR_MODE ?? 'demo') !== 'live';
  if (isDemo && !isDemoAccountAllowed(bankAccount.bankBin, bankAccount.bankAccountNo, env.VIETQR_DEMO_ACCOUNTS)) {
    return { qr: null, qrUnavailableReason: 'DEMO_ACCOUNT_NOT_ALLOWED' };
  }

  const payload = buildVietQrPayload({
    bin: bankAccount.bankBin,
    accountNo: bankAccount.bankAccountNo,
    amount: remaining,
    addInfo: paymentCode,
  });

  return {
    qr: {
      payload,
      bankBin: bankAccount.bankBin,
      bankName: getBankName(bankAccount.bankBin),
      accountNo: bankAccount.bankAccountNo,
      accountName: bankAccount.bankAccountName,
      amount: remaining,
      asOf: now.toISOString(),
      demo: isDemo,
    },
    qrUnavailableReason: null,
  };
}
