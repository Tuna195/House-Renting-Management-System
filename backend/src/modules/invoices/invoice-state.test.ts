import type { InvoiceStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  assertCanApplyPayment, assertCanCancelInvoice, assertCanEditDraft, assertCanIssueInvoice,
  canTransitionInvoiceStatus, INVOICE_TRANSITIONS, resolveIssuedStatus, resolvePaymentStatus,
} from './invoice-state';

const ALL: InvoiceStatus[] = ['DRAFT', 'UNPAID', 'PARTIAL', 'PAID', 'CANCELLED'];

describe('máy trạng thái hóa đơn', () => {
  it('PAID và CANCELLED là trạng thái cuối, không chuyển đi đâu được', () => {
    for (const to of ALL) {
      expect(canTransitionInvoiceStatus('PAID', to)).toBe(false);
      expect(canTransitionInvoiceStatus('CANCELLED', to)).toBe(false);
    }
  });

  it('chỉ cho các bước chuyển đã khai báo', () => {
    expect(INVOICE_TRANSITIONS).toEqual({
      DRAFT: ['UNPAID', 'PAID', 'CANCELLED'],
      UNPAID: ['PARTIAL', 'PAID', 'CANCELLED'],
      PARTIAL: ['PAID'],
      PAID: [],
      CANCELLED: [],
    });
    expect(canTransitionInvoiceStatus('PARTIAL', 'CANCELLED')).toBe(false);
    expect(canTransitionInvoiceStatus('UNPAID', 'DRAFT')).toBe(false);
  });

  it.each(ALL.filter((s) => s !== 'DRAFT'))('chỉ nháp mới sửa và phát hành được (%s bị chặn)', (status) => {
    expect(() => assertCanEditDraft({ status })).toThrow(expect.objectContaining({ status: 400, message: 'Chỉ sửa được hóa đơn nháp' }));
    expect(() => assertCanIssueInvoice({ status })).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('hủy được DRAFT và UNPAID chưa thu; từ chối khi đã thu tiền hoặc đã kết thúc', () => {
    expect(() => assertCanCancelInvoice({ status: 'DRAFT', paidAmount: 0 })).not.toThrow();
    expect(() => assertCanCancelInvoice({ status: 'UNPAID', paidAmount: 0 })).not.toThrow();
    for (const state of [
      { status: 'UNPAID', paidAmount: 1 }, { status: 'PARTIAL', paidAmount: 1 },
      { status: 'PAID', paidAmount: 0 }, { status: 'CANCELLED', paidAmount: 0 },
    ] as const) {
      expect(() => assertCanCancelInvoice(state)).toThrow(expect.objectContaining({ status: 400 }));
    }
  });

  it('chỉ ghi nhận thanh toán cho UNPAID/PARTIAL, thông báo riêng cho nháp', () => {
    expect(() => assertCanApplyPayment({ status: 'UNPAID' })).not.toThrow();
    expect(() => assertCanApplyPayment({ status: 'PARTIAL' })).not.toThrow();
    expect(() => assertCanApplyPayment({ status: 'DRAFT' })).toThrow('Hóa đơn chưa phát hành, không thể ghi nhận thanh toán');
    expect(() => assertCanApplyPayment({ status: 'CANCELLED' })).toThrow('Hóa đơn đã thanh toán đủ hoặc đã hủy, không thể ghi nhận thêm');
    expect(() => assertCanApplyPayment({ status: 'PAID' })).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('tính trạng thái sau phát hành và sau thanh toán', () => {
    expect(resolveIssuedStatus({ totalAmount: 0 })).toBe('PAID');
    expect(resolveIssuedStatus({ totalAmount: 1 })).toBe('UNPAID');
    expect(resolvePaymentStatus({ totalAmount: 100, paidAmount: 99 })).toBe('PARTIAL');
    expect(resolvePaymentStatus({ totalAmount: 100, paidAmount: 100 })).toBe('PAID');
    expect(resolvePaymentStatus({ totalAmount: 100, paidAmount: 150 })).toBe('PAID');
  });
});
