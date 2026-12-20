import { describe, expect, it } from 'vitest';
import { buildInvoiceItems, sumItems } from '../billing/billing';
import {
  coversEntireInvoicePeriod, hasValidElectricityTiers, invoiceDueDate, invoicePeriod, missingHandover, stayInPeriod, toInvoiceInput,
} from './invoices.input';

const tiers = [{ upTo: 50, price: 2000 }, { upTo: 100, price: 2500 }, { upTo: null, price: 3000 }];

describe('Đầu vào tính tiền hóa đơn', () => {
  it('đổi dữ liệu P101 thành bốn khoản VND và tổng 3.940.000', () => {
    const input = toInvoiceInput(
      { id: 1, startDate: new Date('2026-01-01T00:00:00Z'), endDate: null, rentPrice: 3350000, services: [{ service: { name: 'Internet', price: 150000 } }] },
      { period: '2026-10', electricStart: 120, electricEnd: 250, waterStart: 20, waterEnd: 25 },
      { electricityTiers: tiers, waterPrice: 25000, waterBillingType: 'PER_M3' },
      '2026-10',
    );
    const items = buildInvoiceItems(input);
    expect(items.map(({ amount }) => amount)).toEqual([3350000, 315000, 125000, 150000]);
    expect(sumItems(items)).toBe(3940000);
  });

  it('tính đầu, cuối kỳ và hạn đóng theo giờ Việt Nam, kể cả qua năm', () => {
    const { start, next, days } = invoicePeriod('2026-12');
    expect(start.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(next.toISOString()).toBe('2026-12-31T17:00:00.000Z');
    expect(days).toBe(31);
    expect(invoicePeriod('2028-02').days).toBe(29);
    expect(invoicePeriod('0099-12').next.toISOString()).toBe('0099-12-31T17:00:00.000Z');
    expect(invoiceDueDate('2026-12', 5).toISOString()).toBe('2027-01-04T17:00:00.000Z');
  });

  it('xét ngày cuối là ngày thuê và nhận diện hợp đồng tháng lẻ', () => {
    const period = invoicePeriod('2026-10');
    const startDate = new Date('2026-10-01T00:00:00+07:00');
    expect(coversEntireInvoicePeriod({ startDate, endDate: new Date('2026-10-31T00:00:00+07:00') }, period)).toBe(true);
    expect(coversEntireInvoicePeriod({ startDate, endDate: new Date('2026-10-30T23:59:59+07:00') }, period)).toBe(false);
    expect(coversEntireInvoicePeriod({ startDate: new Date('2026-10-02T00:00:00+07:00'), endDate: null }, period)).toBe(false);
  });

  it('kiểm tra cả cấu trúc lẫn đơn giá của biểu giá', () => {
    expect(hasValidElectricityTiers(tiers)).toBe(true);
    expect(hasValidElectricityTiers([])).toBe(false);
    expect(hasValidElectricityTiers(tiers.slice(0, 2))).toBe(false);
    expect(hasValidElectricityTiers([{ upTo: null, price: -1 }])).toBe(false);
    expect(hasValidElectricityTiers([tiers[1], tiers[0], tiers[2]])).toBe(false);
  });

  it('đếm số ngày ở thực tế trong kỳ, tính cả ngày vào và ngày trả phòng', () => {
    // Ngày gửi từ form là YYYY-MM-DD (nửa đêm UTC) hoặc nửa đêm giờ VN: đều ra cùng một ngày.
    expect(stayInPeriod({ startDate: new Date('2026-12-15'), endDate: null }, '2026-12'))
      .toEqual({ days: 17, daysInPeriod: 31, from: '15/12', to: '31/12' });
    expect(stayInPeriod({ startDate: new Date('2026-12-14T17:00:00Z'), endDate: null }, '2026-12').days).toBe(17);
    expect(stayInPeriod({ startDate: new Date('2026-01-01'), endDate: new Date('2026-12-10') }, '2026-12'))
      .toEqual({ days: 10, daysInPeriod: 31, from: '01/12', to: '10/12' });
    expect(stayInPeriod({ startDate: new Date('2026-12-05'), endDate: new Date('2026-12-20') }, '2026-12').days).toBe(16);
    expect(stayInPeriod({ startDate: new Date('2026-01-01'), endDate: null }, '2026-02').days).toBe(28);
  });

  const building = { electricityTiers: tiers, waterPrice: 25000, waterBillingType: 'PER_M3' as const };
  const monthReading = { period: '2026-12', electricStart: 100, electricEnd: 300, waterStart: 10, waterEnd: 30 };

  it('vào ở giữa tháng: tiền phòng theo ngày, điện nước từ chỉ số nhận phòng, dịch vụ thu đủ', () => {
    const contract = {
      id: 2, startDate: new Date('2026-12-15'), endDate: null, rentPrice: 3100000,
      moveInElectric: 180, moveInWater: 18, services: [{ service: { name: 'Internet', price: 100000 } }],
    };
    const items = buildInvoiceItems(toInvoiceInput(contract, monthReading, building, '2026-12'));
    expect(items[0]).toMatchObject({ description: 'Tiền phòng 2026-12: 17/31 ngày (ở từ 15/12 đến 31/12)', amount: 1700000 });
    expect(items[1].description).toContain('180 → 300 (120 kWh)');
    expect(items[2]).toMatchObject({ description: 'Nước: 18 → 30 (12 m³)', amount: 300000 });
    expect(items[3]).toMatchObject({ type: 'SERVICE', amount: 100000 });
  });

  it('trả phòng giữa tháng: điện nước tới chỉ số trả phòng; thiếu chỉ số bàn giao thì dùng chỉ số kỳ', () => {
    const contract = {
      id: 3, startDate: new Date('2026-01-01'), endDate: new Date('2026-12-10'), rentPrice: 3100000,
      moveOutElectric: 150, moveOutWater: 14, services: [],
    };
    const items = buildInvoiceItems(toInvoiceInput(contract, monthReading, building, '2026-12'));
    expect(items[0].amount).toBe(1000000);
    expect(items[1].description).toContain('100 → 150 (50 kWh)');
    expect(items[2].description).toBe('Nước: 10 → 14 (4 m³)');
    const fallback = buildInvoiceItems(toInvoiceInput({ ...contract, moveOutElectric: null, moveOutWater: null }, monthReading, building, '2026-12'));
    expect(fallback[1].description).toContain('100 → 300');
  });

  it('đổi khách trong tháng cần chỉ số bàn giao ở phía vào/ra giữa kỳ', () => {
    const leaving = { startDate: new Date('2026-01-01'), endDate: new Date('2026-12-10') };
    const arriving = { startDate: new Date('2026-12-15'), endDate: null };
    expect(missingHandover(leaving, '2026-12')).toEqual(['chỉ số lúc trả phòng']);
    expect(missingHandover(arriving, '2026-12')).toEqual(['chỉ số lúc nhận phòng']);
    expect(missingHandover({ ...arriving, moveInElectric: 1, moveInWater: 1 }, '2026-12')).toEqual([]);
    expect(missingHandover({ startDate: new Date('2026-12-01'), endDate: new Date('2026-12-31') }, '2026-12')).toEqual([]);
  });
});
