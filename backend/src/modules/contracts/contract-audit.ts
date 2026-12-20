// Nhật ký thay đổi hợp đồng và các quy tắc "được sửa gì" (hàm thuần, không đọc DB).
// Mục đích: chủ nhà và khách đối chiếu minh bạch, nhất là khi lùi/đổi ngày hợp đồng.
import type { ContractAuditAction, Prisma } from '@prisma/client';
import { invoicePeriod } from '../invoices/invoices.input';

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Số thứ tự ngày theo lịch Việt Nam: hai thời điểm cùng một ngày VN cho cùng số. */
export function vnDay(date: Date): number {
  return Math.floor((date.getTime() + VIETNAM_OFFSET_MS) / DAY_MS);
}

/** Ngày theo lịch Việt Nam dạng YYYY-MM-DD (dùng để ghi log và so sánh). */
export function vnDateText(date: Date | null | undefined): string | null {
  return date ? new Date(date.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10) : null;
}

const dayText = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const displayDay = (day: number) => dayText(day).split('-').reverse().join('/');
const monthLabel = (period: string) => `${Number(period.slice(5))}/${period.slice(0, 4)}`;

export type ContractChangeValue = string | number | null;
export interface ContractChange {
  field: string;
  label: string;
  from: ContractChangeValue;
  to: ContractChangeValue;
}

export const CHANGE_LABELS = {
  status: 'Trạng thái',
  startDate: 'Ngày bắt đầu',
  endDate: 'Ngày kết thúc',
  rentPrice: 'Giá thuê',
  deposit: 'Tiền cọc',
  tenants: 'Người ở',
  primaryTenant: 'Người đại diện',
  services: 'Dịch vụ',
  room: 'Phòng',
  moveInElectric: 'Chỉ số điện lúc nhận phòng',
  moveInWater: 'Chỉ số nước lúc nhận phòng',
  moveOutElectric: 'Chỉ số điện lúc trả phòng',
  moveOutWater: 'Chỉ số nước lúc trả phòng',
} as const;

export function change(field: keyof typeof CHANGE_LABELS, from: ContractChangeValue, to: ContractChangeValue): ContractChange {
  return { field, label: CHANGE_LABELS[field], from, to };
}

type DateRange = { startDate: Date; endDate: Date | null };

/**
 * Kiểm tra đổi ngày có làm sai hóa đơn đã lập không (hóa đơn chưa hủy, kể cả nháp).
 * - Đã có hóa đơn: không đổi ngày bắt đầu (lùi ngày bắt đầu sẽ làm phát sinh/thay đổi tiền các kỳ đã chốt).
 * - Ngày kết thúc cũ hoặc mới rơi vào trước ngày cuối của kỳ đã lập hóa đơn gần nhất: không cho đổi.
 * Trả về thông báo lỗi tiếng Việt, hoặc null nếu hợp lệ.
 */
export function billedDateViolation(lastBilledPeriod: string | null, before: DateRange, after: DateRange): string | null {
  if (!lastBilledPeriod) return null;
  const label = monthLabel(lastBilledPeriod);
  if (vnDay(before.startDate) !== vnDay(after.startDate)) {
    return `Hợp đồng đã có hóa đơn đến kỳ ${label} nên không thể đổi ngày bắt đầu. `
      + 'Nếu thực sự cần sửa, hãy hủy các hóa đơn liên quan trước rồi sửa lại.';
  }
  const oldEnd = before.endDate && vnDay(before.endDate);
  const newEnd = after.endDate && vnDay(after.endDate);
  if (oldEnd === newEnd) return null;
  const lastBilledDay = vnDay(invoicePeriod(lastBilledPeriod).next) - 1;
  if ((oldEnd !== null && oldEnd < lastBilledDay) || (newEnd !== null && newEnd < lastBilledDay)) {
    return `Kỳ ${label} đã có hóa đơn. Ngày kết thúc phải từ ${displayDay(lastBilledDay)} trở đi; `
      + 'muốn kết thúc sớm hơn, hãy hủy hóa đơn của các kỳ bị ảnh hưởng trước.';
  }
  return null;
}

/** Hai khoảng ngày (tính cả hai đầu, endDate null = không thời hạn) có giao nhau không. */
export function rangesOverlap(a: DateRange, b: DateRange): boolean {
  const aEnd = a.endDate ? vnDay(a.endDate) : Number.POSITIVE_INFINITY;
  const bEnd = b.endDate ? vnDay(b.endDate) : Number.POSITIVE_INFINITY;
  return vnDay(a.startDate) <= bEnd && vnDay(b.startDate) <= aEnd;
}

export function overlapMessage(other: DateRange): string {
  const end = other.endDate ? vnDateText(other.endDate)!.split('-').reverse().join('/') : 'không thời hạn';
  const start = vnDateText(other.startDate)!.split('-').reverse().join('/');
  return `Thời gian hợp đồng bị trùng với hợp đồng khác của phòng này (${start} → ${end})`;
}

type AuditDb = Pick<Prisma.TransactionClient, 'contractAuditLog'>;

/** Ghi một dòng nhật ký trong cùng transaction với thay đổi hợp đồng. */
export async function appendContractAudit(
  tx: AuditDb,
  entry: { contractId: number; roomId: number; action: ContractAuditAction; actorId: number; reason?: string | null; changes: ContractChange[] },
) {
  await tx.contractAuditLog.create({
    data: {
      contractId: entry.contractId,
      roomId: entry.roomId,
      action: entry.action,
      actorId: entry.actorId,
      reason: entry.reason ?? null,
      changes: entry.changes as unknown as Prisma.InputJsonArray,
    },
  });
}
