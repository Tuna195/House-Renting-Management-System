import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { env } from '../../config/env';
import { AppError } from '../../utils/app-error';

export const SIGNATURE_MAX_AGE_MS = 5 * 60_000;

export function signCronRequest(secret: string, timestamp: string, body: string) {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/**
 * Xác thực bộ lập lịch ngoài: X-Cron-Timestamp (giây Unix) + X-Cron-Signature = HMAC-SHA256(timestamp.body).
 * Không nhận JWT người dùng; gói tin cũ hơn 5 phút bị từ chối để chống phát lại.
 */
export const requireCronSignature: RequestHandler = (req, _res, next) => {
  if (!env.CRON_SECRET) return next(new AppError(404, 'Không tìm thấy API'));
  const timestamp = req.get('x-cron-timestamp') ?? '';
  const signature = req.get('x-cron-signature') ?? '';
  const sentAt = Number(timestamp) * 1000;
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() - sentAt) > SIGNATURE_MAX_AGE_MS) {
    return next(new AppError(401, 'Chữ ký cron thiếu hoặc đã hết hạn'));
  }
  const expected = Buffer.from(signCronRequest(env.CRON_SECRET, timestamp, req.rawBody?.toString('utf8') ?? ''), 'hex');
  const received = Buffer.from(/^[0-9a-f]{64}$/i.test(signature) ? signature : '', 'hex');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return next(new AppError(403, 'Chữ ký cron không hợp lệ'));
  }
  next();
};
