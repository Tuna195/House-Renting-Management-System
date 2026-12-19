import type { NotificationCategory, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { emitChange } from '../../lib/realtime';
import { AppError } from '../../utils/app-error';
import { enqueueDeliveries, hasDeliveryChannels } from './delivery';
import type { RequestMeta } from '../../utils/request-meta';
import { OPTIONAL_CONSENTS, type ConsentUpdate, type NotificationListQuery } from './notifications.schema';

/** Ngữ cảnh để giao diện gắn nhãn Tòa / Phòng / Kỳ và lọc theo tòa nhà. */
export interface NotificationMetadata {
  buildingId?: number;
  buildingName?: string;
  roomId?: number;
  roomName?: string;
  period?: string;
  invoiceId?: number;
  count?: number;
  missingAccountCount?: number;
  [key: string]: string | number | undefined;
}

export interface NotifyInput {
  title: string;
  body: string;
  link?: string;
  // Các trường dưới đều tùy chọn: lời gọi cũ notify(userId, { title, body, link }) vẫn chạy như trước.
  category?: NotificationCategory;
  metadata?: NotificationMetadata;
  dedupeKey?: string;
}

function toRow(userId: number, data: NotifyInput): Prisma.NotificationCreateManyInput {
  return {
    userId,
    title: data.title,
    body: data.body,
    link: data.link || null,
    category: data.category,
    metadata: data.metadata as Prisma.InputJsonObject | undefined,
    dedupeKey: data.dedupeKey,
  };
}

/**
 * HÀM DÙNG CHUNG CHO CẢ NHÓM:
 * Gửi thông báo đến một người dùng cụ thể, lưu vào bảng `Notification`.
 */
export async function notify(userId: number, data: NotifyInput) {
  const input = { data: toRow(userId, data) };
  const notification = hasDeliveryChannels()
    ? await prisma.$transaction(async (tx) => {
      const created = await tx.notification.create(input);
      await enqueueDeliveries(tx, [created]);
      return created;
    })
    : await prisma.notification.create(input);
  emitChange([userId], data.category === 'PAYMENT_RECEIVED' ? 'notifications:changed' : 'notification:new');
  if (data.category === 'MAINTENANCE') emitChange([userId], 'maintenance:changed');
  return notification;
}

const NOTIFY_BATCH_SIZE = 500;

/**
 * Ghi nhiều thông báo theo lô 500 dòng; dòng trùng dedupeKey bị bỏ qua. Dòng ghi được xếp hàng gửi kênh ngoài
 * (outbox) trong cùng transaction `db` nếu có. Trả số dòng đã ghi.
 */
export async function notifyBatch(
  rows: { userId: number; data: NotifyInput }[],
  db: Pick<Prisma.TransactionClient, 'notification' | 'notificationDelivery' | 'userConsent'> = prisma,
) {
  let count = 0;
  for (let offset = 0; offset < rows.length; offset += NOTIFY_BATCH_SIZE) {
    const chunk = rows.slice(offset, offset + NOTIFY_BATCH_SIZE).map(({ userId, data }) => toRow(userId, data));
    const created = await db.notification.createManyAndReturn({ data: chunk, skipDuplicates: true, select: { id: true, userId: true } });
    if (db === prisma) emitChange(created.map(({ userId }) => userId), 'notification:new');
    await enqueueDeliveries(db, created);
    count += created.length;
  }
  return count;
}

/** Endpoint nhẹ cho chuông poll định kỳ: đếm bằng partial index chưa đọc, latestId đổi thì mới tải danh sách. */
export async function unreadSummary(userId: number) {
  const [unreadCount, latest] = await Promise.all([
    prisma.notification.count({ where: { userId, readAt: null } }),
    prisma.notification.findFirst({ where: { userId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } }),
  ]);
  return { unreadCount, latestId: latest?.id ?? null };
}

/** Nhóm lọc nhanh trên chuông và trang thông báo. */
export const CATEGORY_GROUPS: Record<NonNullable<NotificationListQuery['group']>, NotificationCategory[]> = {
  INVOICE: ['INVOICE_DRAFT_DIGEST', 'INVOICE_ISSUED', 'INVOICE_DUE_REMINDER', 'PAYMENT_RECEIVED'],
  OVERDUE: ['INVOICE_OVERDUE_REMINDER', 'INVOICE_OVERDUE_DIGEST'],
  MAINTENANCE: ['MAINTENANCE'],
};

const listFields = {
  id: true, title: true, body: true, link: true, category: true, metadata: true, readAt: true, createdAt: true,
} satisfies Prisma.NotificationSelect;

/**
 * Danh sách thông báo của chính người dùng, có phân trang và lọc theo nhóm, tòa nhà, kỳ, chưa đọc.
 * Mặc định trang 1, 20 dòng: khớp dạng { items, unreadCount } cũ của chuông thông báo.
 */
export async function listMyNotifications(userId: number, query: Partial<NotificationListQuery> = {}) {
  const { group, buildingId, period, unread, page = 1, pageSize = 20 } = query;
  const metadata: Prisma.NotificationWhereInput[] = [];
  if (buildingId) metadata.push({ metadata: { path: ['buildingId'], equals: buildingId } });
  if (period) metadata.push({ metadata: { path: ['period'], equals: period } });
  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(group && { category: { in: CATEGORY_GROUPS[group] } }),
    ...(unread && { readAt: null }),
    ...(metadata.length && { AND: metadata }),
  };
  const [items, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where, select: listFields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize,
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { items, total, unreadCount, page, pageSize };
}

/**
 * Đánh dấu một thông báo cụ thể là đã đọc.
 */
export async function markAsRead(userId: number, notificationId: number) {
  const notification = await prisma.notification.findUnique({
    where: { id: notificationId },
  });

  if (!notification || notification.userId !== userId) {
    throw new AppError(404, 'Không tìm thấy thông báo hoặc bạn không có quyền');
  }

  const updated = await prisma.notification.update({
    where: { id: notificationId },
    data: { readAt: new Date() },
  });
  emitChange([userId], 'notifications:changed');
  return updated;
}

/**
 * Đánh dấu tất cả thông báo của người dùng là đã đọc.
 */
export async function markAllAsRead(userId: number) {
  const updated = await prisma.notification.updateMany({
    where: {
      userId,
      readAt: null,
    },
    data: { readAt: new Date() },
  });
  if (updated.count) emitChange([userId], 'notifications:changed');
  return updated;
}

/** Phiên bản điều khoản xử lý dữ liệu đang áp dụng; đổi điều khoản thì tăng để biết ai đồng ý theo bản nào. */
export const PRIVACY_POLICY_VERSION = '2025-12';

export async function listConsents(userId: number) {
  const latest = await prisma.userConsent.findMany({
    where: { userId, purpose: { in: [...OPTIONAL_CONSENTS] } },
    orderBy: [{ purpose: 'asc' }, { id: 'desc' }],
    distinct: ['purpose'],
    select: { purpose: true, granted: true, policyVersion: true, createdAt: true },
  });
  return OPTIONAL_CONSENTS.map((purpose) => latest.find((row) => row.purpose === purpose)
    ?? { purpose, granted: false, policyVersion: null, createdAt: null });
}

/** Thêm một dòng mới thay vì sửa: giữ lịch sử đồng ý/rút đồng ý kèm thời điểm, IP. */
export async function setConsent(userId: number, { purpose, granted }: ConsentUpdate, meta: RequestMeta) {
  const now = new Date();
  await prisma.userConsent.create({
    data: {
      userId, purpose, granted, policyVersion: PRIVACY_POLICY_VERSION, ipAddress: meta.ipAddress,
      ...(granted ? { grantedAt: now } : { revokedAt: now }),
    },
  });
  if (!granted) {
    // Rút đồng ý có hiệu lực ngay cả với tin đã xếp hàng chưa gửi.
    const channel = purpose === 'WEB_PUSH_REMINDER' ? 'WEB_PUSH' : 'EMAIL';
    await prisma.notificationDelivery.updateMany({
      where: { userId, channel, status: { in: ['PENDING', 'PROCESSING'] } },
      data: { status: 'DEAD', lastError: 'Người dùng đã rút đồng ý' },
    });
  }
  return listConsents(userId);
}
