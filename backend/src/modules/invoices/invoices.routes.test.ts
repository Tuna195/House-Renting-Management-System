import express from 'express';
import { beforeEach, expect, it, vi } from 'vitest';
import { signToken } from '../../middlewares/auth';
import { errorHandler } from '../../middlewares/error-handler';
import { createTestRequest } from '../../../test-utils/http-request';
import invoicesRoutes from './invoices.routes';
import { mockDraftBatch } from '../../../test-utils/draft-batch-mock';

const mockEnv = vi.hoisted(() => ({
  JWT_SECRET: 'invoice-route-local-test-secret',
  JWT_EXPIRES_IN: '1h',
  VIETQR_MODE: 'demo' as 'demo' | 'live',
  VIETQR_DEMO_ACCOUNTS: '970436:0123456789',
}));
vi.mock('../../config/env', () => ({ env: mockEnv }));

const db = vi.hoisted(() => ({
  building: { findFirst: vi.fn(), findMany: vi.fn() },
  invoice: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), aggregate: vi.fn(), groupBy: vi.fn(), createManyAndReturn: vi.fn() },
  invoiceItem: { createMany: vi.fn() },
  payment: { findUnique: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));
vi.mock('../notifications/notifications.service', () => ({ notifyBatch: vi.fn() }));
vi.mock('./invoice-audit', async (original) => {
  const { integrityMocks } = await import('../../../test-utils/integrity-mock');
  return {
    ...await original<object>(),
    appendInvoiceAudit: integrityMocks.appendInvoiceAudit,
    findLatestPaymentInstruction: integrityMocks.findLatestPaymentInstruction,
    listTransferReports: integrityMocks.listTransferReports,
  };
});
vi.mock('./invoice-integrity', async (original) => {
  const { integrityMocks } = await import('../../../test-utils/integrity-mock');
  return { ...await original<object>(), sealInvoices: integrityMocks.sealInvoices, verifyInvoiceIntegrity: integrityMocks.verifyInvoiceIntegrity };
});

const app = express();
app.use(express.json());
app.use('/api/invoices', invoicesRoutes);
app.use(errorHandler);
const request = createTestRequest(app);

const landlord = { Authorization: `Bearer ${signToken({ id: 22, role: 'LANDLORD' })}` };
const tenant = { Authorization: `Bearer ${signToken({ id: 23, role: 'TENANT' })}` };
const input = { buildingId: 1, period: '2026-10' };
const root = '/api/invoices';

function generate(body: object, path = '/generate') {
  return request(`${root}${path}`, {
    method: 'POST',
    headers: { ...landlord, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function expectNoPrismaCalls() {
  [
    db.building.findFirst, db.building.findMany,
    db.invoice.create, db.invoice.findFirst, db.invoice.findMany, db.invoice.updateMany, db.$transaction,
  ].forEach((method) => expect(method).not.toHaveBeenCalled());
}

beforeEach(() => vi.resetAllMocks());

it.each([
  { headers: {}, status: 401, code: 'UNAUTHENTICATED' },
  { headers: tenant, status: 403, code: 'FORBIDDEN' },
])('chặn truy cập chưa đủ quyền với $status', async ({ headers, status, code }) => {
  const response = await request(root, { headers });
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ code });
  expectNoPrismaCalls();
});

it.each([
  ['', 'buildingId'],
  ['?buildingId=1', 'period'],
  ['/01', 'id'],
  ['?buildingId=1e3&period=2026-10', 'buildingId'],
  ['?buildingId=1&period=2026-10&status=UNKNOWN', 'status'],
  ['?buildingId=1&period=2026-10&pageSize=100', 'pageSize'],
])('GET %s trả 400 trước khi vào Prisma', async (suffix, field) => {
  const response = await request(root + suffix, { headers: landlord });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    code: 'VALIDATION_ERROR',
    details: expect.arrayContaining([expect.objectContaining({ path: [field] })]),
  });
  expectNoPrismaCalls();
});

it.each([
  { ...input, buildingId: '1' },
  { ...input, totalAmount: 1 },
  { scope: 'ROOM', period: '2026-10' },
  { scope: 'ROOM', roomId: 1, buildingId: 1, period: '2026-10' },
  { scope: 'ROOMS', roomIds: [], period: '2026-10' },
  { scope: 'ALL_BUILDINGS', period: '2026-13' },
  { scope: 'FLOOR', period: '2026-10' },
])('POST /generate và /preflight từ chối JSON sai %j trước khi vào Prisma', async (body) => {
  expect((await generate(body, '/preflight')).status).toBe(400);
  const response = await generate(body);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  expectNoPrismaCalls();
});

const buildingRow = (rooms: object[]) => [{
  id: 1, name: 'Nhà trọ Bách Khoa', invoiceDueDay: 5, waterPrice: 25000, waterBillingType: 'PER_M3',
  electricityTiers: [{ upTo: null, price: 3000 }],
  rooms,
}];
const readyRoom = {
  id: 4, name: 'P101',
  contracts: [{ id: 11, rentPrice: 3000000, services: [], invoices: [], startDate: new Date('2026-10-01T00:00:00+07:00'), endDate: null }],
  meterReadings: [{ period: input.period, electricStart: 0, electricEnd: 10, waterStart: 0, waterEnd: 1 }],
};

it.each([
  { created: 1, status: 201 },
  { created: 0, status: 200 },
])('POST payload cũ { buildingId, period } trả $status nếu tạo được $created hóa đơn', async ({ created, status }) => {
  db.building.findMany.mockResolvedValue(buildingRow(created ? [readyRoom] : []));
  mockDraftBatch(db);
  db.$transaction.mockImplementation((transaction) => transaction(db));

  const response = await generate(input);
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ created, skipped: [] });
  expect(db.$transaction).toHaveBeenCalledTimes(created);
  expect(db.building.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerId: 22, id: 1 } }));
});

it('POST /preflight theo danh sách phòng trả nhóm đủ điều kiện và nhóm thiếu, không ghi dữ liệu', async () => {
  db.building.findMany.mockResolvedValue(buildingRow([readyRoom, { ...readyRoom, id: 5, name: 'P102', meterReadings: [] }]));
  const response = await generate({ scope: 'ROOMS', roomIds: [4, 5], period: input.period }, '/preflight');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    period: input.period,
    eligible: [{ room: { id: 4, name: 'P101' }, contractId: 11, totalAmount: 3055000 }],
    issues: [{ code: 'MISSING_READING', room: { id: 5, name: 'P102' }, building: { id: 1, name: 'Nhà trọ Bách Khoa' } }],
  });
  expect(db.building.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerId: 22, rooms: { some: { id: { in: [4, 5] } } } } }));
  expect(db.$transaction).not.toHaveBeenCalled();
});

it('GET chi tiết trả 404 khi service không tìm thấy hóa đơn trong phạm vi chủ nhà', async () => {
  db.invoice.findFirst.mockResolvedValue(null);
  const response = await request(`${root}/11`, { headers: landlord });
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: 'NOT_FOUND' });
  expect(db.invoice.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 11, contract: { room: { buildingId: undefined, building: { ownerId: 22 } } } },
  }));
});

function send(path: string, method: string, body?: object) {
  return request(`${root}${path}`, {
    method,
    headers: { ...landlord, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
}

const rent = { type: 'RENT', description: 'Tiền phòng', quantity: 1, unitPrice: 3000000, amount: 3000000 };

it.each([
  ['PATCH', '/11', { items: [] }],
  ['PATCH', '/11', { items: [{ ...rent, type: 'DISCOUNT' }] }],
  ['PATCH', '/11', { items: [{ ...rent, amount: -1 }] }],
  ['PATCH', '/11', { items: [rent], totalAmount: 1 }],
  ['POST', '/11/payments', { amount: 0, method: 'CASH' }],
  ['POST', '/11/payments', { amount: 1.5, method: 'CASH' }],
  ['POST', '/11/payments', { amount: 1000, method: 'CARD' }],
  ['POST', '/11/payments', { amount: 1000, method: 'CASH', paidAt: 'hôm qua' }],
  ['POST', '/issue-bulk', { buildingId: 1 }],
  ['POST', '/issue-bulk', { scope: 'BUILDING', buildingId: 1, period: '2026-10' }],
  ['POST', '/11/cancel', { reason: 'x' }],
  ['POST', '/01/issue', undefined],
])('%s %s từ chối dữ liệu sai %j trước khi vào Prisma', async (method, path, body) => {
  const response = await send(path, method, body);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  expectNoPrismaCalls();
});

it.each([
  ['PATCH', '/11', { items: [rent] }],
  ['POST', '/11/issue', undefined],
  ['POST', '/11/payments', { amount: 1000, method: 'CASH' }],
  ['POST', '/11/cancel', undefined],
])('%s %s trả 404 khi hóa đơn thuộc chủ nhà khác', async (method, path, body) => {
  db.invoice.findFirst.mockResolvedValue(null);
  db.payment.findUnique.mockResolvedValue(null);
  db.$transaction.mockImplementation((transaction) => transaction(db));
  const response = await send(path, method, body);
  expect(response.status).toBe(404);
  expect(db.invoice.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 11, contract: { room: { buildingId: undefined, building: { ownerId: 22 } } } },
  }));
  expect(db.invoice.updateMany).not.toHaveBeenCalled();
});

it('POST /:id/payments ghi nhận và trả 201 với hóa đơn mới nhất', async () => {
  const detail = {
    id: 11, contractId: 5, period: '2026-10', status: 'PARTIAL', totalAmount: 3000000, paidAmount: 1000000,
    dueDate: new Date('2026-11-05T00:00:00+07:00'), payments: [{ id: 90, amount: 1000000, method: 'CASH' }],
    contract: { room: { id: 1, name: 'P101', building: { id: 1, name: 'Nhà A' } }, tenants: [] },
  };
  db.$transaction.mockImplementation((transaction) => transaction(db));
  db.invoice.findFirst
    .mockResolvedValueOnce({ ...detail, status: 'UNPAID', paidAmount: 0, contract: { tenants: [] } })
    .mockResolvedValueOnce(detail);
  db.invoice.updateMany.mockResolvedValue({ count: 1 });
  db.payment.create.mockResolvedValue({ id: 90, invoiceId: 11, amount: 1000000 });

  const response = await send('/11/payments', 'POST', { amount: 1000000, method: 'CASH', paidAt: '2026-11-01T09:00:00+07:00', note: 'Thu tại phòng' });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ status: 'PARTIAL', paidAmount: 1000000, payments: [{ id: 90 }] });
  expect(db.payment.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
    invoiceId: 11, amount: 1000000, method: 'CASH', paidAt: new Date('2026-11-01T02:00:00Z'), note: 'Thu tại phòng',
  }) }));
});

it('T15: POST /:id/payments nhận VIETQR; chuyển dư không ghi chú trả 400, có ghi chú trả 201 và PAID', async () => {
  const base = {
    id: 11, contractId: 5, period: '2026-10', status: 'UNPAID', totalAmount: 3000000, paidAmount: 0,
    dueDate: new Date('2026-11-05T00:00:00+07:00'), paymentCode: 'HD2610K7M4P9X', issuedSnapshot: null,
    payments: [], contract: { room: { id: 1, name: 'P101', building: { id: 1, name: 'Nhà A' } }, tenants: [] },
  };
  db.$transaction.mockImplementation((transaction) => transaction(db));

  db.invoice.findFirst.mockResolvedValueOnce({ ...base, contract: { tenants: [] } });
  const missingNote = await send('/11/payments', 'POST', { amount: 3050000, method: 'VIETQR' });
  expect(missingNote.status).toBe(400);
  expect((await missingNote.json()).message).toContain('ghi chú');

  db.invoice.findFirst.mockResolvedValueOnce({ ...base, contract: { tenants: [] } });
  const cashOver = await send('/11/payments', 'POST', { amount: 3050000, method: 'CASH', note: 'Dư 50k' });
  expect(cashOver.status).toBe(400);

  db.invoice.findFirst
    .mockResolvedValueOnce({ ...base, contract: { tenants: [] } })
    .mockResolvedValueOnce({ ...base, status: 'PAID', paidAmount: 3050000 });
  db.invoice.updateMany.mockResolvedValue({ count: 1 });
  db.payment.create.mockResolvedValue({ id: 91, invoiceId: 11, amount: 3050000 });

  const ok = await send('/11/payments', 'POST', { amount: 3050000, method: 'VIETQR', note: 'Dư 50.000đ, hoàn tiền mặt' });
  expect(ok.status).toBe(201);
  expect(await ok.json()).toMatchObject({ status: 'PAID', paidAmount: 3050000, qr: null, qrUnavailableReason: 'INVOICE_NOT_PAYABLE' });
});

it('GET /:id trả dữ liệu qr từ bản niêm phong cho hóa đơn hợp lệ', async () => {
  db.invoice.findFirst.mockResolvedValueOnce({
    id: 11, contractId: 5, period: '2026-10', revision: 1, status: 'UNPAID', totalAmount: 3000000, paidAmount: 0,
    dueDate: new Date('2026-11-05T00:00:00+07:00'), issuedAt: new Date('2026-11-01T00:00:00.000Z'),
    paymentCode: 'HD2610K7M4P9X', note: null,
    issuedSnapshot: { sealed: { bankAccount: { bankBin: '970436', bankAccountNo: '0123456789', bankAccountName: 'NGUYEN VAN CHU' } } },
    contract: { room: { id: 1, name: 'P101', building: { id: 1, name: 'Nhà A', address: 'HN' } }, tenants: [] },
    items: [], payments: [],
  });
  const response = await request(`${root}/11`, { headers: landlord });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.qrUnavailableReason).toBeNull();
  expect(body.qr).toMatchObject({
    bankBin: '970436',
    bankName: 'Vietcombank',
    accountNo: '0123456789',
    amount: 3000000,
    demo: true,
  });
});

it('POST /issue-bulk trả số hóa đơn đã phát hành', async () => {
  db.building.findFirst.mockResolvedValue({ id: 1 });
  db.invoice.findMany.mockResolvedValue([]);
  db.$transaction.mockImplementation((transaction) => transaction(db));
  const response = await send('/issue-bulk', 'POST', input);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ issued: 0, invoiceIds: [] });
  expect(db.building.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 1, ownerId: 22 } }));
});
