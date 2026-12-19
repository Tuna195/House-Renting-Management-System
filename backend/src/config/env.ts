import 'dotenv/config';
import { hkdfSync } from 'node:crypto';
import { z } from 'zod';

// Đọc và kiểm tra biến môi trường ngay khi khởi động.
// Thiếu biến nào thì server dừng luôn và báo rõ, thay vì chạy rồi lỗi khó hiểu về sau.
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1, 'Chưa khai báo DATABASE_URL'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET phải dài ít nhất 16 ký tự'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://localhost:4173'),
  // Bật lịch chạy trong tiến trình (01:00 ngày 1-5 giờ VN). Nhiều instance hoặc có cron ngoài thì đặt false.
  ENABLE_IN_PROCESS_CRON: z.enum(['true', 'false']).optional(),
  // Khóa ký HMAC cho POST /api/internal/cron/:jobName. Bỏ trống thì endpoint nội bộ bị tắt.
  CRON_SECRET: z.string().min(32, 'CRON_SECRET phải dài ít nhất 32 ký tự').optional(),
  // Khóa HMAC niêm phong hóa đơn và nhật ký kiểm toán; tách riêng JWT_SECRET. Bắt buộc ở production.
  INVOICE_INTEGRITY_SECRET: z.string().min(32, 'INVOICE_INTEGRITY_SECRET phải dài ít nhất 32 ký tự').optional(),
  // Khóa AES-256 mã hóa dữ liệu cá nhân (CCCD): 32 byte dạng base64. Mất khóa là mất dữ liệu đã mã hóa.
  PII_ENCRYPTION_KEY: z.string().refine((value) => Buffer.from(value, 'base64').length === 32, 'PII_ENCRYPTION_KEY phải là 32 byte base64').optional(),
  // true: cron dọn dữ liệu chỉ đếm số dòng sẽ xóa, không xóa (dùng khi mới đổi thời hạn lưu giữ).
  RETENTION_DRY_RUN: z.enum(['true', 'false']).optional(),
  // Luật An ninh mạng 2025: bản thương mại đặt true để bắt buộc dữ liệu tại Việt Nam.
  // Bản demo đồ án (Neon Singapore, dữ liệu giả) để trống.
  REQUIRE_VN_DATA_RESIDENCY: z.enum(['true', 'false']).optional(),
  DATA_REGION: z.string().optional(),
  // Danh sách host DB được phép, cách nhau dấu phẩy (VD db.fptcloud.vn,10.0.0.5).
  DB_HOST_ALLOWLIST: z.string().optional(),
  // Chế độ VietQR: thiếu cấu hình luôn mặc định là demo (hiện nhãn cảnh báo và chỉ sinh QR cho danh sách cho phép).
  VIETQR_MODE: z.enum(['demo', 'live']).default('demo'),
  // Danh sách tài khoản được phép sinh QR ở chế độ demo, dạng "BIN:STK,BIN:STK" (không commit số thật).
  VIETQR_DEMO_ACCOUNTS: z.string().optional(),
  SEPAY_WEBHOOK_SECRET: z.string().min(32).optional(),
  SEPAY_ACCOUNT_OWNERS: z.string().regex(/^\d{6}:\d{5,24}=\d+(\s*,\s*\d{6}:\d{5,24}=\d+)*$/).optional(),
  VAPID_SUBJECT: z.string().regex(/^(mailto:.+@.+|https:\/\/.+)$/).optional(),
  VAPID_PUBLIC_KEY: z.string().regex(/^[A-Za-z0-9_-]{87}$/).optional(),
  VAPID_PRIVATE_KEY: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
}).superRefine((value, ctx) => {
  const vapid = [value.VAPID_SUBJECT, value.VAPID_PUBLIC_KEY, value.VAPID_PRIVATE_KEY];
  if (vapid.some(Boolean) && !vapid.every(Boolean)) {
    ctx.addIssue({ code: 'custom', path: ['VAPID_PUBLIC_KEY'], message: 'Khai báo đủ cả ba biến VAPID' });
  }
  if (value.SEPAY_WEBHOOK_SECRET && value.VIETQR_MODE === 'live' && !value.SEPAY_ACCOUNT_OWNERS) {
    ctx.addIssue({ code: 'custom', path: ['SEPAY_ACCOUNT_OWNERS'], message: 'Chỉ định chủ nhà ứng với tài khoản SePay đã xác minh ở chế độ live' });
  }
  if (value.NODE_ENV !== 'production' || value.REQUIRE_VN_DATA_RESIDENCY !== 'true') return;
  const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (value.DATA_REGION !== 'VN') fail('DATA_REGION', 'Production phải đặt DATA_REGION=VN');
  const allowed = (value.DB_HOST_ALLOWLIST ?? '').split(',').map((host) => host.trim()).filter(Boolean);
  let host = '';
  try { host = new URL(value.DATABASE_URL).hostname; } catch { /* báo lỗi bên dưới */ }
  if (!allowed.includes(host)) fail('DATABASE_URL', `Host DB "${host}" không nằm trong DB_HOST_ALLOWLIST (hạ tầng tại Việt Nam)`);
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ File backend/.env thiếu hoặc sai. Xem backend/.env.example');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

/** Khóa bí mật riêng cho từng mục đích; production thiếu khóa riêng thì dẫn xuất từ JWT_SECRET thay vì sập server. */
export function derivedSecret(purpose: string) {
  return Buffer.from(hkdfSync('sha256', env.JWT_SECRET, Buffer.alloc(0), purpose, 32));
}

if (env.NODE_ENV === 'production' && (!env.INVOICE_INTEGRITY_SECRET || !env.PII_ENCRYPTION_KEY)) {
  console.warn('[cảnh báo bảo mật] Thiếu INVOICE_INTEGRITY_SECRET hoặc PII_ENCRYPTION_KEY: đang dẫn xuất từ JWT_SECRET. '
    + 'Đổi JWT_SECRET hoặc thêm khóa riêng sau này sẽ làm hóa đơn đã niêm phong báo sai lệch và không giải mã được CCCD cũ.');
}
