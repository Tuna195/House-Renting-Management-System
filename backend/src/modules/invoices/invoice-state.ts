import type { InvoiceStatus } from '@prisma/client';
import { AppError } from '../../utils/app-error';

/** Bảng chuyển trạng thái hợp lệ của hóa đơn. PAID và CANCELLED là trạng thái cuối. */
export const INVOICE_TRANSITIONS: Record<InvoiceStatus, readonly InvoiceStatus[]> = {
  DRAFT: ['UNPAID', 'PAID', 'CANCELLED'],
  UNPAID: ['PARTIAL', 'PAID', 'CANCELLED'],
  PARTIAL: ['PAID'],
  PAID: [],
  CANCELLED: [],
};

type InvoiceState = { status: InvoiceStatus; totalAmount: number; paidAmount: number };

export function canTransitionInvoiceStatus(from: InvoiceStatus, to: InvoiceStatus) {
  return INVOICE_TRANSITIONS[from].includes(to);
}

export function assertCanEditDraft({ status }: Pick<InvoiceState, 'status'>) {
  if (status !== 'DRAFT') throw new AppError(400, 'Chỉ sửa được hóa đơn nháp');
}

export function assertCanIssueInvoice({ status }: Pick<InvoiceState, 'status'>) {
  if (status !== 'DRAFT') throw new AppError(400, 'Chỉ phát hành được hóa đơn nháp');
}

/** Phát hành: hóa đơn 0 đ coi như đã thanh toán. */
export function resolveIssuedStatus({ totalAmount }: Pick<InvoiceState, 'totalAmount'>): InvoiceStatus {
  return totalAmount === 0 ? 'PAID' : 'UNPAID';
}

export function assertCanCancelInvoice({ status, paidAmount }: Pick<InvoiceState, 'status' | 'paidAmount'>) {
  // UNPAID chỉ hủy được khi chưa thu đồng nào; PARTIAL đã có tiền nên bảng chuyển không cho hủy.
  if (!canTransitionInvoiceStatus(status, 'CANCELLED') || paidAmount !== 0) {
    throw new AppError(400, 'Chỉ hủy được hóa đơn nháp hoặc chưa phát sinh thanh toán');
  }
}

export function assertCanApplyPayment({ status }: Pick<InvoiceState, 'status'>) {
  if (status === 'UNPAID' || status === 'PARTIAL') return;
  throw new AppError(400, status === 'DRAFT'
    ? 'Hóa đơn chưa phát hành, không thể ghi nhận thanh toán'
    : 'Hóa đơn đã thanh toán đủ hoặc đã hủy, không thể ghi nhận thêm');
}

/** Trạng thái sau khi số đã thu thành paidAmount. */
export function resolvePaymentStatus({ totalAmount, paidAmount }: Pick<InvoiceState, 'totalAmount' | 'paidAmount'>): InvoiceStatus {
  return paidAmount >= totalAmount ? 'PAID' : 'PARTIAL';
}
