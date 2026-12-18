import type { Building, ElectricityTier, WaterBillingType } from '../../types';
import { formatVND } from '../../utils/format';

export const MAX_DB_INT = 2_147_483_647;
export const MAX_ELECTRICITY_TIERS = 10;

export const ELECTRICITY_PRESETS = {
  simple3: [
    { upTo: 50, price: 2000 },
    { upTo: 100, price: 2500 },
    { upTo: null, price: 3000 },
  ],
  evn6: [
    { upTo: 50, price: 1893 },
    { upTo: 100, price: 1956 },
    { upTo: 200, price: 2271 },
    { upTo: 300, price: 2860 },
    { upTo: 400, price: 3197 },
    { upTo: null, price: 3302 },
  ],
} satisfies Record<string, ElectricityTier[]>;

export function validateElectricityTiers(tiers: readonly ElectricityTier[]): string | null {
  if (tiers.length === 0) return 'Bảng giá điện phải có ít nhất 1 bậc';
  if (tiers.length > MAX_ELECTRICITY_TIERS) return 'Tối đa 10 bậc giá điện';

  let previous = 0;
  for (const [index, { upTo, price }] of tiers.entries()) {
    if (upTo !== null) {
      if (!Number.isInteger(upTo) || upTo > MAX_DB_INT) return 'Mốc kWh phải là số nguyên trong giới hạn cho phép';
      if (upTo <= 0) return 'Mốc kWh phải lớn hơn 0';
    }
    if (!Number.isInteger(price) || price > MAX_DB_INT) return 'Giá điện phải là số nguyên trong giới hạn cho phép';
    if (price < 0) return 'Giá điện không được âm';

    if (index === tiers.length - 1) {
      if (upTo !== null) return 'Bậc cuối cùng phải không giới hạn (upTo = null)';
    } else {
      if (upTo === null || upTo <= previous) return 'Mốc kWh của các bậc phải tăng dần';
      previous = upTo;
    }
  }
  return null;
}

export function electricityRangeLabel(index: number, previous: number, upTo: number | null): string {
  if (upTo === null) return index === 0 ? 'Mọi mức tiêu thụ' : `Trên ${previous} kWh`;
  return `${index === 0 ? 0 : previous + 1} – ${upTo} kWh`;
}

export function calculateElectricityBreakdown(kwh: number, tiers: readonly ElectricityTier[]) {
  const safeKwh = Number.isFinite(kwh) ? Math.max(0, Math.floor(kwh)) : 0;
  let previous = 0;
  let total = 0;
  const lines = tiers.map(({ upTo, price }, index) => {
    const rangeLabel = electricityRangeLabel(index, previous, upTo);
    const upper = upTo ?? safeKwh;
    const usage = Math.max(0, Math.min(safeKwh, upper) - previous);
    const amount = Math.min(usage * price, Number.MAX_SAFE_INTEGER);
    previous = upper;
    total = Math.min(total + amount, Number.MAX_SAFE_INTEGER);
    return { index, rangeLabel, usage, price, amount };
  });
  return { total, lines };
}

export function calculateWaterCost(_waterBillingType: WaterBillingType, waterPrice: number, quantity: number): number {
  return Math.max(0, Math.floor(quantity)) * Math.max(0, waterPrice);
}

export function summarizeElectricityPricing(building: Pick<Building, 'electricityPrice' | 'electricityTiers'>) {
  const tiers = building.electricityTiers;
  if (!tiers || validateElectricityTiers(tiers) !== null) {
    return {
      mode: 'missing' as const,
      label: `${formatVND(building.electricityPrice)}/kWh`,
      warning: 'Chưa cấu hình bậc thang',
    };
  }
  if (tiers.length === 1) return { mode: 'flat' as const, label: `${formatVND(tiers[0].price)}/kWh` };

  const prices = tiers.map(({ price }) => price);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  return {
    mode: 'tiered' as const,
    count: tiers.length,
    label: `${tiers.length} bậc (${formatVND(minPrice)} – ${formatVND(maxPrice)})`,
    tiers,
  };
}
