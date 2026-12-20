import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DeliveryMessage } from './delivery';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { createTestRequest } from '../../../test-utils/http-request';

const testUrl = process.env.INVOICE_TEST_DATABASE_URL;

vi.mock('web-push', async (original) => ({
  ...await original<typeof import('web-push')>(),
  sendNotification: vi.fn(),
}));

describe.skipIf(!testUrl)('Outbox gửi kênh ngoài với PostgreSQL thật (Đặc tả 04)', () => {
  let db: PrismaClient;
  let delivery: typeof import('./delivery');
  let notifications: typeof import('./notifications.service');
  const vapid = generateVAPIDKeys();
  let userId: number;

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testUrl);
    vi.stubEnv('VAPID_SUBJECT', 'mailto:demo@example.test');
    vi.stubEnv('VAPID_PUBLIC_KEY', vapid.publicKey);
    vi.stubEnv('VAPID_PRIVATE_KEY', vapid.privateKey);
    ({ prisma: db } = await import('../../lib/prisma.js'));
    delivery = await import('./delivery.js');
    notifications = await import('./notifications.service.js');
    userId = (await db.user.create({ data: {
      email: `outbox-${randomUUID()}@example.test`, fullName: 'Khách outbox', role: 'TENANT', passwordHash: 'x',
      consents: { create: { purpose: 'WEB_PUSH_REMINDER', policyVersion: 'test', granted: true, grantedAt: new Date() } },
    } })).id;
  });
  afterAll(async () => {
    delivery?.registerSender('WEB_PUSH', null);
    await db?.user.deleteMany({ where: { id: userId } });
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  it('chưa có kênh ngoài thì không xếp hàng gì', async () => {
    await notifications.notifyBatch([{ userId, data: { title: 'A', body: 'B' } }]);
    expect(await db.notificationDelivery.count({ where: { userId } })).toBe(0);
  });

  it('lỗi tạm thời được thử lại theo backoff tới khi gửi được; lỗi mãi thì DEAD sau 5 lần; hai worker không gửi trùng', async () => {
    const sent = new Map<number, number>();
    const messages: DeliveryMessage[] = [];
    let poison = 0;
    delivery.registerSender('WEB_PUSH', async (message) => {
      messages.push(message);
      if (message.notificationId === poison) throw new Error('410 subscription hỏng');
      // Mỗi tin thứ 10 bị 429 ở hai lần đầu.
      if (message.notificationId % 10 === 0 && message.attempt <= 2) throw new Error('429 Too Many Requests');
      sent.set(message.notificationId, (sent.get(message.notificationId) ?? 0) + 1);
    });
    const count = await notifications.notifyBatch(Array.from({ length: 300 }, (_, index) => ({
      userId, data: { title: `Nhắc nợ ${index}`, body: 'Phòng P101 còn thiếu 1.500.000 đ', category: 'INVOICE_OVERDUE_REMINDER' as const, link: '/portal/invoices' },
    })));
    expect(count).toBe(300);
    poison = (await db.notification.findFirstOrThrow({ where: { userId, title: 'Nhắc nợ 7' } })).id;
    expect(await db.notificationDelivery.count({ where: { userId, status: 'PENDING' } })).toBe(300);

    const [first, second] = await Promise.all([delivery.drainDeliveries(), delivery.drainDeliveries()]);
    expect(first.claimed + second.claimed).toBe(200);
    for (let round = 0; round < 10; round++) {
      // Giả lập thời gian trôi qua hạn backoff.
      await db.notificationDelivery.updateMany({ where: { userId, status: 'PENDING' }, data: { nextRetryAt: new Date(0) } });
      await Promise.all([delivery.drainUntilIdle(), delivery.drainUntilIdle()]);
    }

    const byStatus = await db.notificationDelivery.groupBy({ by: ['status'], where: { userId }, _count: true });
    expect(Object.fromEntries(byStatus.map(({ status, _count }) => [status, _count]))).toEqual({ SENT: 299, DEAD: 1 });
    expect(await db.notificationDelivery.findFirst({ where: { notificationId: poison } }))
      .toMatchObject({ status: 'DEAD', attempts: 5, lastError: '410 subscription hỏng' });
    expect([...sent.values()].every((times) => times === 1)).toBe(true);
    expect(sent.size).toBe(299);
    // Không mang tiêu đề, nội dung hay số tiền ra kênh ngoài.
    expect(Object.keys(messages[0]).sort()).toEqual(['attempt', 'category', 'channel', 'deliveryId', 'link', 'notificationId', 'userId']);
    // C1 (Đặc tả 05): quét toàn bộ payload kênh ngoài, không có CCCD, SĐT, số tiền hay nội dung.
    const outbound = JSON.stringify(messages);
    expect(outbound).not.toMatch(/\b\d{12}\b|\b0[35789]\d{8}\b|P101|1\.500\.000|Nhắc nợ/);
  });

  it('worker chết khi đang giữ lô: hết hạn giữ thì worker khác nhận lại', async () => {
    delivery.registerSender('WEB_PUSH', async () => undefined);
    await notifications.notifyBatch([{ userId, data: { title: 'Giữ lô', body: 'x' } }]);
    const row = await db.notificationDelivery.findFirstOrThrow({ where: { userId, status: 'PENDING' } });
    await db.notificationDelivery.update({ where: { id: row.id }, data: { status: 'PROCESSING', attempts: 1, nextRetryAt: new Date(Date.now() - 1000) } });
    expect(await delivery.drainDeliveries()).toMatchObject({ claimed: 1, SENT: 1 });
    expect(await db.notificationDelivery.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  it('Web Push đăng ký thiết bị, gửi bản rút gọn và gỡ endpoint đã hết hạn', async () => {
    const { app } = await import('../../app.js');
    const { signToken } = await import('../../middlewares/auth.js');
    const { configurePushSender } = await import('./web-push.js');
    const request = createTestRequest(app);
    const headers = { Authorization: `Bearer ${signToken({ id: userId, role: 'TENANT' })}`, 'Content-Type': 'application/json' };
    const url = '/api/notifications/push/subscription';
    const keys = { p256dh: vapid.publicKey, auth: Buffer.alloc(16, 1).toString('base64url') };
    const register = (endpoint: string) => request(url, {
      method: 'PUT', headers, body: JSON.stringify({ endpoint, keys }),
    });
    expect((await register('https://example.test/push')).status).toBe(400);
    const endpoint = 'https://fcm.googleapis.com/fcm/send/fake-device';
    expect((await register(endpoint)).status).toBe(204);
    expect(await db.pushSubscription.findUnique({ where: { endpoint } })).toMatchObject({ userId, ...keys });
    configurePushSender();
    vi.mocked(sendNotification).mockResolvedValueOnce({ statusCode: 201, headers: {}, body: '' });
    const notice = await notifications.notify(userId, { title: 'Tên riêng', body: 'Số tiền riêng', link: '/portal/invoices' });
    expect(await delivery.drainDeliveries()).toMatchObject({ claimed: 1, SENT: 1 });
    expect(sendNotification).toHaveBeenCalledWith({ endpoint, keys }, expect.any(String), expect.objectContaining({
      vapidDetails: expect.objectContaining({ publicKey: vapid.publicKey }),
    }));
    expect(JSON.parse(vi.mocked(sendNotification).mock.calls[0][1] as string)).toEqual({
      userId, notificationId: notice.id, link: '/portal/invoices', category: notice.category,
    });
    vi.mocked(sendNotification).mockRejectedValueOnce({ statusCode: 410 });
    await notifications.notify(userId, { title: 'Tiếp theo', body: 'Thông báo mới' });
    expect(await delivery.drainDeliveries()).toMatchObject({ claimed: 1, DEAD: 1 });
    expect(await db.pushSubscription.findUnique({ where: { endpoint } })).toBeNull();
  });
});
