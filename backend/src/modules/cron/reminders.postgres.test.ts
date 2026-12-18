import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvoiceDemo, deleteInvoiceDemo, DEMO_PERIOD, type InvoiceDemo } from '../../../prisma/invoice-demo-fixture';

const testUrl = process.env.INVOICE_TEST_DATABASE_URL;
const at = (day: number, time = '08:30') => new Date(`2026-12-${String(day).padStart(2, '0')}T${time}:00+07:00`);

describe.skipIf(!testUrl)('Nhắc nợ và thông báo có cấu trúc với PostgreSQL thật (Đặc tả 02)', () => {
  let db: PrismaClient;
  let demo: InvoiceDemo | undefined;
  let server: Server;
  let baseUrl: string;
  let signToken: typeof import('../../middlewares/auth').signToken;
  let cron: typeof import('./cron.service');
  let jobs: typeof import('./reminders.job');

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testUrl);
    vi.stubEnv('JWT_SECRET', 'reminder-integration-test-secret');
    const { app } = await import('../../app.js');
    ({ prisma: db } = await import('../../lib/prisma.js'));
    ({ signToken } = await import('../../middlewares/auth.js'));
    cron = await import('./cron.service.js');
    jobs = await import('./reminders.job.js');
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Không lấy được cổng test');
    baseUrl = `http://127.0.0.1:${address.port}/api`;
  });

  // P101: khách có tài khoản; P102: không ai có tài khoản; P103: cùng khách, đã đóng một phần.
  beforeEach(async () => {
    demo = await createInvoiceDemo(db);
    const { p101, p102, p103, tenant, existing } = demo;
    await db.contractTenant.create({ data: { contractId: p103.id, tenantId: tenant.id } });
    await db.invoice.update({ where: { id: existing.id }, data: { status: 'UNPAID', issuedAt: new Date(), dueDate: at(5, '00:00'), totalAmount: 2_000_000 } });
    for (const [contract, paidAmount] of [[p101, 0], [p103, 500_000]] as const) {
      await db.invoice.create({ data: {
        contractId: contract.id, period: DEMO_PERIOD, status: paidAmount ? 'PARTIAL' : 'UNPAID', issuedAt: new Date(),
        totalAmount: 2_000_000, paidAmount, dueDate: at(5, '00:00'), paymentCode: `TEST-REMIND-${randomUUID()}`,
      } });
    }
    void p102;
  });
  afterEach(async () => {
    if (demo) {
      await db.cronJobRun.deleteMany({ where: { ownerId: demo.owner.id } });
      await deleteInvoiceDemo(db, demo);
    }
    demo = undefined;
  });
  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  const run = (now: Date) => cron.runWithLease('send-reminders', `t-${randomUUID()}`, 'SCHEDULED', { now, ownerId: demo!.owner.id }, jobs.sendRemindersJob);
  const logs = () => db.invoiceReminderLog.count({ where: { invoice: { contract: { room: { buildingId: demo!.building.id } } } } });
  const tenantNotices = () => db.notification.findMany({ where: { userId: demo!.tenantUser.id }, orderBy: { id: 'asc' } });

  it('U2 + U3: nhắc đúng một lần mỗi chu kỳ 3 ngày, khách chưa có tài khoản không làm lỗi và được báo trong digest', async () => {
    const day1 = await run(at(6));
    expect(day1).toMatchObject({ status: 'COMPLETED', summary: { reminded: 3, OVERDUE: 3, noAccount: 1, notifications: 2, digests: 1 } });
    expect(await logs()).toBe(3);
    // Chạy lại cùng ngày, rồi ngày +2, +3: không thêm gì.
    for (const now of [at(6, '15:00'), at(7), at(8)]) {
      expect(await run(now)).toMatchObject({ summary: { reminded: 0, notifications: 0, digests: 0 } });
    }
    expect(await logs()).toBe(3);
    expect(await run(at(9))).toMatchObject({ summary: { reminded: 3, notifications: 2 } });
    expect(await logs()).toBe(6);

    const notices = await tenantNotices();
    expect(notices).toHaveLength(4);
    // PARTIAL vẫn giữ trạng thái và chỉ nhắc số còn thiếu.
    expect(notices.some(({ body }) => body.includes('1.500.000'))).toBe(true);
    expect(notices[0]).toMatchObject({
      category: 'INVOICE_OVERDUE_REMINDER', title: 'Hóa đơn quá hạn 1 ngày',
      metadata: expect.objectContaining({ buildingId: demo!.building.id, roomName: expect.stringMatching(/^P10[13]$/), period: DEMO_PERIOD }),
    });
    expect(await db.invoice.findFirst({ where: { contractId: demo!.p103.id, period: DEMO_PERIOD } })).toMatchObject({ status: 'PARTIAL', lastRemindedAt: at(9) });

    const digests = await db.notification.findMany({ where: { userId: demo!.owner.id, category: 'INVOICE_OVERDUE_DIGEST' } });
    expect(digests).toHaveLength(2);
    expect(digests[0]).toMatchObject({
      title: '3 phòng quá hạn đã được nhắc',
      body: expect.stringContaining('1 phòng chưa có tài khoản'),
      link: `/invoices?buildingId=${demo!.building.id}&period=${DEMO_PERIOD}&status=DUE`,
      metadata: { buildingId: demo!.building.id, period: DEMO_PERIOD, count: 3, missingAccountCount: 1, buildingName: demo!.building.name },
    });
  });

  it('mốc trước hạn và đúng hạn là hai mốc riêng, không khóa mất nhắc quá hạn ngày +1', async () => {
    expect(await run(at(3))).toMatchObject({ summary: { UPCOMING: 3 } });
    expect(await run(at(4))).toMatchObject({ summary: { reminded: 0 } });
    expect(await run(at(5))).toMatchObject({ summary: { DUE_TODAY: 3 } });
    expect(await run(at(6))).toMatchObject({ summary: { OVERDUE: 3 } });
  });

  it('hai lượt nhắc chạy đè nhau vẫn chỉ gửi một lần nhờ unique (invoiceId, stage, cycleBucket)', async () => {
    const outcomes = await Promise.all([run(at(6)), run(at(6)), run(at(6))]);
    expect(outcomes.reduce((sum, outcome) => sum + (outcome.status === 'COMPLETED' ? Number(outcome.summary.reminded) : 0), 0)).toBe(3);
    expect(await tenantNotices()).toHaveLength(2);
  });

  it('API thông báo lọc theo nhóm, tòa nhà, kỳ, chưa đọc và chỉ trả thông báo của chính người gọi', async () => {
    await run(at(6));
    const api = async (query: string, user: { id: number; role: 'LANDLORD' | 'TENANT' }) => {
      const response = await fetch(`${baseUrl}/notifications${query}`, { headers: { Authorization: `Bearer ${signToken(user)}` } });
      return { status: response.status, body: await response.json() };
    };
    const { owner, tenantUser, building, otherOwner } = demo!;
    expect((await api(`?group=OVERDUE&buildingId=${building.id}&period=${DEMO_PERIOD}`, owner)).body).toMatchObject({ total: 1, unreadCount: 1 });
    expect((await api(`?group=MAINTENANCE`, owner)).body).toMatchObject({ total: 0 });
    expect((await api('?group=OVERDUE&unread=1', tenantUser)).body).toMatchObject({ total: 2, items: [{ category: 'INVOICE_OVERDUE_REMINDER' }, {}] });
    expect((await api(`?buildingId=${building.id}`, otherOwner)).body).toMatchObject({ total: 0, items: [] });
    expect((await api('?group=ALL', owner)).status).toBe(400);
  });
});
