import type { PrismaClient } from '@prisma/client';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvoiceDemo, deleteInvoiceDemo, DEMO_PASSWORD, DEMO_PERIOD, type InvoiceDemo } from '../../../prisma/invoice-demo-fixture';

const testUrl = process.env.INVOICE_TEST_DATABASE_URL;
type User = { id: number; role: 'LANDLORD' | 'TENANT' };
const CCCD = '001201012345';

describe.skipIf(!testUrl)('Bảo vệ dữ liệu cá nhân với PostgreSQL thật (Đặc tả 05)', () => {
  let db: PrismaClient;
  let demo: InvoiceDemo | undefined;
  let server: Server;
  let baseUrl: string;
  let signToken: typeof import('../../middlewares/auth').signToken;
  let invoices: typeof import('../invoices/invoices.service');
  let integrity: typeof import('../invoices/invoice-integrity');
  let notifications: typeof import('../notifications/notifications.service');
  let delivery: typeof import('../notifications/delivery');
  let retention: typeof import('../cron/retention.job');

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testUrl);
    vi.stubEnv('JWT_SECRET', 'personal-data-integration-secret');
    const { app } = await import('../../app.js');
    ({ prisma: db } = await import('../../lib/prisma.js'));
    ({ signToken } = await import('../../middlewares/auth.js'));
    invoices = await import('../invoices/invoices.service.js');
    integrity = await import('../invoices/invoice-integrity.js');
    notifications = await import('../notifications/notifications.service.js');
    delivery = await import('../notifications/delivery.js');
    retention = await import('../cron/retention.job.js');
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Không lấy được cổng test');
    baseUrl = `http://127.0.0.1:${address.port}/api`;
  });
  beforeEach(async () => { demo = await createInvoiceDemo(db); });
  afterEach(async () => {
    delivery.registerSender('WEB_PUSH', null);
    if (demo) await deleteInvoiceDemo(db, demo);
    demo = undefined;
  });
  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  const call = async (method: string, path: string, user: User | null, body?: object) => {
    const response = await fetch(baseUrl + path, {
      method,
      headers: { ...(user && { Authorization: `Bearer ${signToken(user)}` }), 'Content-Type': 'application/json', 'User-Agent': 'hrms-test/1.0' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };

  it('C2 + C3: CCCD mã hóa tại DB, xem đầy đủ ghi log; ẩn danh khách hết hợp đồng giữ nguyên hóa đơn và doanh thu', async () => {
    const { owner, otherOwner, tenant, tenantUser, building, p101 } = demo!;
    expect((await call('PATCH', `/tenants/${tenant.id}`, owner, { idNumber: CCCD, email: 'an@example.test', hometown: 'Huế' })).body)
      .toMatchObject({ idNumberMasked: '********2345' });
    const [raw] = await db.$queryRaw<{ idNumber: string }[]>`SELECT "idNumber" FROM "Tenant" WHERE id = ${tenant.id}`;
    expect(raw.idNumber).toMatch(/^enc:v1:/);
    expect(raw.idNumber).not.toContain('012345');
    const listed = (await call('GET', '/tenants', owner)).body.find((row: { id: number }) => row.id === tenant.id);
    expect(listed).toMatchObject({ idNumberMasked: '********2345' });
    expect(listed).not.toHaveProperty('idNumber');
    expect(listed).not.toHaveProperty('idNumberHash');

    expect((await call('POST', `/tenants/${tenant.id}/id-number/reveal`, otherOwner)).status).toBe(404);
    expect((await call('POST', `/tenants/${tenant.id}/id-number/reveal`, owner)).body).toEqual({ idNumber: CCCD });
    expect(await db.piiAccessLog.findMany({ where: { tenantId: tenant.id } }))
      .toEqual([expect.objectContaining({ actorId: owner.id, field: 'idNumber', userAgent: 'hrms-test/1.0' })]);

    expect((await call('POST', '/invoices/generate', owner, { buildingId: building.id, period: DEMO_PERIOD })).status).toBe(201);
    const invoice = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD } });
    expect((await call('POST', `/invoices/${invoice.id}/issue`, owner, {})).status).toBe(200);
    const unpaid = await call('POST', `/tenants/${tenant.id}/anonymize`, owner);
    expect(unpaid).toMatchObject({ status: 409, body: { message: expect.stringContaining('chưa thanh toán') } });

    // Webhook ngân hàng: thông tin người chuyển bị che trước khi lưu.
    await invoices.applyPayment({
      invoiceId: invoice.id, amount: invoice.totalAmount, method: 'VIETQR', transactionRef: `FT-${invoice.id}`,
      rawPayload: { amount: invoice.totalAmount, content: invoice.paymentCode, accountNumber: '0123456789012', accountName: 'NGUYEN AN' },
    });
    const [payment] = await db.$queryRaw<{ rawPayload: string }[]>`SELECT "rawPayload"::text FROM "Payment" WHERE "invoiceId" = ${invoice.id}`;
    expect(payment.rawPayload).not.toMatch(/0123456789012|NGUYEN AN/);
    expect(payment.rawPayload).toContain(invoice.paymentCode);

    const revenue = () => db.payment.aggregate({ where: { invoice: { contract: { room: { buildingId: building.id } } } }, _sum: { amount: true } });
    const revenueBefore = await revenue();
    const before = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id }, include: { items: true } });

    expect((await call('PATCH', `/tenants/${tenant.id}`, owner, { fullName: 'Tên mới sau khi phát hành' })).status).toBe(200);
    expect((await call('POST', `/tenants/${tenant.id}/anonymize`, otherOwner)).status).toBe(404);
    const anonymized = await call('POST', `/tenants/${tenant.id}/anonymize`, owner);
    expect(anonymized.body).toMatchObject({
      fullName: `Khách đã ẩn danh #T${tenant.id}`, phone: '', email: null, idNumberMasked: null, hometown: null, userId: null,
      anonymizedAt: expect.any(String),
    });
    expect(await db.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).toMatchObject({ idNumber: null, idNumberHash: null });
    expect(await db.user.findUniqueOrThrow({ where: { id: tenantUser.id } }))
      .toMatchObject({ email: `anonymized-${tenantUser.id}@anonymized.invalid`, fullName: `Khách đã ẩn danh #T${tenant.id}`, phone: null });

    const after = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id }, include: { items: true } });
    expect(after.totalAmount).toBe(before.totalAmount);
    expect(after.items).toEqual(before.items);
    expect(after.issuedSnapshot).toMatchObject({ party: { primaryTenantName: `Khách đã ẩn danh #T${tenant.id}` } });
    expect(await integrity.verifyInvoiceIntegrity(invoice.id)).toEqual({ status: 'VALID', mismatches: [] });
    expect(await revenue()).toEqual(revenueBefore);
    // Token cũ còn hạn cũng không xem được hóa đơn; mật khẩu cũ không đăng nhập được.
    expect((await call('GET', '/portal/invoices', tenantUser)).body).toEqual([]);
    expect((await call('POST', '/auth/login', null, { email: tenantUser.email, password: DEMO_PASSWORD })).status).toBe(401);
    expect((await call('POST', `/tenants/${tenant.id}/anonymize`, owner)).status).toBe(409);
  });

  it('ẩn tên cũ trong bản niêm phong chưa có ID khi khách vẫn là người đại diện', async () => {
    const { owner, tenant, building, p101 } = demo!;
    await invoices.generateInvoices(owner.id, { scope: 'BUILDING', buildingId: building.id, period: DEMO_PERIOD });
    const invoice = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD } });
    await invoices.issueInvoice(owner.id, invoice.id);
    await db.$executeRaw`UPDATE "Invoice" SET "issuedSnapshot" = "issuedSnapshot" #- '{party,primaryTenantId}' WHERE id = ${invoice.id}`;
    await invoices.applyPayment({ invoiceId: invoice.id, ownerId: owner.id, method: 'CASH', amount: invoice.totalAmount });
    expect((await call('PATCH', `/tenants/${tenant.id}`, owner, { fullName: 'Tên mới của khách' })).status).toBe(200);
    expect((await call('POST', `/tenants/${tenant.id}/anonymize`, owner)).status).toBe(200);
    expect(await invoices.getInvoice(owner.id, invoice.id)).toMatchObject({
      primaryTenant: { fullName: `Khách đã ẩn danh #T${tenant.id}` },
      integrity: { status: 'VALID' },
    });
  });

  it('C4: rút đồng ý Web Push thì không xếp hàng tin mới và hủy tin đang chờ; trong app vẫn nhận', async () => {
    const { tenantUser } = demo!;
    delivery.registerSender('WEB_PUSH', async () => undefined);
    const remind = async (key: string) => notifications.notifyBatch([{
      userId: tenantUser.id, data: { title: 'Hóa đơn quá hạn 1 ngày', body: 'x', category: 'INVOICE_OVERDUE_REMINDER', dedupeKey: `c4:${tenantUser.id}:${key}` },
    }]);
    const deliveries = () => db.notificationDelivery.groupBy({ by: ['status'], where: { userId: tenantUser.id }, _count: true });

    expect((await call('GET', '/notifications/consents', tenantUser)).body)
      .toEqual([expect.objectContaining({ purpose: 'WEB_PUSH_REMINDER', granted: false }), expect.objectContaining({ purpose: 'EMAIL_REMINDER', granted: false })]);
    expect(await remind('a')).toBe(1);
    expect(await deliveries()).toEqual([]);

    expect((await call('PUT', '/notifications/consents', tenantUser, { purpose: 'WEB_PUSH_REMINDER', granted: true })).body[0])
      .toMatchObject({ purpose: 'WEB_PUSH_REMINDER', granted: true, policyVersion: notifications.PRIVACY_POLICY_VERSION });
    await remind('b');
    expect(await deliveries()).toEqual([{ status: 'PENDING', _count: 1 }]);

    await call('PUT', '/notifications/consents', tenantUser, { purpose: 'WEB_PUSH_REMINDER', granted: false });
    await remind('c');
    expect(await deliveries()).toEqual([{ status: 'DEAD', _count: 1 }]);
    expect(await db.notification.count({ where: { userId: tenantUser.id } })).toBe(3);
    expect(await db.userConsent.count({ where: { userId: tenantUser.id } })).toBe(2);
    await db.notification.deleteMany({ where: { userId: tenantUser.id } });
  });

  it('C5: đăng nhập đúng/sai và đăng xuất ghi IP, thiết bị vào AuthAuditLog', async () => {
    const { tenantUser } = demo!;
    expect((await call('POST', '/auth/login', null, { email: tenantUser.email, password: 'sai-mat-khau' })).status).toBe(401);
    expect((await call('POST', '/auth/login', null, { email: tenantUser.email, password: DEMO_PASSWORD })).status).toBe(200);
    expect((await call('POST', '/auth/logout', tenantUser)).status).toBe(204);
    const logs = await db.authAuditLog.findMany({ where: { userId: tenantUser.id }, orderBy: { id: 'asc' } });
    expect(logs.map(({ eventType }) => eventType)).toEqual(['LOGIN_FAILED', 'LOGIN_SUCCESS', 'LOGOUT']);
    expect(logs.every(({ ipAddress, userAgent }) => ipAddress?.includes('127.0.0.1') && userAgent === 'hrms-test/1.0')).toBe(true);
    await db.authAuditLog.deleteMany({ where: { userId: tenantUser.id } });
  });

  it('C5: bật REQUIRE_VN_DATA_RESIDENCY thì chặn khởi động khi DB nằm ngoài Việt Nam; bản demo không chặn', () => {
    const tsx = createRequire(resolve('package.json')).resolve('tsx/cli');
    const run = (extra: Record<string, string>, code = "import('./src/config/env.ts')") => spawnSync(process.execPath, [tsx, '-e', code], {
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(32), ...extra },
    });
    const neon = { DATABASE_URL: 'postgresql://u:p@ep-x.ap-southeast-1.aws.neon.tech/db' };
    // Bản demo quên đặt khóa riêng: vẫn chạy, cảnh báo trong log, khóa dẫn xuất từ JWT_SECRET mã hóa/giải mã được.
    const demoRun = run(neon, "import('./src/lib/pii-crypto.ts').then(({ encryptPii, decryptPii }) => process.stdout.write(decryptPii(encryptPii('079203001234'))))");
    expect(demoRun.status).toBe(0);
    expect(demoRun.stdout).toBe('079203001234');
    expect(demoRun.stderr).toMatch(/cảnh báo bảo mật/);
    const withKeys = run({ ...neon, INVOICE_INTEGRITY_SECRET: 'y'.repeat(32), PII_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') });
    expect(withKeys.status).toBe(0);
    expect(withKeys.stderr).not.toMatch(/cảnh báo bảo mật/);

    const outside = run({ ...neon, REQUIRE_VN_DATA_RESIDENCY: 'true', DATA_REGION: 'SG', DB_HOST_ALLOWLIST: 'db.fptcloud.vn' });
    expect(outside.status).toBe(1);
    expect(outside.stderr).toMatch(/DATA_REGION=VN/);
    expect(outside.stderr).toMatch(/không nằm trong DB_HOST_ALLOWLIST/);
    expect(run({ DATABASE_URL: 'postgresql://u:p@db.fptcloud.vn/db', REQUIRE_VN_DATA_RESIDENCY: 'true', DATA_REGION: 'VN', DB_HOST_ALLOWLIST: 'db.fptcloud.vn' }).status).toBe(0);
  });

  it('Retention: chạy thử chỉ đếm; chạy thật xóa thông báo đã đọc quá 180 ngày, giữ thông báo chưa đọc và mới', async () => {
    const { tenantUser } = demo!;
    const now = new Date();
    const old = new Date(now.getTime() - 200 * 86_400_000);
    const [oldRead, oldUnread, recentRead] = await Promise.all([
      db.notification.create({ data: { userId: tenantUser.id, title: 'cũ đã đọc', body: 'x', readAt: old, createdAt: old } }),
      db.notification.create({ data: { userId: tenantUser.id, title: 'cũ chưa đọc', body: 'x', createdAt: old } }),
      db.notification.create({ data: { userId: tenantUser.id, title: 'mới đã đọc', body: 'x', readAt: now } }),
    ]);
    const ctx = { now, ownerId: null, runId: 0, heartbeat: async () => undefined };
    const dry = await retention.retentionJob(ctx, true);
    expect(dry).toMatchObject({ dryRun: true, 'Notification (đã đọc)': expect.any(Number) });
    expect((dry as Record<string, number>)['Notification (đã đọc)']).toBeGreaterThanOrEqual(1);
    expect(await db.notification.count({ where: { id: oldRead.id } })).toBe(1);

    await retention.retentionJob(ctx, false);
    expect((await db.notification.findMany({ where: { userId: tenantUser.id }, select: { id: true } })).map(({ id }) => id).sort())
      .toEqual([oldUnread.id, recentRead.id].sort());
    await expect(retention.retentionJob({ ...ctx, ownerId: 1 }, true)).rejects.toThrow();
    await db.notification.deleteMany({ where: { userId: tenantUser.id } });
  });
});
