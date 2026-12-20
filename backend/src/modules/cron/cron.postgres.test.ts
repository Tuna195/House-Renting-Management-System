import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvoiceDemo, deleteInvoiceDemo, DEMO_PERIOD, type InvoiceDemo } from '../../../prisma/invoice-demo-fixture';

const testUrl = process.env.INVOICE_TEST_DATABASE_URL;
const CRON_SECRET = 'cron-integration-test-secret-0123456789abcdef';
// Ngày 2/11 giờ VN → kỳ 2026-10 của bộ dữ liệu demo.
const NOV_2 = new Date('2026-11-02T01:00:00+07:00');

describe.skipIf(!testUrl)('Cron tạo nháp với PostgreSQL thật (Đặc tả 01)', () => {
  let db: PrismaClient;
  let demo: InvoiceDemo | undefined;
  let server: Server;
  let baseUrl: string;
  let signToken: typeof import('../../middlewares/auth').signToken;
  let cron: typeof import('./cron.service');
  let invoices: typeof import('../invoices/invoices.service');
  let signCronRequest: typeof import('./cron-signature').signCronRequest;

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testUrl);
    vi.stubEnv('JWT_SECRET', 'cron-integration-test-secret');
    vi.stubEnv('CRON_SECRET', CRON_SECRET);
    const { app } = await import('../../app.js');
    ({ prisma: db } = await import('../../lib/prisma.js'));
    ({ signToken } = await import('../../middlewares/auth.js'));
    ({ signCronRequest } = await import('./cron-signature.js'));
    cron = await import('./cron.service.js');
    invoices = await import('../invoices/invoices.service.js');
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Không lấy được cổng test');
    baseUrl = `http://127.0.0.1:${address.port}/api`;
  });

  beforeEach(async () => { demo = await createInvoiceDemo(db); });
  afterEach(async () => {
    if (demo) {
      await db.cronJobRun.deleteMany({ where: { ownerId: { in: [demo.owner.id, demo.otherOwner.id] } } });
      await deleteInvoiceDemo(db, demo);
    }
    demo = undefined;
  });
  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  /** Thêm n phòng đủ điều kiện (hợp đồng đủ tháng + chỉ số) vào tòa demo. */
  async function addReadyRooms(n: number) {
    const { building, owner } = demo!;
    for (let i = 0; i < n; i++) {
      const room = await db.room.create({ data: { buildingId: building.id, name: `R${i}`, baseRent: 2_000_000 } });
      await db.contract.create({ data: { roomId: room.id, rentPrice: 2_000_000, startDate: new Date('2026-09-01T00:00:00+07:00') } });
      await db.meterReading.create({ data: {
        roomId: room.id, period: DEMO_PERIOD, recordedById: owner.id, electricStart: 0, electricEnd: 10, waterStart: 0, waterEnd: 1,
      } });
    }
  }

  const invoiceScope = () => ({ period: DEMO_PERIOD, status: { not: 'CANCELLED' as const }, contract: { room: { buildingId: demo!.building.id } } });

  it('previousPeriod và vietnamDate theo lịch Việt Nam', () => {
    expect(cron.previousPeriod(new Date('2026-12-01T00:30:00+07:00'))).toBe('2026-11');
    expect(cron.previousPeriod(new Date('2026-01-03T01:00:00+07:00'))).toBe('2025-12');
    // 30/11 23:30 UTC đã là 1/12 giờ VN.
    expect(cron.vietnamDate(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
  });

  it('T1: 6 luồng tạo nháp đồng thời trên 61 phòng không sinh hóa đơn trùng và không có hóa đơn thiếu dòng khoản', async () => {
    await addReadyRooms(60);
    const runs = await Promise.all(Array.from({ length: 6 }, () =>
      invoices.generateInvoices(demo!.owner.id, { scope: 'BUILDING', buildingId: demo!.building.id, period: DEMO_PERIOD })));
    expect(runs.reduce((sum, run) => sum + run.created, 0)).toBe(61);
    const created = await db.invoice.findMany({ where: { ...invoiceScope(), id: { not: demo!.existing.id } }, select: { contractId: true, _count: { select: { items: true } } } });
    expect(created).toHaveLength(61);
    expect(new Set(created.map(({ contractId }) => contractId)).size).toBe(61);
    expect(created.every(({ _count }) => _count.items > 0)).toBe(true);
  });

  it('chạy lặp 5 ngày cho cùng kỳ: ngày sau chỉ tạo bù phòng mới nhập chỉ số, phòng cũ ALREADY_EXISTS', async () => {
    const { owner, p103 } = demo!;
    const day = (d: number) => new Date(`2026-11-0${d}T01:00:00+07:00`);
    const first = await cron.runWithLease('generate-drafts', `t-${randomUUID()}`, 'SCHEDULED', { now: day(1), ownerId: owner.id }, cron.generateDraftsJob);
    expect(first).toMatchObject({ status: 'COMPLETED', summary: { period: DEMO_PERIOD, created: 1 } });
    // Ngày 2 chủ nhà mới nhập chỉ số P103.
    await db.meterReading.create({ data: {
      roomId: p103.roomId, period: DEMO_PERIOD, recordedById: owner.id, electricStart: 0, electricEnd: 5, waterStart: 0, waterEnd: 1,
    } });
    for (const d of [2, 3, 4, 5]) {
      const outcome = await cron.runWithLease('generate-drafts', `t-${randomUUID()}`, 'SCHEDULED', { now: day(d), ownerId: owner.id }, cron.generateDraftsJob);
      expect(outcome).toMatchObject({ status: 'COMPLETED', summary: { created: d === 2 ? 1 : 0 } });
    }
    // Chủ nhà nhận một thông báo gom cho mỗi lượt có tạo nháp mới.
    const digests = await db.notification.findMany({ where: { userId: owner.id, category: 'INVOICE_DRAFT_DIGEST' } });
    expect(digests).toHaveLength(2);
    expect(digests[0]).toMatchObject({
      title: 'Đã tạo 1 hóa đơn nháp', link: `/invoices?buildingId=${demo!.building.id}&period=${DEMO_PERIOD}&status=DRAFT`,
      metadata: { buildingId: demo!.building.id, period: DEMO_PERIOD, count: 1 },
    });
    const all = await db.invoice.groupBy({ by: ['contractId'], where: invoiceScope(), _count: true });
    expect(all.every(({ _count }) => _count === 1)).toBe(true);
    expect(all).toHaveLength(3);
  });

  it('lease: lượt trùng khóa bị bỏ qua, lượt FAILED và RUNNING quá hạn được giành lại, tiến trình cũ mất lease thì dừng', async () => {
    const runKey = `lease-${randomUUID()}`;
    const ownerId = demo!.owner.id;
    const [a, b] = await Promise.all([
      cron.acquireLease('test-job', runKey, 'SCHEDULED', ownerId),
      cron.acquireLease('test-job', runKey, 'SCHEDULED', ownerId),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const winner = (a ?? b)!;
    expect(await cron.acquireLease('test-job', runKey, 'SCHEDULED', ownerId)).toBeNull();

    // Giả lập worker chết: lease hết hạn → lượt sau giành lại, worker cũ heartbeat thì mất quyền.
    await db.cronJobRun.update({ where: { id: winner.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    const takeover = await cron.acquireLease('test-job', runKey, 'SCHEDULED', ownerId);
    expect(takeover?.id).toBe(winner.id);
    await expect(cron.renewLease(winner)).rejects.toBeInstanceOf(cron.LeaseLostError);
    await cron.renewLease(takeover!);
    expect(await db.cronJobRun.findUnique({ where: { id: winner.id } })).toMatchObject({ attempts: 2, status: 'RUNNING' });

    const failed = await cron.runWithLease('test-job', `f-${runKey}`, 'SCHEDULED', { now: new Date(), ownerId }, async () => { throw new Error('hỏng giữa chừng'); });
    expect(failed).toMatchObject({ status: 'FAILED', error: 'hỏng giữa chừng' });
    const retried = await cron.runWithLease('test-job', `f-${runKey}`, 'SCHEDULED', { now: new Date(), ownerId }, async () => ({ ok: true }));
    expect(retried).toMatchObject({ status: 'COMPLETED' });
    expect(await cron.runWithLease('test-job', `f-${runKey}`, 'SCHEDULED', { now: new Date(), ownerId }, async () => ({}))).toMatchObject({ status: 'SKIPPED' });
  });

  it('lỗi một tòa ghi FAILED, giữ kết quả từng tòa và cho phép thử lại cùng khóa', async () => {
    const { owner, building, p101 } = demo!;
    const runKey = `partial-${randomUUID()}`;
    const context = { ownerId: owner.id, now: NOV_2 };
    const generate = vi.spyOn(invoices, 'generateInvoices').mockRejectedValueOnce(new Error('Tòa nhà tạm thời không đọc được'));
    try {
      const first = await cron.runWithLease('generate-drafts', runKey, 'SCHEDULED', context, cron.generateDraftsJob);
      expect(first.status).toBe('FAILED');
      expect(await db.cronJobRun.findFirstOrThrow({ where: { runKey } })).toMatchObject({
        status: 'FAILED',
        summary: { failedBuildings: [expect.objectContaining({ buildingId: building.id })] },
      });
    } finally {
      generate.mockRestore();
    }
    const retry = await cron.runWithLease('generate-drafts', runKey, 'SCHEDULED', context, cron.generateDraftsJob);
    expect(retry).toMatchObject({ status: 'COMPLETED', summary: { created: 1 } });
    expect(await db.invoice.count({ where: { contractId: p101.id, period: DEMO_PERIOD } })).toBe(1);
  });

  it('T2: sửa chỉ số đúng lúc đang tạo nháp thì hóa đơn dùng chỉ số đã lưu cuối cùng', async () => {
    const { owner, building, p101 } = demo!;
    let generation!: ReturnType<typeof invoices.generateInvoices>;
    await db.$transaction(async (tx) => {
      // Giao dịch sửa chỉ số đang mở: luồng tạo nháp đọc số cũ ở bước kiểm tra rồi phải chờ khóa.
      await tx.meterReading.update({ where: { roomId_period: { roomId: p101.roomId, period: DEMO_PERIOD } }, data: { electricEnd: 400 } });
      generation = invoices.generateInvoices(owner.id, { scope: 'BUILDING', buildingId: building.id, period: DEMO_PERIOD });
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(await generation).toMatchObject({ created: 1 });
    const invoice = await db.invoice.findFirst({ where: { contractId: p101.id, period: DEMO_PERIOD }, include: { items: true } });
    const electricity = invoice!.items.find(({ type }) => type === 'ELECTRICITY');
    expect(electricity?.description).toContain('400');
    expect(electricity?.description).toContain('280');
  });

  it('Chạy ngay: ép theo chủ nhà đăng nhập, chặn bấm liên tục, chủ nhà khác không chạm dữ liệu', async () => {
    const { owner, otherOwner } = demo!;
    const runNow = (user: { id: number; role: 'LANDLORD' | 'TENANT' }, body: object = { now: NOV_2.toISOString() }) => fetch(`${baseUrl}/invoices/cron/run-now`, {
      method: 'POST', headers: { Authorization: `Bearer ${signToken(user)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const other = await runNow(otherOwner);
    expect(other.status).toBe(200);
    expect(await other.json()).toMatchObject({ status: 'COMPLETED', summary: { created: 0, buildings: 1 } });
    expect(await db.invoice.count({ where: { ...invoiceScope(), id: { not: demo!.existing.id } } })).toBe(0);

    const mine = await runNow(owner);
    expect(await mine.json()).toMatchObject({ status: 'COMPLETED', summary: { period: DEMO_PERIOD, created: 1, buildings: 2 } });
    expect((await runNow(owner)).status).toBe(429);
    // ownerId gửi lên bị chặn bởi schema strict.
    expect((await runNow(otherOwner, { ownerId: owner.id })).status).toBe(400);
    expect((await runNow(demo!.tenantUser)).status).toBe(403);

    const history = await fetch(`${baseUrl}/invoices/cron/runs`, { headers: { Authorization: `Bearer ${signToken(otherOwner)}` } });
    const runs = await history.json() as { trigger: string; summary: unknown }[];
    expect(runs.filter(({ trigger }) => trigger === 'MANUAL')).toHaveLength(1);
  });

  it('endpoint nội bộ: từ chối thiếu chữ ký, chữ ký sai, gói tin cũ và JWT chủ nhà; chấp nhận chữ ký đúng', async () => {
    const url = `${baseUrl}/internal/cron/generate-drafts`;
    // Kỳ 2029-12 không có dữ liệu nên lượt chạy toàn hệ thống không chạm bộ test khác đang chạy song song.
    const body = JSON.stringify({ now: '2030-01-02T01:00:00+07:00' });
    const post = (headers: Record<string, string>) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
    const now = String(Math.floor(Date.now() / 1000));
    const old = String(Math.floor(Date.now() / 1000) - 6 * 60);

    expect((await post({})).status).toBe(401);
    expect((await post({ Authorization: `Bearer ${signToken(demo!.owner)}` })).status).toBe(401);
    expect((await post({ 'X-Cron-Timestamp': now, 'X-Cron-Signature': signCronRequest('sai-khoa'.padEnd(40, 'x'), now, body) })).status).toBe(403);
    expect((await post({ 'X-Cron-Timestamp': old, 'X-Cron-Signature': signCronRequest(CRON_SECRET, old, body) })).status).toBe(401);
    // Chữ ký đúng nhưng body bị sửa.
    expect((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cron-Timestamp': now, 'X-Cron-Signature': signCronRequest(CRON_SECRET, now, body) }, body: body.replace('02', '03') })).status).toBe(403);

    const ok = await post({ 'X-Cron-Timestamp': now, 'X-Cron-Signature': signCronRequest(CRON_SECRET, now, body) });
    expect(ok.status).toBe(200);
    const outcome = await ok.json() as { status: string; runId?: number };
    expect(['COMPLETED', 'SKIPPED']).toContain(outcome.status);
    if (outcome.runId) await db.cronJobRun.delete({ where: { id: outcome.runId } });
  });
});
