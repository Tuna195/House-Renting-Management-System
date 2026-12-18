import { describe, expect, it } from 'vitest';
import { decryptPii, encryptPii, idNumberColumns, maskLast4 } from './pii-crypto';

describe('pii-crypto', () => {
  it('mã hóa không lộ số gốc, giải mã khớp, mỗi lần một IV khác', () => {
    const first = encryptPii('001201012345');
    expect(first).toMatch(/^enc:v1:/);
    expect(first).not.toContain('012345');
    expect(encryptPii('001201012345')).not.toBe(first);
    expect(decryptPii(first)).toBe('001201012345');
    expect(decryptPii('001201012345')).toBe('001201012345');
  });

  it('sửa một byte ciphertext thì giải mã báo lỗi (GCM)', () => {
    const stored = encryptPii('001201012345');
    const tampered = stored.slice(0, -2) + (stored.at(-2) === 'A' ? 'B' : 'A') + stored.at(-1);
    expect(() => decryptPii(tampered)).toThrow();
  });

  it('hash ổn định theo số đã chuẩn hóa; che 4 số cuối', () => {
    const columns = idNumberColumns(' 001201012345 ');
    expect(columns.idNumberHash).toBe(idNumberColumns('001201012345').idNumberHash);
    expect(maskLast4(columns.idNumberLast4)).toBe('********2345');
    expect(idNumberColumns(null)).toEqual({ idNumber: null, idNumberHash: null, idNumberLast4: null });
  });
});

describe('redactPii', () => {
  it('che tài khoản, tên, SĐT người chuyển; giữ số tiền, mã giao dịch, nội dung', async () => {
    const { redactPii } = await import('./pii-crypto');
    expect(redactPii({
      transactionId: 'FT2612345', amount: 3_905_000, content: 'HD2611ABCDEFG thanh toan',
      sender: { accountNumber: '0123456789012', accountName: 'NGUYEN VAN A', phone: '0987654321' },
      items: [{ cardNo: '4111111111111111' }],
    })).toEqual({
      transactionId: 'FT2612345', amount: 3_905_000, content: 'HD2611ABCDEFG thanh toan',
      sender: { accountNumber: '****9012', accountName: '****AN A', phone: '****4321' },
      items: [{ cardNo: '****1111' }],
    });
  });
});
