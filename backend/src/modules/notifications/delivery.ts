import type { NotificationCategory, NotificationChannel, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

/**
 * Tin gửi kênh ngoài chỉ mang mã và loại thông báo, không mang tiêu đề/nội dung/tên/số tiền:
 * máy chủ push hoặc email trung gian không thấy dữ liệu cá nhân; ứng dụng mở link rồi tự tải nội dung sau đăng nhập.
 */
export type DeliveryMessage = {
  deliveryId: number; notificationId: number; userId: number; channel: NotificationChannel;
  category: NotificationCategory; link: string | null; attempt: number;
};
/** Ném lỗi là lỗi tạm thời (429, mạng): thử lại theo backoff. Ném PermanentDeliveryError thì bỏ luôn. */
export type DeliverySender = (message: DeliveryMessage) => Promise<void>;
export class PermanentDeliveryError extends Error {}

export const MAX_ATTEMPTS = 5;
const MINUTE = 60_000;
export const RETRY_DELAYS_MS = [1, 5, 15, 60, 240].map((minutes) => minutes * MINUTE);
const SEND_TIMEOUT_MS = 5_000;

// shortcut: kênh nào có sender đăng ký mới được xếp hàng; chưa có Web Push/Email thật nên mặc định không xếp gì.
// Gắn kênh thật bằng registerSender lúc khởi động (VD web-push khi có VAPID key và bảng PushSubscription).
const senders = new Map<NotificationChannel, DeliverySender>();

export function registerSender(channel: Exclude<NotificationChannel, 'IN_APP'>, sender: DeliverySender | null) {
  if (sender) senders.set(channel, sender);
  else senders.delete(channel);
}

export const hasDeliveryChannels = () => senders.size > 0;

const CHANNEL_CONSENT = { WEB_PUSH: 'WEB_PUSH_REMINDER', EMAIL: 'EMAIL_REMINDER' } as const;

/**
 * Xếp hàng gửi kênh ngoài cho các thông báo vừa ghi; gọi trong cùng transaction để không mất tin khi crash.
 * Chỉ kênh người nhận đang đồng ý (dòng UserConsent mới nhất granted = true) mới được xếp hàng.
 */
export async function enqueueDeliveries(
  db: Pick<Prisma.TransactionClient, 'notificationDelivery' | 'userConsent'>, notifications: { id: number; userId: number }[],
) {
  const channels = [...senders.keys()].filter((channel) => channel !== 'IN_APP') as (keyof typeof CHANNEL_CONSENT)[];
  if (!channels.length || !notifications.length) return 0;
  const latest = await db.userConsent.findMany({
    where: { userId: { in: [...new Set(notifications.map(({ userId }) => userId))] }, purpose: { in: channels.map((channel) => CHANNEL_CONSENT[channel]) } },
    orderBy: [{ userId: 'asc' }, { purpose: 'asc' }, { id: 'desc' }],
    distinct: ['userId', 'purpose'],
    select: { userId: true, purpose: true, granted: true },
  });
  const allowed = new Set(latest.filter(({ granted }) => granted).map(({ userId, purpose }) => `${userId}:${purpose}`));
  const data = notifications.flatMap(({ id, userId }) => channels
    .filter((channel) => allowed.has(`${userId}:${CHANNEL_CONSENT[channel]}`))
    .map((channel) => ({ notificationId: id, userId, channel })));
  return data.length ? (await db.notificationDelivery.createMany({ data })).count : 0;
}

type Claimed = Omit<DeliveryMessage, 'attempt' | 'deliveryId'> & { id: number; attempts: number };

function withTimeout(promise: Promise<void>) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Quá ${SEND_TIMEOUT_MS / 1000} giây không phản hồi`)), SEND_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function settle(item: Claimed) {
  const sender = senders.get(item.channel);
  const where = { id: item.id, status: 'PROCESSING' as const, attempts: item.attempts };
  try {
    if (!sender) throw new PermanentDeliveryError(`Kênh ${item.channel} không còn sender`);
    const { id, attempts, ...message } = item;
    await withTimeout(sender({ ...message, deliveryId: id, attempt: attempts }));
    await prisma.notificationDelivery.updateMany({ where, data: { status: 'SENT', sentAt: new Date(), lastError: null } });
    return 'SENT' as const;
  } catch (error) {
    const lastError = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    const dead = error instanceof PermanentDeliveryError || item.attempts >= MAX_ATTEMPTS;
    await prisma.notificationDelivery.updateMany({
      where,
      data: dead
        ? { status: 'DEAD', lastError }
        : { status: 'PENDING', lastError, nextRetryAt: new Date(Date.now() + RETRY_DELAYS_MS[item.attempts - 1]) },
    });
    return dead ? 'DEAD' as const : 'RETRY' as const;
  }
}

/**
 * Rút một lô tới hạn bằng FOR UPDATE SKIP LOCKED (nhiều worker chạy song song không nhận trùng),
 * đánh dấu PROCESSING với hạn giữ 5 phút (worker chết giữa chừng thì lô tự quay lại), rồi gửi tối đa `concurrency` tin cùng lúc.
 */
export async function drainDeliveries({ batchSize = 100, concurrency = 20 } = {}) {
  // Cột timestamp(3) lưu giờ UTC còn DB đặt múi giờ VN: so với now() AT TIME ZONE 'UTC'.
  const claimed = await prisma.$queryRaw<Claimed[]>`
    UPDATE "NotificationDelivery" d
    SET status = 'PROCESSING', attempts = d.attempts + 1, "nextRetryAt" = (now() AT TIME ZONE 'UTC') + interval '5 minutes'
    FROM "Notification" n
    WHERE n.id = d."notificationId" AND d.id IN (
      SELECT id FROM "NotificationDelivery"
      WHERE status IN ('PENDING', 'PROCESSING') AND "nextRetryAt" <= now() AT TIME ZONE 'UTC'
      ORDER BY id LIMIT ${batchSize} FOR UPDATE SKIP LOCKED)
    RETURNING d.id, d."notificationId", d."userId", d.channel, d.attempts, n.category, n.link`;
  const counts = { claimed: claimed.length, SENT: 0, RETRY: 0, DEAD: 0 };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, claimed.length) }, async () => {
    while (next < claimed.length) counts[await settle(claimed[next++])]++;
  }));
  return counts;
}

/** Xả liên tục tới khi hết tin tới hạn hoặc hết ngân sách thời gian (cron gọi mỗi phút). */
export async function drainUntilIdle(budgetMs = 50_000) {
  const started = Date.now();
  const total = { claimed: 0, SENT: 0, RETRY: 0, DEAD: 0 };
  for (;;) {
    const batch = await drainDeliveries();
    for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += batch[key];
    if (batch.claimed < 100 || Date.now() - started > budgetMs) return total;
  }
}
