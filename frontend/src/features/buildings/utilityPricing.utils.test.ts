import { describe, expect, it } from 'vitest';
import { formatVND } from '../../utils/format';
import {
  calculateElectricityBreakdown,
  calculateWaterCost,
  ELECTRICITY_PRESETS,
  MAX_DB_INT,
  summarizeElectricityPricing,
  validateElectricityTiers,
} from './utilityPricing.utils';

const { simple3, evn6 } = ELECTRICITY_PRESETS;
const flat = { upTo: null, price: 3500 };

describe('validateElectricityTiers', () => {
  it('chấp nhận giá cố định, hai bảng mẫu và các giới hạn số nguyên', () => {
    for (const tiers of [[flat], simple3, evn6, [{ upTo: MAX_DB_INT, price: 0 }, { upTo: null, price: MAX_DB_INT }]]) {
      expect(validateElectricityTiers(tiers)).toBeNull();
    }
  });

  it.each([
    [[], 'Bảng giá điện phải có ít nhất 1 bậc'],
    [[...evn6, ...evn6], 'Tối đa 10 bậc giá điện'],
    [[simple3[0]], 'Bậc cuối cùng phải không giới hạn (upTo = null)'],
    [[simple3[0], flat, flat], 'Mốc kWh của các bậc phải tăng dần'],
    [[simple3[0], simple3[0], flat], 'Mốc kWh của các bậc phải tăng dần'],
    [[simple3[1], simple3[0], flat], 'Mốc kWh của các bậc phải tăng dần'],
    [[{ upTo: 0, price: 0 }, flat], 'Mốc kWh phải lớn hơn 0'],
    [[{ upTo: -1, price: 0 }, flat], 'Mốc kWh phải lớn hơn 0'],
    [[{ upTo: 1.5, price: 0 }, flat], 'Mốc kWh phải là số nguyên trong giới hạn cho phép'],
    [[{ upTo: MAX_DB_INT + 1, price: 0 }, flat], 'Mốc kWh phải là số nguyên trong giới hạn cho phép'],
    [[{ upTo: null, price: -1 }], 'Giá điện không được âm'],
    [[{ upTo: null, price: 0.5 }], 'Giá điện phải là số nguyên trong giới hạn cho phép'],
    [[{ upTo: null, price: MAX_DB_INT + 1 }], 'Giá điện phải là số nguyên trong giới hạn cho phép'],
  ] as const)('trả lỗi khi bảng giá %j sai', (tiers, message) => {
    expect(validateElectricityTiers(tiers)).toBe(message);
  });
});

describe('calculateElectricityBreakdown', () => {
  it('tính 130 kWh qua ba bậc với đúng khoảng, đơn giá và số tiền', () => {
    expect(calculateElectricityBreakdown(130, simple3)).toEqual({
      total: 315000,
      lines: [
        { index: 0, rangeLabel: '0 – 50 kWh', usage: 50, price: 2000, amount: 100000 },
        { index: 1, rangeLabel: '51 – 100 kWh', usage: 50, price: 2500, amount: 125000 },
        { index: 2, rangeLabel: 'Trên 100 kWh', usage: 30, price: 3000, amount: 90000 },
      ],
    });
  });

  it.each([[0, 0], [50, 100000], [51, 102500], [100, 225000], [101, 228000]])
    ('tính đúng tại mốc %s kWh', (kwh, total) => {
      expect(calculateElectricityBreakdown(kwh, simple3).total).toBe(total);
    });

  it('áp dụng giá cố định cho toàn bộ điện tiêu thụ', () => {
    expect(calculateElectricityBreakdown(130, [flat]).total).toBe(455000);
  });

  it('đưa số kWh âm về 0 và lấy phần nguyên giống tính tiền nước', () => {
    expect(calculateElectricityBreakdown(-15, simple3).total).toBe(0);
    expect(calculateElectricityBreakdown(50.9, simple3).total).toBe(100000);
  });

  it('giới hạn thành tiền một bậc và tổng tiền trong miền số nguyên an toàn', () => {
    const cappedLine = calculateElectricityBreakdown(MAX_DB_INT, [{ upTo: null, price: MAX_DB_INT }]);
    expect(cappedLine.lines[0].amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(cappedLine.total).toBe(Number.MAX_SAFE_INTEGER);

    const cappedTotal = calculateElectricityBreakdown(6_000_000, [
      { upTo: 3_000_000, price: MAX_DB_INT }, { upTo: null, price: MAX_DB_INT },
    ]);
    expect(cappedTotal.lines.map(({ amount }) => amount)).toEqual([3_000_000 * MAX_DB_INT, 3_000_000 * MAX_DB_INT]);
    expect(cappedTotal.total).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('calculateWaterCost', () => {
  it('tính theo số khối hoặc số người và lấy phần nguyên của số lượng', () => {
    expect(calculateWaterCost('PER_M3', 25000, 5)).toBe(125000);
    expect(calculateWaterCost('PER_PERSON', 30000, 2.9)).toBe(60000);
  });

  it('đưa giá và số lượng âm về 0', () => {
    expect(calculateWaterCost('PER_M3', 25000, -2)).toBe(0);
    expect(calculateWaterCost('PER_PERSON', -30000, 2)).toBe(0);
  });
});

describe('summarizeElectricityPricing', () => {
  it.each([{ electricityTiers: undefined }, { electricityTiers: [] }, { electricityTiers: [simple3[0]] }])
    ('hiển thị giá cũ và cảnh báo khi bảng giá thiếu hoặc sai ($electricityTiers)', ({ electricityTiers }) => {
    expect(summarizeElectricityPricing({ electricityPrice: 5000, electricityTiers })).toEqual({
      mode: 'missing', label: `${formatVND(5000)}/kWh`, warning: 'Chưa cấu hình bậc thang',
    });
    });

  it('lấy giá từ bậc duy nhất', () => {
    expect(summarizeElectricityPricing({ electricityPrice: 5000, electricityTiers: [flat] })).toEqual({
      mode: 'flat', label: `${formatVND(3500)}/kWh`,
    });
  });

  it('lấy giá nhỏ nhất và lớn nhất từ toàn bộ bảng', () => {
    const tiers = [{ upTo: 50, price: 3500 }, { upTo: 100, price: 1000 }, { upTo: null, price: 2000 }];
    expect(summarizeElectricityPricing({ electricityPrice: 5000, electricityTiers: tiers })).toEqual({
      mode: 'tiered', count: 3, label: `3 bậc (${formatVND(1000)} – ${formatVND(3500)})`, tiers,
    });
  });
});
