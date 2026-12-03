import { describe, expect, it } from 'vitest';
import { invoiceDueDate } from '../modules/invoices/invoices.input';
import { overdueInvoiceWhere, startOfVietnamDay } from './invoice-overdue';

// Hóa đơn kỳ 2026-10, hạn ngày 5 → dueDate = 05/11/2026 0h giờ VN = 2026-11-04T17:00:00Z
const due = invoiceDueDate('2026-10', 5);
const isOverdue = (now: Date) => due < (overdueInvoiceWhere(now).dueDate as { lt: Date }).lt;

describe('startOfVietnamDay', () => {
  it('trả về 0h giờ VN (17h UTC hôm trước)', () => {
    expect(startOfVietnamDay(new Date('2026-11-05T10:00:00Z')).toISOString()).toBe('2026-11-04T17:00:00.000Z');
  });

  it('23h30 UTC đã là ngày hôm sau ở VN', () => {
    expect(startOfVietnamDay(new Date('2026-11-05T23:30:00Z')).toISOString()).toBe('2026-11-05T17:00:00.000Z');
  });
});

describe('overdueInvoiceWhere', () => {
  it('chỉ lấy hóa đơn đã phát hành, chưa thu đủ', () => {
    expect(overdueInvoiceWhere().status).toEqual({ in: ['UNPAID', 'PARTIAL'] });
  });

  it('trong ngày hạn (05/11 giờ VN) chưa quá hạn', () => {
    expect(isOverdue(new Date('2026-11-04T17:00:00Z'))).toBe(false); // 0h 05/11
    expect(isOverdue(new Date('2026-11-05T16:59:00Z'))).toBe(false); // 23h59 05/11
  });

  it('từ 0h ngày hôm sau (06/11 giờ VN) là quá hạn', () => {
    expect(isOverdue(new Date('2026-11-05T17:00:00Z'))).toBe(true);
  });
});
