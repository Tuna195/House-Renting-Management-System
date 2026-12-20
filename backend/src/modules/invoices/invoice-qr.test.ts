import { beforeEach, describe, expect, it, vi } from 'vitest';

const envState = vi.hoisted(() => ({
  VIETQR_MODE: undefined as 'demo' | 'live' | undefined,
  VIETQR_DEMO_ACCOUNTS: undefined as string | undefined,
}));

const auditMock = vi.hoisted(() => ({
  findLatestPaymentInstruction: vi.fn(),
}));

vi.mock('../../config/env', () => ({ env: envState }));
vi.mock('./invoice-audit', () => auditMock);

import { resolveInvoiceQr } from './invoice-qr';

const sealedBank = {
  bankBin: '970436',
  bankAccountNo: '0123456789',
  bankAccountName: 'NGUYEN VAN CHU',
};

const updatedBank = {
  bankBin: '970422',
  bankAccountNo: '0987654321',
  bankAccountName: 'NGUYEN VAN MOI',
};

const now = new Date('2026-12-19T03:00:00.000Z');

const baseInput = {
  invoiceId: 101,
  status: 'UNPAID' as const,
  totalAmount: 3500000,
  paidAmount: 0,
  paymentCode: 'HD2612K7M4P9X',
  issuedSnapshot: { sealed: { bankAccount: sealedBank } },
  integrity: { status: 'VALID' as const, mismatches: [] },
  now,
};

beforeEach(() => {
  vi.resetAllMocks();
  envState.VIETQR_MODE = undefined;
  envState.VIETQR_DEMO_ACCOUNTS = undefined;
  auditMock.findLatestPaymentInstruction.mockResolvedValue(undefined);
});

describe('resolveInvoiceQr', () => {
  it('thiếu VIETQR_MODE mặc định là demo và chặn tài khoản ngoài danh sách cho phép', async () => {
    const result = await resolveInvoiceQr(baseInput);
    expect(result).toEqual({ qr: null, qrUnavailableReason: 'DEMO_ACCOUNT_NOT_ALLOWED' });
  });

  it('chế độ demo sinh QR với demo=true khi tài khoản nằm trong VIETQR_DEMO_ACCOUNTS và giữ số 0 đầu', async () => {
    envState.VIETQR_DEMO_ACCOUNTS = '970415:11112222, 970436:0123456789';
    const result = await resolveInvoiceQr({ ...baseInput, status: 'PARTIAL', paidAmount: 2000000 });
    expect(result.qrUnavailableReason).toBeNull();
    expect(result.qr).toMatchObject({
      bankBin: '970436',
      bankName: 'Vietcombank',
      accountNo: '0123456789',
      accountName: 'NGUYEN VAN CHU',
      amount: 1500000,
      asOf: now.toISOString(),
      demo: true,
    });
    expect(result.qr?.payload).toContain('01100123456789');
    expect(result.qr?.payload).toContain('54071500000');
  });

  it('chế độ live bỏ nhãn demo và không đòi danh sách cho phép', async () => {
    envState.VIETQR_MODE = 'live';
    const result = await resolveInvoiceQr(baseInput);
    expect(result.qrUnavailableReason).toBeNull();
    expect(result.qr?.demo).toBe(false);
    expect(result.qr?.accountNo).toBe('0123456789');
  });

  it('hóa đơn TAMPERED không sinh QR dù tài khoản hợp lệ', async () => {
    envState.VIETQR_MODE = 'live';
    const result = await resolveInvoiceQr({
      ...baseInput,
      integrity: { status: 'TAMPERED', mismatches: ['tổng tiền'] },
    });
    expect(result).toEqual({ qr: null, qrUnavailableReason: 'INTEGRITY_TAMPERED' });
  });

  it.each(['DRAFT', 'PAID', 'CANCELLED'] as const)('hóa đơn %s không sinh QR', async (status) => {
    envState.VIETQR_MODE = 'live';
    const result = await resolveInvoiceQr({ ...baseInput, status });
    expect(result).toEqual({ qr: null, qrUnavailableReason: 'INVOICE_NOT_PAYABLE' });
  });

  it('hóa đơn đã trả đủ hoặc trả dư không sinh QR (max(0, total - paid))', async () => {
    envState.VIETQR_MODE = 'live';
    expect(await resolveInvoiceQr({ ...baseInput, paidAmount: 3500000 }))
      .toEqual({ qr: null, qrUnavailableReason: 'NO_REMAINING_AMOUNT' });
    expect(await resolveInvoiceQr({ ...baseInput, paidAmount: 3600000 }))
      .toEqual({ qr: null, qrUnavailableReason: 'NO_REMAINING_AMOUNT' });
  });

  it('bản niêm phong không có tài khoản và không có chỉ dẫn mới thì trả NO_BANK_ACCOUNT', async () => {
    envState.VIETQR_MODE = 'live';
    const result = await resolveInvoiceQr({ ...baseInput, issuedSnapshot: { sealed: {} } });
    expect(result).toEqual({ qr: null, qrUnavailableReason: 'NO_BANK_ACCOUNT' });
  });

  it('ưu tiên chỉ dẫn PAYMENT_INSTRUCTION_CHANGED mới nhất thay vì bản niêm phong cũ', async () => {
    envState.VIETQR_MODE = 'live';
    auditMock.findLatestPaymentInstruction.mockResolvedValue(updatedBank);
    const result = await resolveInvoiceQr(baseInput);
    expect(result.qrUnavailableReason).toBeNull();
    expect(result.qr).toMatchObject({
      bankBin: '970422',
      bankName: 'MBBank',
      accountNo: '0987654321',
      accountName: 'NGUYEN VAN MOI',
    });
  });

  it('chỉ dẫn đã thu hồi chặn QR dù bản niêm phong có tài khoản', async () => {
    envState.VIETQR_MODE = 'live';
    auditMock.findLatestPaymentInstruction.mockResolvedValue(null);
    expect(await resolveInvoiceQr(baseInput)).toEqual({ qr: null, qrUnavailableReason: 'NO_BANK_ACCOUNT' });
  });
});
