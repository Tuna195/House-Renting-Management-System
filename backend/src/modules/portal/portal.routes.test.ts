import express from 'express';
import { beforeEach, expect, it, vi } from 'vitest';
import { createTestRequest } from '../../../test-utils/http-request';
import { signToken } from '../../middlewares/auth';
import { errorHandler } from '../../middlewares/error-handler';
import portalRoutes from './portal.routes';

vi.mock('../../config/env', () => ({
  env: { JWT_SECRET: 'portal-route-local-test-secret', JWT_EXPIRES_IN: '1h' },
}));

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  contract: { findFirst: vi.fn() },
  invoice: { findMany: vi.fn(), findFirst: vi.fn() },
  maintenanceRequest: { findMany: vi.fn(), create: vi.fn() },
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));
vi.mock('../invoices/invoice-audit', async (original) => ({
  ...await original<object>(), appendInvoiceAudit: (await import('../../../test-utils/integrity-mock')).integrityMocks.appendInvoiceAudit,
}));
vi.mock('../invoices/invoice-integrity', async (original) => {
  const { integrityMocks } = await import('../../../test-utils/integrity-mock');
  return { ...await original<object>(), sealInvoices: integrityMocks.sealInvoices, verifyInvoiceIntegrity: integrityMocks.verifyInvoiceIntegrity };
});

const app = express();
app.use(express.json());
app.use('/api/portal', portalRoutes);
app.use(errorHandler);
const request = createTestRequest(app);

const tenantA = { Authorization: `Bearer ${signToken({ id: 23, role: 'TENANT' })}` };
const landlord = { Authorization: `Bearer ${signToken({ id: 22, role: 'LANDLORD' })}` };

function expectNoPrismaCalls() {
  [
    db.user.findUnique,
    db.contract.findFirst,
    db.invoice.findMany,
    db.invoice.findFirst,
    db.maintenanceRequest.findMany,
    db.maintenanceRequest.create,
  ].forEach((method) => expect(method).not.toHaveBeenCalled());
}

beforeEach(() => vi.resetAllMocks());

it.each([
  { path: '/api/portal/me', headers: {}, status: 401, code: 'UNAUTHENTICATED' },
  { path: '/api/portal/invoices', headers: {}, status: 401, code: 'UNAUTHENTICATED' },
  { path: '/api/portal/invoices/1', headers: {}, status: 401, code: 'UNAUTHENTICATED' },
  { path: '/api/portal/me', headers: landlord, status: 403, code: 'FORBIDDEN' },
  { path: '/api/portal/invoices', headers: landlord, status: 403, code: 'FORBIDDEN' },
  { path: '/api/portal/invoices/1', headers: landlord, status: 403, code: 'FORBIDDEN' },
])('chặn truy cập sai vai trò tại $path với $status', async ({ path, headers, status, code }) => {
  const response = await request(path, { headers });
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ code });
  expectNoPrismaCalls();
});

it('GET /api/portal/me trả về hồ sơ khách thuê và hợp đồng hiệu lực theo userId', async () => {
  db.user.findUnique.mockResolvedValue({
    id: 23,
    fullName: 'Nguyễn Văn A',
    email: 'khach@example.com',
    phone: '0901234567',
  });
  db.contract.findFirst.mockResolvedValue({
    id: 11,
    roomId: 4,
    startDate: new Date('2026-10-01T00:00:00.000Z'),
    endDate: null,
    rentPrice: 3500000,
    deposit: 3500000,
    status: 'ACTIVE',
    room: {
      id: 4,
      name: 'P101',
      floor: 1,
      area: 22,
      maxOccupants: 2,
      building: { id: 1, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Đại Cồ Việt' },
    },
    tenants: [
      {
        tenantId: 7,
        isPrimary: true,
        tenant: { id: 7, fullName: 'Nguyễn Văn A', phone: '0901234567', email: 'khach@example.com' },
      },
    ],
    services: [
      {
        serviceId: 3,
        quantity: 1,
        service: { id: 3, name: 'Internet', price: 150000, unit: 'PER_ROOM', isActive: true },
      },
    ],
  });

  const response = await request('/api/portal/me', { headers: tenantA });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({
    user: { id: 23, fullName: 'Nguyễn Văn A' },
    contract: { id: 11, room: { name: 'P101' } },
  });
  expect(db.contract.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        status: 'ACTIVE',
        tenants: { some: { tenant: { userId: 23 } } },
      },
    }),
  );
});

it('GET /api/portal/invoices chỉ lấy hóa đơn đã phát hành (kể cả đã hủy sau đó) thuộc khách đang đăng nhập', async () => {
  db.invoice.findMany.mockResolvedValue([
    {
      id: 99,
      contractId: 11,
      period: '2026-11',
      revision: 1,
      status: 'UNPAID',
      totalAmount: 3940000,
      paidAmount: 0,
      dueDate: new Date('2026-12-05T00:00:00.000Z'),
      issuedAt: new Date('2026-12-01T00:00:00.000Z'),
      paymentCode: 'HD11202611',
      contract: {
        room: {
          id: 4,
          name: 'P101',
          building: { id: 1, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Đại Cồ Việt' },
        },
      },
    },
    {
      id: 98,
      contractId: 11,
      period: '2026-11',
      revision: 1,
      status: 'CANCELLED',
      totalAmount: 3900000,
      paidAmount: 0,
      dueDate: new Date('2026-12-05T00:00:00.000Z'),
      issuedAt: new Date('2026-11-30T00:00:00.000Z'),
      paymentCode: 'HD11-202611-1',
      contract: {
        room: {
          id: 4,
          name: 'P101',
          building: { id: 1, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Đại Cồ Việt' },
        },
      },
    },
  ]);

  const response = await request('/api/portal/invoices', { headers: tenantA });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toHaveLength(2);
  expect(body[1]).toMatchObject({ id: 98, status: 'CANCELLED', revision: 1 });
  expect(body[0]).toMatchObject({
    id: 99,
    revision: 1,
    period: '2026-11',
    room: { id: 4, name: 'P101' },
    building: { id: 1, name: 'Nhà trọ Bách Khoa' },
  });
  expect(db.invoice.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        issuedAt: { not: null },
        contract: { tenants: { some: { tenant: { userId: 23 } } } },
      },
      orderBy: [{ period: 'desc' }, { id: 'desc' }],
    }),
  );
});

it.each(['01', 'abc', '2147483648'])('GET /api/portal/invoices/%s trả 400 trước khi vào Prisma', async (rawId) => {
  const response = await request(`/api/portal/invoices/${rawId}`, { headers: tenantA });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  expectNoPrismaCalls();
});

it('GET /api/portal/invoices/:id trả 404 khi hóa đơn thuộc khách khác, còn nháp hoặc nháp đã hủy', async () => {
  db.invoice.findFirst.mockResolvedValue(null);

  const response = await request('/api/portal/invoices/777', { headers: tenantA });
  expect(response.status).toBe(404);
  expect(db.invoice.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        id: 777,
        issuedAt: { not: null },
        contract: { tenants: { some: { tenant: { userId: 23 } } } },
      },
    }),
  );
});

it('GET /api/portal/invoices/:id trả chi tiết hóa đơn hợp lệ', async () => {
  db.invoice.findFirst.mockResolvedValue({
    id: 55,
    contractId: 11,
    period: '2026-11',
    status: 'UNPAID',
    totalAmount: 3940000,
    paidAmount: 0,
    dueDate: new Date('2026-12-05T00:00:00.000Z'),
    issuedAt: new Date('2026-12-01T00:00:00.000Z'),
    paymentCode: 'HD11202611',
    note: null,
    contract: {
      room: {
        id: 4,
        name: 'P101',
        building: { id: 1, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Đại Cồ Việt' },
      },
      tenants: [{ tenant: { id: 7, fullName: 'Nguyễn Văn A' } }],
    },
    items: [
      { id: 1, type: 'RENT', description: 'Tiền phòng tháng 11', quantity: 1, unitPrice: 3500000, amount: 3500000 },
    ],
    payments: [],
  });

  const response = await request('/api/portal/invoices/55', { headers: tenantA });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    id: 55,
    paymentCode: 'HD11202611',
    room: { name: 'P101' },
    primaryTenant: { id: 7, fullName: 'Nguyễn Văn A' },
    items: [{ description: 'Tiền phòng tháng 11', amount: 3500000 }],
  });
});
