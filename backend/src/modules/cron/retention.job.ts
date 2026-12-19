import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import type { JobContext } from './cron.service';

const DAY = 86_400_000;
const BATCH = 5_000;

type Rule = {
  table: string;
  keepDays: number;
  count: (cutoff: Date) => Promise<number>;
  ids: (cutoff: Date) => Promise<{ id: number }[]>;
  remove: (ids: number[]) => Promise<unknown>;
};

/**
 * Bảng thời hạn lưu giữ (Đặc tả 05, phương án D). Không bao giờ xóa Invoice, Payment, Contract, InvoiceAuditLog:
 * đó là chứng từ, giữ theo quy định kế toán.
 * shortcut: PushSubscription chưa có cờ thu hồi; khi có sender Web Push thật thì xóa ngay lúc nhận 410 Gone trong worker.
 */
const RULES: Rule[] = [
  {
    table: 'Notification (đã đọc)', keepDays: 180,
    count: (cutoff) => prisma.notification.count({ where: { readAt: { not: null }, createdAt: { lt: cutoff } } }),
    ids: (cutoff) => prisma.notification.findMany({ where: { readAt: { not: null }, createdAt: { lt: cutoff } }, select: { id: true }, take: BATCH }),
    remove: (ids) => prisma.notification.deleteMany({ where: { id: { in: ids } } }),
  },
  {
    table: 'NotificationDelivery (SENT)', keepDays: 14,
    count: (cutoff) => prisma.notificationDelivery.count({ where: { status: 'SENT', sentAt: { lt: cutoff } } }),
    ids: (cutoff) => prisma.notificationDelivery.findMany({ where: { status: 'SENT', sentAt: { lt: cutoff } }, select: { id: true }, take: BATCH }),
    remove: (ids) => prisma.notificationDelivery.deleteMany({ where: { id: { in: ids } } }),
  },
  {
    table: 'CronJobRun', keepDays: 730,
    count: (cutoff) => prisma.cronJobRun.count({ where: { status: { not: 'RUNNING' }, startedAt: { lt: cutoff } } }),
    ids: (cutoff) => prisma.cronJobRun.findMany({ where: { status: { not: 'RUNNING' }, startedAt: { lt: cutoff } }, select: { id: true }, take: BATCH }),
    remove: (ids) => prisma.cronJobRun.deleteMany({ where: { id: { in: ids } } }),
  },
  {
    table: 'InvoiceReminderLog', keepDays: 730,
    count: (cutoff) => prisma.invoiceReminderLog.count({ where: { sentAt: { lt: cutoff } } }),
    ids: (cutoff) => prisma.invoiceReminderLog.findMany({ where: { sentAt: { lt: cutoff } }, select: { id: true }, take: BATCH }),
    remove: (ids) => prisma.invoiceReminderLog.deleteMany({ where: { id: { in: ids } } }),
  },
  {
    table: 'AuthAuditLog', keepDays: 730,
    count: (cutoff) => prisma.authAuditLog.count({ where: { createdAt: { lt: cutoff } } }),
    ids: (cutoff) => prisma.authAuditLog.findMany({ where: { createdAt: { lt: cutoff } }, select: { id: true }, take: BATCH }),
    remove: (ids) => prisma.authAuditLog.deleteMany({ where: { id: { in: ids } } }),
  },
  {
    table: 'PiiAccessLog', keepDays: 730,
    count: (cutoff) => prisma.piiAccessLog.count({ where: { createdAt: { lt: cutoff } } }),
    ids: (cutoff) => prisma.piiAccessLog.findMany({ where: { createdAt: { lt: cutoff } }, select: { id: true }, take: BATCH }),
    remove: (ids) => prisma.piiAccessLog.deleteMany({ where: { id: { in: ids } } }),
  },
];

/** Xóa theo lô 5.000 dòng để không khóa bảng lâu; RETENTION_DRY_RUN=true chỉ đếm số dòng sẽ xóa. */
export async function retentionJob({ now, ownerId, heartbeat }: JobContext, dryRun = env.RETENTION_DRY_RUN === 'true') {
  if (ownerId !== null) throw new Error('Tác vụ dọn dữ liệu chỉ chạy cho toàn hệ thống');
  const result: Record<string, number> = {};
  for (const rule of RULES) {
    const cutoff = new Date(now.getTime() - rule.keepDays * DAY);
    if (dryRun) {
      result[rule.table] = await rule.count(cutoff);
      continue;
    }
    let deleted = 0;
    for (;;) {
      const ids = (await rule.ids(cutoff)).map(({ id }) => id);
      if (!ids.length) break;
      await rule.remove(ids);
      deleted += ids.length;
      await heartbeat();
    }
    result[rule.table] = deleted;
  }
  return { dryRun, ...result } satisfies Prisma.InputJsonObject;
}
