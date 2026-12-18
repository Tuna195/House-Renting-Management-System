import { expect, it } from 'vitest';
import { findPaymentCode, newPaymentCode } from './payment-code';

it('mã mới có dạng HD{YYMM}{7 ký tự}, không chứa ký tự dễ nhầm và tự kiểm tra được', () => {
  const codes = Array.from({ length: 500 }, () => newPaymentCode('2026-11'));
  for (const code of codes) {
    expect(code).toMatch(/^HD2611[2-9A-HJKMNP-TV-Z]{7}$/);
    expect(findPaymentCode(`chuyen tien phong ${code.toLowerCase()} thang 11`)).toBe(code);
  }
  expect(new Set(codes).size).toBe(codes.length);
});

it('gõ sai một ký tự bất kỳ trong phần ngẫu nhiên thì không khớp', () => {
  const code = newPaymentCode('2026-11');
  for (let index = 6; index < 12; index++) {
    const typo = code.slice(0, index) + (code[index] === '2' ? '3' : '2') + code.slice(index + 1);
    expect(findPaymentCode(typo)).toBeNull();
  }
});
