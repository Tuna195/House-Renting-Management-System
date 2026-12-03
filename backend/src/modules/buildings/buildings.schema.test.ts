import { describe, expect, it } from 'vitest';
import { createBuildingSchema, updateBuildingSchema } from './buildings.schema';

const building = { name: 'Tòa A', address: 'Hà Nội', electricityPrice: 3500, waterPrice: 25000 };
const flat = [{ upTo: null, price: 3500 }];
const tiered = [{ upTo: 50, price: 2000 }, { upTo: 100, price: 2500 }, { upTo: null, price: 3000 }];
const boundedTiers = Array.from({ length: 9 }, (_, index) => ({ upTo: index + 1, price: 0 }));

describe.each([
  { name: 'createBuildingSchema', schema: createBuildingSchema, input: building },
  { name: 'updateBuildingSchema', schema: updateBuildingSchema, input: {} },
])('$name', ({ schema, input }) => {
  it.each([flat, tiered, [...boundedTiers, { upTo: null, price: 2_147_483_647 }]].map((tiers) => ({ tiers })))
    ('chấp nhận bảng giá hợp lệ $tiers', ({ tiers }) => {
      expect(schema.parse({ ...input, electricityTiers: tiers }).electricityTiers).toEqual(tiers);
    });

  it('chấp nhận yêu cầu không truyền bảng giá', () => {
    expect(schema.parse(input).electricityTiers).toBeUndefined();
  });

  it.each([
    ['mảng rỗng', [], 'Bảng giá điện phải có ít nhất 1 bậc'],
    ['bậc cuối có giới hạn', tiered.slice(0, 2), 'Bậc cuối cùng phải không giới hạn (upTo = null)'],
    ['bậc giữa không giới hạn', [tiered[0], flat[0], tiered[2]], 'Mốc kWh của các bậc phải tăng dần'],
    ['mốc trùng', [tiered[0], tiered[0], flat[0]], 'Mốc kWh của các bậc phải tăng dần'],
    ['mốc giảm', [tiered[1], tiered[0], flat[0]], 'Mốc kWh của các bậc phải tăng dần'],
    ['mốc bằng 0', [{ upTo: 0, price: 1 }, ...flat], 'Mốc kWh phải lớn hơn 0'],
    ['mốc âm', [{ upTo: -1, price: 1 }, ...flat], 'Mốc kWh phải lớn hơn 0'],
    ['giá âm', [{ upTo: null, price: -1 }], 'Giá điện không được âm'],
    ['quá 10 bậc', [...boundedTiers, { upTo: 10, price: 0 }, ...flat], 'Tối đa 10 bậc giá điện'],
  ])('từ chối %s', (_, electricityTiers, message) => {
    const result = schema.safeParse({ ...input, electricityTiers });
    expect(result.error?.issues).toContainEqual(expect.objectContaining({ message }));
  });

  it.each([1.5, 2_147_483_648])('từ chối mốc và giá ngoài miền số nguyên Int: %s', (value) => {
    expect(schema.safeParse({ ...input, electricityTiers: [{ upTo: value, price: 0 }, ...flat] }).success).toBe(false);
    expect(schema.safeParse({ ...input, electricityTiers: [{ upTo: null, price: value }] }).success).toBe(false);
  });
});

it('PATCH bảng giá giữ các trường không truyền là undefined', () => {
  expect(updateBuildingSchema.parse({ electricityTiers: tiered })).toEqual({ electricityTiers: tiered });
});
