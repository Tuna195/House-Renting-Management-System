// Định nghĩa "hóa đơn quá hạn" dùng chung cho Sơ đồ phòng, Dashboard...
//
// Schema không có trạng thái OVERDUE: quá hạn = đã phát hành, chưa thu đủ (UNPAID/PARTIAL)
// và đã QUA ngày hạn đóng theo lịch Việt Nam.
// dueDate được lưu là 0h ngày hạn giờ VN (xem invoiceDueDate trong invoices.input.ts) → trong cả ngày hạn
// vẫn chưa quá hạn, sang 0h ngày hôm sau mới tính. Khớp với isInvoiceOverdue() ở frontend của TV3.
import type { Prisma } from '@prisma/client';

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 0h hôm nay theo giờ Việt Nam (UTC+7), trả về dạng Date (UTC) */
export function startOfVietnamDay(now: Date = new Date()): Date {
  const vietnamDay = Math.floor((now.getTime() + VIETNAM_OFFSET_MS) / DAY_MS);
  return new Date(vietnamDay * DAY_MS - VIETNAM_OFFSET_MS);
}

/** Điều kiện Prisma lọc hóa đơn quá hạn. Nhớ kết hợp thêm điều kiện ownerId khi dùng. */
export function overdueInvoiceWhere(now: Date = new Date()): Prisma.InvoiceWhereInput {
  return {
    status: { in: ['UNPAID', 'PARTIAL'] },
    dueDate: { lt: startOfVietnamDay(now) },
  };
}
