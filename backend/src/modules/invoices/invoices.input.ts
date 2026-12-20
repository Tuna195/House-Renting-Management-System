import type { MeterReading, WaterBillingType } from '@prisma/client';
import type { BuildInvoiceInput, PriceTier } from '../billing/billing';
import { calculateElectricityTiered } from '../billing/billing';

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function vietnamMidnight(year: number, monthIndex: number, day: number): Date {
  const utc = new Date(0);
  utc.setUTCFullYear(year, monthIndex, day);
  return new Date(utc.getTime() - VIETNAM_OFFSET_MS);
}

export function invoicePeriod(period: string) {
  const [year, month] = period.split('-').map(Number);
  const start = vietnamMidnight(year, month - 1, 1);
  const next = vietnamMidnight(year, month, 1);
  return { start, next, days: (next.getTime() - start.getTime()) / DAY_MS };
}

export function invoiceDueDate(period: string, dueDay: number): Date {
  const [year, month] = period.split('-').map(Number);
  return vietnamMidnight(year, month, dueDay);
}

export function coversEntireInvoicePeriod(
  contract: { startDate: Date; endDate: Date | null },
  period: ReturnType<typeof invoicePeriod>,
): boolean {
  // Ngày đầu và ngày cuối hợp đồng được tính theo lịch Việt Nam.
  return contract.startDate.getTime() < period.start.getTime() + DAY_MS
    && (contract.endDate === null || contract.endDate.getTime() >= period.next.getTime() - DAY_MS);
}

/**
 * Số ngày ở thực tế trong kỳ theo lịch Việt Nam, tính cả ngày vào và ngày trả phòng.
 * VD: vào 15/12, kỳ 12/2026 → 15/12 → 31/12 = 17 ngày; trả phòng 10/12 → 01/12 → 10/12 = 10 ngày.
 */
export function stayInPeriod(
  contract: { startDate: Date; endDate: Date | null },
  period: string,
): { days: number; daysInPeriod: number; from: string; to: string } {
  const bounds = invoicePeriod(period);
  const day = (date: Date) => Math.floor((date.getTime() + VIETNAM_OFFSET_MS) / DAY_MS);
  const periodFirst = day(bounds.start);
  const periodLast = day(bounds.next) - 1;
  const first = Math.max(day(contract.startDate), periodFirst);
  const last = Math.min(contract.endDate ? day(contract.endDate) : periodLast, periodLast);
  const label = (value: number) => new Date(value * DAY_MS).toISOString().slice(0, 10).split('-').reverse().slice(0, 2).join('/');
  return { days: Math.max(0, last - first + 1), daysInPeriod: bounds.days, from: label(first), to: label(last) };
}

type HandoverReadings = {
  moveInElectric?: number | null;
  moveInWater?: number | null;
  moveOutElectric?: number | null;
  moveOutWater?: number | null;
};

/** Hợp đồng bắt đầu sau ngày đầu kỳ / kết thúc trước ngày cuối kỳ (vào hoặc trả phòng giữa tháng). */
export function handoverNeeds(contract: { startDate: Date; endDate: Date | null }, period: string) {
  const bounds = invoicePeriod(period);
  const day = (date: Date) => Math.floor((date.getTime() + VIETNAM_OFFSET_MS) / DAY_MS);
  return {
    startsInside: day(contract.startDate) > day(bounds.start),
    endsInside: contract.endDate !== null && day(contract.endDate) < day(bounds.next) - 1,
  };
}

/** Phòng đổi khách trong kỳ: mỗi hợp đồng phải có chỉ số bàn giao ở phía vào/ra giữa tháng thì mới tách được điện nước. */
export function missingHandover(contract: { startDate: Date; endDate: Date | null } & HandoverReadings, period: string): string[] {
  const { startsInside, endsInside } = handoverNeeds(contract, period);
  const missing: string[] = [];
  if (startsInside && (contract.moveInElectric == null || contract.moveInWater == null)) missing.push('chỉ số lúc nhận phòng');
  if (endsInside && (contract.moveOutElectric == null || contract.moveOutWater == null)) missing.push('chỉ số lúc trả phòng');
  return missing;
}

/**
 * Chỉ số dùng để tính tiền cho một hợp đồng trong kỳ: mặc định là đầu/cuối kỳ của MeterReading;
 * vào phòng giữa kỳ thì đầu = chỉ số nhận phòng, trả phòng giữa kỳ thì cuối = chỉ số trả phòng (nếu đã ghi).
 */
export function contractReading<R extends InvoiceReading>(
  contract: { startDate: Date; endDate: Date | null } & HandoverReadings, reading: R, period: string,
): R {
  const { startsInside, endsInside } = handoverNeeds(contract, period);
  return {
    ...reading,
    ...(startsInside && contract.moveInElectric != null && { electricStart: contract.moveInElectric }),
    ...(startsInside && contract.moveInWater != null && { waterStart: contract.moveInWater }),
    ...(endsInside && contract.moveOutElectric != null && { electricEnd: contract.moveOutElectric }),
    ...(endsInside && contract.moveOutWater != null && { waterEnd: contract.moveOutWater }),
  };
}

type InvoiceContract = HandoverReadings & {
  id: number;
  startDate: Date;
  endDate: Date | null;
  rentPrice: number;
  services: readonly { service: { name: string; price: number } }[];
};
type InvoiceBuilding = {
  electricityTiers: readonly PriceTier[];
  waterPrice: number;
  waterBillingType: WaterBillingType;
};
type InvoiceReading = Pick<MeterReading, 'period' | 'electricStart' | 'electricEnd' | 'waterStart' | 'waterEnd'>;

export function toInvoiceInput(
  contract: InvoiceContract,
  reading: InvoiceReading,
  building: InvoiceBuilding,
  period: string,
): BuildInvoiceInput {
  if (building.waterBillingType !== 'PER_M3') throw new Error('Chỉ hỗ trợ tính nước theo m³');
  const stay = stayInPeriod(contract, period);
  if (stay.days < 1) throw new Error('Hợp đồng không có ngày ở nào trong kỳ');
  return {
    contract: {
      id: contract.id,
      rentPrice: contract.rentPrice,
      // Hàm billing hiện tính phí dịch vụ cố định theo phòng.
      services: contract.services.map(({ service: { name, price } }) => ({ name, price })),
    },
    period,
    // Vào/trả phòng giữa tháng: tiền phòng chia theo số ngày ở thực tế (billing.prorateRent).
    daysStayed: stay.days,
    ...(stay.days < stay.daysInPeriod && { stayRange: { from: stay.from, to: stay.to } }),
    reading: contractReading(contract, reading, period),
    electricityTiers: building.electricityTiers,
    waterPrice: building.waterPrice,
  };
}

export function hasValidElectricityTiers(tiers: readonly PriceTier[]): boolean {
  try {
    calculateElectricityTiered(0, tiers);
    return true;
  } catch {
    return false;
  }
}
