import { describe, expect, it } from 'vitest';
import { buildVietQrPayload, crc16CcittFalse } from './vietqr';

describe('vietqr', () => {
  it('tính CRC-16/CCITT-FALSE chuẩn: "123456789" -> "29B1"', () => {
    expect(crc16CcittFalse('123456789')).toBe('29B1');
  });

  it('ghép đúng từng ký tự theo cấu trúc EMVCo/NAPAS247 và giữ nguyên số 0 đầu', () => {
    const payload = buildVietQrPayload({
      bin: '970436',
      accountNo: '0123456789',
      amount: 3500000,
      addInfo: 'HD2611K7M4P9X',
    });

    const withoutCrc =
      '000201'
      + '010212'
      + '3854'
      + '0010A000000727'
      + '0124' + '0006970436' + '01100123456789'
      + '0208QRIBFTTA'
      + '5303704'
      + '54073500000'
      + '5802VN'
      + '6217' + '0813HD2611K7M4P9X'
      + '6304';

    expect(payload.startsWith(withoutCrc)).toBe(true);
    expect(payload).toBe(withoutCrc + crc16CcittFalse(withoutCrc));
    expect(payload.slice(-4)).toMatch(/^[0-9A-F]{4}$/);
    expect(payload).toContain('01100123456789');
  });

  it.each([
    ['số tiền bằng 0', { amount: 0 }],
    ['số tiền âm', { amount: -1000 }],
    ['số tiền thực', { amount: 1500.5 }],
    ['BIN sai', { bin: '9704' }],
    ['BIN có chữ', { bin: '9704AB' }],
    ['số tài khoản có chữ', { accountNo: '01234ABC' }],
    ['số tài khoản quá ngắn', { accountNo: '12345' }],
    ['nội dung rỗng', { addInfo: '   ' }],
    ['nội dung có dấu', { addInfo: 'Tiền nhà' }],
    ['nội dung quá 50 ký tự', { addInfo: 'A'.repeat(51) }],
  ])('từ chối đầu vào không hợp lệ: %s', (_, override) => {
    expect(() => buildVietQrPayload({
      bin: '970436',
      accountNo: '0123456789',
      amount: 100000,
      addInfo: 'HD2611K7M4P9X',
      ...override,
    })).toThrow();
  });
});
