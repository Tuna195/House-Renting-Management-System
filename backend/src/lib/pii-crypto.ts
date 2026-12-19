import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { derivedSecret, env } from '../config/env';

// Khóa cố định cho dev/test (dữ liệu giả); production thiếu PII_ENCRYPTION_KEY thì dẫn xuất từ JWT_SECRET (env.ts).
// shortcut: một phiên bản khóa v1; khi xoay khóa thì thêm map phiên bản -> khóa và mã hóa lại bằng script backfill.
const DEV_KEY = Buffer.alloc(32, 'hrms-dev-pii-key');
const KEY = env.PII_ENCRYPTION_KEY ? Buffer.from(env.PII_ENCRYPTION_KEY, 'base64')
  : env.NODE_ENV === 'production' ? derivedSecret('pii-encryption') : DEV_KEY;
// Khóa hash tách khỏi khóa mã hóa, dẫn xuất bằng HKDF để chỉ cần quản lý một bí mật.
const HASH_KEY = Buffer.from(hkdfSync('sha256', KEY, Buffer.alloc(0), 'pii-hash', 32));
const PREFIX = 'enc:v1:';

export const isEncrypted = (value: string) => value.startsWith(PREFIX);

/** AES-256-GCM, IV ngẫu nhiên 12 byte, tag 16 byte: enc:v1:<iv>:<tag>:<ciphertext> (base64). */
export function encryptPii(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${PREFIX}${[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join(':')}`;
}

/** Giải mã; dữ liệu cũ chưa mã hóa đi thẳng qua để không gãy trong lúc chờ backfill. */
export function decryptPii(stored: string) {
  if (!isEncrypted(stored)) return stored;
  const [iv, tag, data] = stored.slice(PREFIX.length).split(':').map((part) => Buffer.from(part, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export const normalizeIdNumber = (value: string) => value.replace(/\s+/g, '').toUpperCase();
export const piiHash = (value: string) => createHmac('sha256', HASH_KEY).update(value).digest('hex');
export const maskLast4 = (last4: string | null) => (last4 ? `********${last4}` : null);

/** Các cột lưu xuống Tenant cho một số CCCD (null = xóa). */
export function idNumberColumns(idNumber: string | null) {
  if (!idNumber) return { idNumber: null, idNumberHash: null, idNumberLast4: null };
  const normalized = normalizeIdNumber(idNumber);
  return { idNumber: encryptPii(normalized), idNumberHash: piiHash(normalized), idNumberLast4: normalized.slice(-4) };
}

const SENSITIVE_KEY = /(account|acc_?no|stk|card|cccd|id_?number|identity|phone|sdt|mobile|email|name|holder)/i;

/**
 * Lọc webhook ngân hàng trước khi lưu Payment.rawPayload: số tài khoản, thẻ, SĐT, CCCD, email, tên người chuyển
 * chỉ giữ 4 ký tự cuối. Số tiền, mã giao dịch, nội dung chuyển khoản (chứa mã thanh toán) giữ nguyên để đối soát.
 */
export function redactPii(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => redactPii(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, redactPii(child, childKey)]));
  }
  if (!SENSITIVE_KEY.test(key) || value === null || typeof value === 'boolean') return value;
  const text = String(value);
  return text.length <= 4 ? '****' : `****${text.slice(-4)}`;
}
