import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvoiceDemo, deleteInvoiceDemo, DEMO_PERIOD, type InvoiceDemo } from '../../../prisma/invoice-demo-fixture';

const testUrl = process.env.INVOICE_TEST_DATABASE_URL;
const sePaySecret = 'local-integration-webhook-test-secret';
type User = { id: number; role: 'LANDLORD' | 'TENANT' };

describe.skipIf(!testUrl)('Toàn vẹn hóa đơn, nhật ký kiểm toán và phân quyền với PostgreSQL thật (Đặc tả 03)', () => {
  let db: PrismaClient;
  let demo: InvoiceDemo | undefined;
  let server: Server;
  let baseUrl: string;
  let signToken: typeof import('../../middlewares/auth').signToken;
  let integrity: typeof import('./invoice-integrity');
  let service: typeof import('./invoices.service');
  let audit: typeof import('./invoice-audit');
  const extraUsers: number[] = [];

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testUrl);
    vi.stubEnv('JWT_SECRET', 'integrity-integration-test-secret');
    vi.stubEnv('VIETQR_MODE', 'demo');
    vi.stubEnv('VIETQR_DEMO_ACCOUNTS', '970436:0123456789,970422:0987654321');
    vi.stubEnv('SEPAY_WEBHOOK_SECRET', sePaySecret);
    const { app } = await import('../../app.js');
    ({ prisma: db } = await import('../../lib/prisma.js'));
    ({ signToken } = await import('../../middlewares/auth.js'));
    integrity = await import('./invoice-integrity.js');
    service = await import('./invoices.service.js');
    audit = await import('./invoice-audit.js');
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Không lấy được cổng test');
    baseUrl = `http://127.0.0.1:${address.port}/api`;
  });
  beforeEach(async () => { demo = await createInvoiceDemo(db); });
  afterEach(async () => {
    // Khách thêm trong test thuộc chủ nhà demo: gỡ trước để xóa được chủ nhà.
    await db.contractTenant.deleteMany({ where: { tenant: { userId: { in: extraUsers } } } });
    await db.tenant.deleteMany({ where: { userId: { in: extraUsers } } });
    await db.user.deleteMany({ where: { id: { in: extraUsers.splice(0) } } });
    if (demo) await deleteInvoiceDemo(db, demo);
    demo = undefined;
  });
  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  const call = async (path: string, user: User, body?: object) => {
    const response = await fetch(baseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${signToken(user)}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const draftOfP101 = async () => {
    expect((await call('/invoices/generate', demo!.owner, { buildingId: demo!.building.id, period: DEMO_PERIOD })).status).toBe(201);
    return (await db.invoice.findFirstOrThrow({ where: { contractId: demo!.p101.id, period: DEMO_PERIOD } })).id;
  };

  it('đối soát SePay sau khi kiểm chữ ký và tài khoản nhận, chỉ cộng tiền một lần', async () => {
    const { building, owner, otherOwner, tenantUser } = demo!;
    await db.building.update({ where: { id: building.id }, data: {
      bankBin: '970436', bankAccountNo: '0123456789', bankAccountName: 'TAI KHOAN DEMO',
    } });
    const invoiceId = await draftOfP101();
    await call(`/invoices/${invoiceId}/issue`, owner, {});
    const invoice = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const paidTime = new Date(Date.now() + 7000);
    const transferredAt = new Date(paidTime.getTime() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    const id = randomInt(1, 2_000_000_000);
    const transaction = { id, gateway: 'Vietcombank', accountNumber: '0123456789', code: null,
      content: `Thanh toán ${invoice.paymentCode}`, transferType: 'in', transferAmount: invoice.totalAmount,
      transactionDate: transferredAt };
    const send = (overrides = {}, valid = true, age = 0) => {
      const body = JSON.stringify({ ...transaction, ...overrides }, null, 2);
      const stamp = String(Math.floor(Date.now() / 1000) - age);
      const digest = createHmac('sha256', sePaySecret).update(`${stamp}.${body}`).digest('hex');
      return fetch(baseUrl + '/payments/webhook', { method: 'POST', body, headers: {
        'Content-Type': 'application/json', 'X-SePay-Timestamp': stamp,
        'X-SePay-Signature': `sha256=${valid ? digest : '0'.repeat(64)}`,
      } });
    };
    expect((await send({}, false)).status).toBe(401);
    expect((await send({}, true, 600)).status).toBe(401);
    expect(await (await send({ id: id + 1, accountNumber: '0123456790' })).json())
      .toEqual({ success: true, result: 'RECEIVER_OR_INVOICE_MISMATCH' });
    expect(await (await send({ id: id + 2, gateway: 'BIDV' })).json())
      .toEqual({ success: true, result: 'RECEIVER_OR_INVOICE_MISMATCH' });
    const outcomes = await Promise.all([send(), send()]);
    const statuses = await Promise.all(outcomes.map(async (response) => (await response.json()).result));
    expect(statuses.sort()).toEqual(['APPLIED', 'DUPLICATE']);
    expect(await db.payment.count({ where: { invoiceId } })).toBe(1);
    expect((await call(`/portal/invoices/${invoiceId}`, tenantUser)).body).toMatchObject({ status: 'PAID', paidAmount: invoice.totalAmount });
    const exported = await call(`/invoices/export?period=${DEMO_PERIOD}&q=P101`, owner);
    expect(exported.body).toEqual([expect.objectContaining({ id: invoiceId, status: 'PAID' })]);
    expect((await call(`/invoices/export?period=${DEMO_PERIOD}&buildingId=${building.id}`, otherOwner)).status).toBe(404);
    const revenue = await call(`/dashboard/revenue?buildingId=${building.id}`, owner);
    expect(revenue.body).toHaveLength(6);
    expect(revenue.body).toContainEqual({ period: transferredAt.slice(0, 7), amount: invoice.totalAmount });
    expect((await call('/dashboard/revenue', otherOwner)).body.every(({ amount }: { amount: number }) => amount === 0)).toBe(true);

    expect(await (await send({ id: id + 3, content: 'Thanh toán tiền phòng', transferAmount: 17_000 })).json())
      .toEqual({ success: true, result: 'NO_PAYMENT_CODE' });
    const inbox = await call('/invoices/webhook-events', owner);
    expect(inbox.body).toEqual([expect.objectContaining({ reason: 'NO_PAYMENT_CODE', amount: 17_000 })]);
    expect((await call('/invoices/webhook-events', otherOwner)).body).toEqual([]);
    const remainingInvoiceId = demo!.existing.id;
    expect((await call(`/invoices/${remainingInvoiceId}/issue`, owner, {})).status).toBe(200);
    const matchPath = `/invoices/webhook-events/${inbox.body[0].id}/match`;
    expect((await call(matchPath, otherOwner, { invoiceId: remainingInvoiceId })).status).toBe(404);
    const match = await fetch(baseUrl + matchPath, {
      method: 'POST', headers: { Authorization: `Bearer ${signToken(owner)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceId: remainingInvoiceId }),
    });
    expect(match.status).toBe(204);
    expect((await call('/invoices/webhook-events', owner)).body).toEqual([]);
    expect(await db.invoice.findUnique({ where: { id: remainingInvoiceId } })).toMatchObject({ status: 'PARTIAL', paidAmount: 17_000 });
  });

  it('S3 + S4: phát hành niêm phong tên và số tiền; sửa DB trực tiếp bị phát hiện ở cả chủ nhà và khách', async () => {
    const { owner, tenantUser, building, p101 } = demo!;
    const id = await draftOfP101();
    // Khách không thấy nháp của chính phòng mình.
    expect((await call(`/portal/invoices/${id}`, tenantUser)).status).toBe(404);
    expect((await call(`/invoices/${id}`, owner)).body.integrity).toEqual({ status: 'NOT_SEALED', mismatches: [] });

    expect((await call(`/invoices/${id}/issue`, owner, {})).status).toBe(200);
    await db.room.update({ where: { id: p101.roomId }, data: { name: 'P101-VIP' } });
    await db.building.update({ where: { id: building.id }, data: { name: 'Tòa B', address: 'Địa chỉ mới' } });
    await db.tenant.update({ where: { id: demo!.tenant.id }, data: { fullName: 'Tên đổi sau' } });
    for (const [path, user] of [[`/invoices/${id}`, owner], [`/portal/invoices/${id}`, tenantUser]] as const) {
      const { body } = await call(path, user);
      expect(body).toMatchObject({
        room: { name: 'P101' }, building: { name: building.name, address: 'Địa chỉ demo' }, primaryTenant: { fullName: 'Nguyễn An' },
        integrity: { status: 'VALID', mismatches: [] },
      });
    }
    // Ghi nhận thanh toán không đụng phần đã niêm phong.
    expect((await call(`/invoices/${id}/payments`, owner, { amount: 1_000_000, method: 'CASH' })).status).toBe(201);
    expect(await integrity.verifyInvoiceIntegrity(id)).toEqual({ status: 'VALID', mismatches: [] });

    await db.$executeRaw`UPDATE "Invoice" SET "totalAmount" = "totalAmount" + 1000 WHERE id = ${id}`;
    expect((await call(`/invoices/${id}`, owner)).body.integrity).toEqual({ status: 'TAMPERED', mismatches: ['tổng tiền'] });
    expect((await call(`/portal/invoices/${id}`, tenantUser)).body.integrity.status).toBe('TAMPERED');
    await db.$executeRaw`UPDATE "Invoice" SET "totalAmount" = "totalAmount" - 1000 WHERE id = ${id}`;

    const item = await db.invoiceItem.findFirstOrThrow({ where: { invoiceId: id }, orderBy: { id: 'asc' } });
    await db.invoiceItem.update({ where: { id: item.id }, data: { amount: item.amount + 1000 } });
    expect(await integrity.verifyInvoiceIntegrity(id)).toEqual({ status: 'TAMPERED', mismatches: ['các khoản tiền'] });
    await db.invoiceItem.update({ where: { id: item.id }, data: { amount: item.amount } });

    // Sửa cả số tiền lẫn bản chụp mà không có khóa: HMAC không còn khớp.
    const { issuedSnapshot } = await db.invoice.findUniqueOrThrow({ where: { id }, select: { issuedSnapshot: true } });
    const forged = structuredClone(issuedSnapshot) as { sealed: { totalAmount: number } };
    forged.sealed.totalAmount += 1000;
    await db.invoice.update({ where: { id }, data: { issuedSnapshot: forged, totalAmount: forged.sealed.totalAmount } });
    expect(await integrity.verifyInvoiceIntegrity(id)).toEqual({ status: 'TAMPERED', mismatches: ['bản niêm phong'] });
  });

  it('C: nhật ký ghi đủ vòng đời với tác nhân, nối chuỗi băm, DB chặn sửa/xóa và phát hiện dòng bị xóa', async () => {
    const { owner } = demo!;
    const id = await draftOfP101();
    expect((await call(`/invoices/${id}/issue`, owner, {})).status).toBe(200);
    expect((await call(`/invoices/${id}/payments`, owner, { amount: 500_000, method: 'CASH' })).status).toBe(201);
    await service.applyPayment({ invoiceId: id, amount: 100_000, method: 'VIETQR', transactionRef: `FT-${randomUUID()}` });

    const logs = await db.invoiceAuditLog.findMany({ where: { invoiceId: id }, orderBy: { seq: 'asc' } });
    expect(logs.map(({ seq, action, actorType, actorId }) => [seq, action, actorType, actorId])).toEqual([
      [1, 'DRAFT_CREATED_MANUAL', 'LANDLORD', owner.id],
      [2, 'ISSUED', 'LANDLORD', owner.id],
      [3, 'PAYMENT_APPLIED', 'LANDLORD', owner.id],
      [4, 'PAYMENT_APPLIED', 'WEBHOOK', null],
    ]);
    expect(logs[1].prevLogHash).toBe(logs[0].logHash);
    expect(logs[1].payload).toMatchObject({ status: 'UNPAID', integrityHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await integrity.findBrokenAuditLink(id)).toBeNull();

    await expect(db.$executeRaw`UPDATE "InvoiceAuditLog" SET "actorId" = NULL WHERE id = ${logs[0].id}`).rejects.toThrow(/chỉ cho phép thêm/);
    await expect(db.$executeRaw`DELETE FROM "InvoiceAuditLog" WHERE id = ${logs[2].id}`).rejects.toThrow(/chỉ cho phép thêm/);

    // Người có quyền quản trị DB tắt trigger để xóa một dòng giữa: chuỗi báo đứt từ dòng 3.
    await db.$transaction([
      db.$executeRawUnsafe('ALTER TABLE "InvoiceAuditLog" DISABLE TRIGGER "InvoiceAuditLog_append_only"'),
      db.$executeRaw`DELETE FROM "InvoiceAuditLog" WHERE id = ${logs[2].id}`,
      db.$executeRawUnsafe('ALTER TABLE "InvoiceAuditLog" ENABLE TRIGGER "InvoiceAuditLog_append_only"'),
    ]);
    expect(await integrity.findBrokenAuditLink(id)).toBe(3);
    expect(await integrity.verifyInvoiceIntegrity(id)).toEqual({ status: 'TAMPERED', mismatches: ['nhật ký kiểm toán (từ dòng 3)'] });
  });

  it('nháp do cron tạo ghi tác nhân CRON; mã thanh toán không lộ contractId', async () => {
    const { owner, building, p101 } = demo!;
    await service.generateInvoices(owner.id, { scope: 'BUILDING', buildingId: building.id, period: DEMO_PERIOD }, audit.CRON_ACTOR);
    const invoice = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD } });
    expect(invoice.paymentCode).toMatch(/^HD2610[2-9A-HJKMNP-TV-Z]{7}$/);
    expect(await db.invoiceAuditLog.findFirst({ where: { invoiceId: invoice.id } }))
      .toMatchObject({ seq: 1, action: 'DRAFT_CREATED_CRON', actorType: 'CRON', actorId: null, prevLogHash: null });
  });

  it('S1 + S5: chủ nhà khác bị 404; khách cũ và khách mới cùng phòng chỉ thấy hóa đơn hợp đồng của mình', async () => {
    const { owner, otherOwner, tenantUser, p101 } = demo!;
    const newcomer = await db.user.create({ data: {
      email: `integrity-new-${randomUUID()}@example.test`, fullName: 'Khách mới', role: 'TENANT', passwordHash: bcrypt.hashSync('x', 4),
    } });
    extraUsers.push(newcomer.id);
    const tenantY = await db.tenant.create({ data: { ownerId: owner.id, userId: newcomer.id, fullName: 'Khách mới', phone: '0911111111' } });
    const contract2 = await db.contract.create({ data: {
      roomId: p101.roomId, rentPrice: 3_000_000, startDate: new Date('2026-11-01T00:00:00+07:00'),
      tenants: { create: { tenantId: tenantY.id, isPrimary: true } },
    } });
    const issue = (contractId: number, period: string) => db.invoice.create({ data: {
      contractId, period, status: 'UNPAID', issuedAt: new Date(), totalAmount: 1000,
      dueDate: new Date('2026-12-05T00:00:00+07:00'), paymentCode: `TEST-S5-${randomUUID()}`,
    } });
    const oldInvoice = await issue(p101.id, DEMO_PERIOD);
    const newInvoice = await issue(contract2.id, '2026-11');

    const ids = async (user: User) => (await call('/portal/invoices', user)).body.map(({ id }: { id: number }) => id);
    expect(await ids(tenantUser)).toEqual([oldInvoice.id]);
    expect(await ids(newcomer)).toEqual([newInvoice.id]);
    expect((await call(`/portal/invoices/${newInvoice.id}`, tenantUser)).status).toBe(404);
    expect((await call(`/portal/invoices/${oldInvoice.id}`, newcomer)).status).toBe(404);
    expect((await call(`/invoices/${oldInvoice.id}`, otherOwner)).status).toBe(404);
    expect((await call(`/invoices/${oldInvoice.id}/payments`, otherOwner, { amount: 1000, method: 'CASH' })).status).toBe(404);
    expect((await call(`/invoices/${oldInvoice.id}`, tenantUser)).status).toBe(403);
  });

  it('T2.1: niêm phong tài khoản nhận tiền lúc phát hành; đổi tài khoản và nối PAYMENT_INSTRUCTION_CHANGED vẫn VALID; sửa lén sealed.bankAccount bị TAMPERED', async () => {
    const { owner, tenantUser, building } = demo!;
    const oldBank = { bankBin: '970436', bankAccountNo: '0123456789', bankAccountName: 'NGUYEN VAN CHU' };
    const newBank = { bankBin: '970422', bankAccountNo: '0987654321', bankAccountName: 'NGUYEN VAN MOI' };
    await db.building.update({ where: { id: building.id }, data: oldBank });
    const id = await draftOfP101();
    expect((await call(`/invoices/${id}/issue`, owner, {})).status).toBe(200);

    await db.building.update({ where: { id: building.id }, data: newBank });
    expect(await integrity.verifyInvoiceIntegrity(id)).toEqual({ status: 'VALID', mismatches: [] });
    const snap = await db.invoice.findUniqueOrThrow({ where: { id }, select: { issuedSnapshot: true } });
    expect(integrity.extractSealedBankAccount(snap.issuedSnapshot)).toEqual(oldBank);

    await db.$transaction((tx) => audit.appendInvoiceAudit(tx, audit.landlordActor(owner.id), [{
      invoiceId: id,
      action: 'PAYMENT_INSTRUCTION_CHANGED',
      payload: { ...newBank, previousBankBin: oldBank.bankBin, previousAccountNoMasked: '012****789' },
    }]));
    expect(await integrity.verifyInvoiceIntegrity(id)).toEqual({ status: 'VALID', mismatches: [] });
    expect(await audit.findLatestPaymentInstruction(id)).toEqual(newBank);

    const forged = structuredClone(snap.issuedSnapshot) as { sealed: { bankAccount: { bankAccountNo: string } } };
    forged.sealed.bankAccount.bankAccountNo = '9999999999';
    await db.invoice.update({ where: { id }, data: { issuedSnapshot: forged } });
    expect(await integrity.verifyInvoiceIntegrity(id)).toEqual({ status: 'TAMPERED', mismatches: ['bản niêm phong'] });
    expect((await call(`/portal/invoices/${id}`, tenantUser)).body).toMatchObject({ qr: null, qrUnavailableReason: 'INTEGRITY_TAMPERED' });
  });

  it('gỡ tài khoản đã ngừng nhận thì thu hồi VietQR, thêm tài khoản mới khôi phục chỉ dẫn', async () => {
    const { owner, tenantUser, building } = demo!;
    const { updateBuilding } = await import('../buildings/buildings.service.js');
    const oldBank = { bankBin: '970436', bankAccountNo: '0123456789', bankAccountName: 'CHU NHA DEMO' };
    const newBank = { bankBin: '970422', bankAccountNo: '0987654321', bankAccountName: 'TAI KHOAN MOI' };
    await updateBuilding(owner.id, building.id, oldBank);
    const id = await draftOfP101();
    expect((await service.issueInvoice(owner.id, id)).qr?.accountNo).toBe(oldBank.bankAccountNo);

    await updateBuilding(owner.id, building.id, {
      bankBin: null, bankAccountNo: null, bankAccountName: null, oldAccountStillValid: false,
    });
    expect(await audit.findLatestPaymentInstruction(id)).toBeNull();
    expect((await call(`/portal/invoices/${id}`, tenantUser)).body).toMatchObject({
      qr: null, qrUnavailableReason: 'NO_BANK_ACCOUNT', integrity: { status: 'VALID' },
    });

    await updateBuilding(owner.id, building.id, newBank);
    expect((await call(`/portal/invoices/${id}`, tenantUser)).body).toMatchObject({
      qr: { accountNo: newBank.bankAccountNo }, integrity: { status: 'VALID' },
    });
  });
});
