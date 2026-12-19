import type { Request, Response } from 'express';
import { sendNotification } from 'web-push';
import { z } from 'zod';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { currentUser } from '../../middlewares/auth';
import { validationError } from '../../utils/api-errors';
import { AppError } from '../../utils/app-error';
import { PermanentDeliveryError, registerSender } from './delivery';

export function isPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash
      && (['fcm.googleapis.com', 'updates.push.services.mozilla.com'].includes(url.hostname)
        || url.hostname.endsWith('.push.apple.com'));
  } catch {
    return false;
  }
}

const endpointSchema = z.object({ endpoint: z.string().max(2048).refine(isPushEndpoint, 'Máy chủ Web Push không được hỗ trợ') });
const subscriptionSchema = endpointSchema.extend({
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});

export function pushConfig(_req: Request, res: Response) {
  res.json({ publicKey: env.VAPID_PUBLIC_KEY ?? null });
}

export async function saveSubscription(req: Request, res: Response) {
  if (!env.VAPID_PUBLIC_KEY) throw new AppError(503, 'Web Push chưa được cấu hình');
  const parsed = subscriptionSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.issues);
  const userId = currentUser(req).id;
  const { endpoint, keys } = parsed.data;
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { userId, endpoint, ...keys },
    // Endpoint do trình duyệt cấp cho một thiết bị. Phiên đăng nhập mới sở hữu đăng ký trên thiết bị đó.
    update: { userId, ...keys },
  });
  res.status(204).end();
}

export async function removeSubscription(req: Request, res: Response) {
  const parsed = endpointSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error.issues);
  await prisma.pushSubscription.deleteMany({ where: { userId: currentUser(req).id, ...parsed.data } });
  res.status(204).end();
}

export function configurePushSender() {
  const { VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = env;
  if (!VAPID_SUBJECT || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return;
  const vapidDetails = { subject: VAPID_SUBJECT, publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY };
  registerSender('WEB_PUSH', async ({ userId, link, notificationId, category }) => {
    const consent = await prisma.userConsent.findFirst({
      where: { userId, purpose: 'WEB_PUSH_REMINDER' }, orderBy: { id: 'desc' }, select: { granted: true },
    });
    if (!consent?.granted) throw new PermanentDeliveryError('Người dùng đã tắt Web Push');
    const devices = await prisma.pushSubscription.findMany({ where: { userId } });
    if (!devices.length) throw new PermanentDeliveryError('Không có thiết bị nhận Web Push');
    const results = await Promise.all(devices.map(async ({ id, endpoint, p256dh, auth }) => {
      if (!isPushEndpoint(endpoint)) return false;
      try {
        await sendNotification({ endpoint, keys: { p256dh, auth } },
          JSON.stringify({ notificationId, link, category, userId }), { vapidDetails, TTL: 300, timeout: 3500 });
        return true;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await prisma.pushSubscription.deleteMany({ where: { id, userId, endpoint, auth } });
          return false;
        }
        if (status && status >= 400 && status < 500 && status !== 429) return false;
        throw new Error('Máy chủ Web Push tạm thời không phản hồi');
      }
    }));
    if (!results.some(Boolean)) throw new PermanentDeliveryError('Thiết bị Web Push không còn khả dụng');
  });
}
