import { describe, expect, it } from 'vitest';
import { maskBankAccountNo } from './bank-bins';
import { createBuildingSchema, updateBuildingSchema } from './buildings.schema';

const building = { name: 'Tòa A', address: 'Hà Nội', electricityPrice: 3500, waterPrice: 25000 };
const validBank = { bankBin: '970436', bankAccountNo: '0123456789', bankAccountName: 'NGUYEN VAN CHU' };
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

  it('chấp nhận bỏ trống cả 3 trường ngân hàng (không truyền, null, chuỗi rỗng)', () => {
    const omitted = schema.parse(input);
    expect(omitted.bankBin).toBeUndefined();
    expect(omitted.bankAccountNo).toBeUndefined();
    expect(omitted.bankAccountName).toBeUndefined();
    expect(schema.parse({ ...input, bankBin: null, bankAccountNo: null, bankAccountName: null }))
      .toMatchObject({ bankBin: null, bankAccountNo: null, bankAccountName: null });
    expect(schema.parse({ ...input, bankBin: '  ', bankAccountNo: '', bankAccountName: '   ' }))
      .toMatchObject({ bankBin: null, bankAccountNo: null, bankAccountName: null });
  });

  it('giữ nguyên số 0 ở đầu số tài khoản ngân hàng khi hợp lệ', () => {
    const parsed = schema.parse({ ...input, ...validBank });
    expect(parsed.bankBin).toBe('970436');
    expect(parsed.bankAccountNo).toBe('0123456789');
    expect(parsed.bankAccountName).toBe('NGUYEN VAN CHU');
  });

  it.each([
    ['thiếu bankAccountName', { bankBin: '970436', bankAccountNo: '0123456789' }],
    ['chỉ có bankBin', { bankBin: '970436' }],
    ['bankAccountNo rỗng khi có 2 trường kia', { ...validBank, bankAccountNo: '' }],
    ['trộn null và undefined', { bankBin: null, bankAccountNo: undefined, bankAccountName: undefined }],
  ])('từ chối khi nhập thiếu trường ngân hàng: %s', (_, partialBank) => {
    const result = schema.safeParse({ ...input, ...partialBank });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toContainEqual(expect.objectContaining({
      message: 'Vui lòng nhập đầy đủ ngân hàng, số tài khoản và tên chủ tài khoản, hoặc để trống cả ba',
    }));
  });

  it.each([
    ['BIN lạ không thuộc NAPAS', { ...validBank, bankBin: '999999' }, 'Mã ngân hàng (BIN) không nằm trong danh sách NAPAS'],
    ['số tài khoản có chữ', { ...validBank, bankAccountNo: '01234ABC89' }, 'Số tài khoản phải gồm 6–19 chữ số'],
    ['số tài khoản quá ngắn', { ...validBank, bankAccountNo: '12345' }, 'Số tài khoản phải gồm 6–19 chữ số'],
    ['số tài khoản quá dài', { ...validBank, bankAccountNo: '1'.repeat(20) }, 'Số tài khoản phải gồm 6–19 chữ số'],
    ['tên có dấu tiếng Việt', { ...validBank, bankAccountName: 'NGUYỄN VĂN CHỦ' }, 'Tên chủ tài khoản phải viết in hoa không dấu (2–70 ký tự)'],
    ['tên viết thường', { ...validBank, bankAccountName: 'Nguyen Van Chu' }, 'Tên chủ tài khoản phải viết in hoa không dấu (2–70 ký tự)'],
    ['tên chỉ có số', { ...validBank, bankAccountName: '123456' }, 'Tên chủ tài khoản phải viết in hoa không dấu (2–70 ký tự)'],
  ])('từ chối %s', (_, bank, message) => {
    const result = schema.safeParse({ ...input, ...bank });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toContainEqual(expect.objectContaining({ message }));
  });
});

it('PATCH bảng giá giữ các trường không truyền là undefined', () => {
  expect(updateBuildingSchema.parse({ electricityTiers: tiered })).toEqual({ electricityTiers: tiered });
});

it('maskBankAccountNo che phần giữa số tài khoản', () => {
  expect(maskBankAccountNo('0123456789')).toBe('012****789');
  expect(maskBankAccountNo('12345678')).toBe('12****78');
  expect(maskBankAccountNo('123456')).toBe('1***56');
  expect(maskBankAccountNo(null)).toBeNull();
});
