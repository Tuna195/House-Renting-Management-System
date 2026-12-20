import { beforeEach, expect, it, vi } from 'vitest';
import { endContract, getContract, updateContract } from './contracts.service';

const db = vi.hoisted(() => ({
  contract: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  tenant: { findMany: vi.fn() },
  service: { findMany: vi.fn() },
  invoice: { findFirst: vi.fn() },
  room: { update: vi.fn() },
  contractTenant: { deleteMany: vi.fn(), createMany: vi.fn(), findMany: vi.fn() },
  contractService: { deleteMany: vi.fn(), createMany: vi.fn() },
  contractAuditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));
vi.mock('../notifications/notifications.service', () => ({ notifyBatch: vi.fn() }));

const REASON = 'Sửa theo phụ lục hợp đồng';
const record = {
  id: 8,
  roomId: 5,
  status: 'ACTIVE',
  startDate: new Date('2026-01-01T00:00:00Z'),
  endDate: null,
  rentPrice: 3_000_000,
  deposit: 3_000_000,
  moveInElectric: null,
  moveInWater: null,
  room: { buildingId: 3, maxOccupants: 2 },
  tenants: [
    { tenantId: 10, isPrimary: true, tenant: { fullName: 'An' } },
    { tenantId: 11, isPrimary: false, tenant: { fullName: 'Bình' } },
  ],
  services: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((execute) => execute(db));
  db.contract.findFirst.mockResolvedValue(record);
  db.contract.findMany.mockResolvedValue([]);
  db.contract.update.mockImplementation(({ data }) => ({ ...record, ...data }));
  db.tenant.findMany.mockImplementation(({ where }) => where.id.in.map((id: number) => ({ id, fullName: `Khách ${id}` })));
  db.service.findMany.mockImplementation(({ where }) => where.id.in.map((id: number) => ({ id, name: `Dịch vụ ${id}` })));
  db.invoice.findFirst.mockResolvedValue(null);
  db.contractTenant.findMany.mockResolvedValue([]);
});

const auditEntry = () => db.contractAuditLog.create.mock.calls[0]?.[0].data;

it('returns 404 for another owner contract and applies the owner scope to the lookup', async () => {
  db.contract.findFirst.mockResolvedValue(null);
  await expect(getContract(22, 8)).rejects.toMatchObject({ status: 404 });
  expect(db.contract.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 8, room: { building: { ownerId: 22 } } },
  }));
});

it('rejects resident changes beyond the room capacity before mutating relationships', async () => {
  await expect(updateContract(22, 8, { tenantIds: [10, 11, 12], reason: REASON })).rejects.toMatchObject({ status: 400 });
  expect(db.contractTenant.deleteMany).not.toHaveBeenCalled();
});

it('rejects residents not owned by the caller', async () => {
  db.tenant.findMany.mockResolvedValue([]);
  await expect(updateContract(22, 8, { tenantIds: [99], reason: REASON })).rejects.toMatchObject({ status: 400 });
  expect(db.contractTenant.deleteMany).not.toHaveBeenCalled();
});

it('rejects services outside the contract building before replacing current services', async () => {
  db.service.findMany.mockResolvedValue([]);
  await expect(updateContract(22, 8, { services: [{ serviceId: 99, quantity: 1 }], reason: REASON }))
    .rejects.toMatchObject({ status: 400 });
  expect(db.service.findMany).toHaveBeenCalledWith({
    where: { id: { in: [99] }, buildingId: 3, isActive: true },
    select: { id: true, name: true },
  });
  expect(db.contractService.deleteMany).not.toHaveBeenCalled();
});

it('rejects a start date later than the existing end date', async () => {
  db.contract.findFirst.mockResolvedValue({ ...record, endDate: new Date('2026-06-01T00:00:00Z') });
  await expect(updateContract(22, 8, { startDate: new Date('2026-07-01T00:00:00Z'), reason: REASON }))
    .rejects.toMatchObject({ status: 400 });
  expect(db.contract.update).not.toHaveBeenCalled();
});

it('retains the current representative when other residents are changed', async () => {
  await updateContract(22, 8, { tenantIds: [10, 12], reason: REASON });
  expect(db.contractTenant.createMany).toHaveBeenCalledWith({
    data: [
      { contractId: 8, tenantId: 10, isPrimary: true },
      { contractId: 8, tenantId: 12, isPrimary: false },
    ],
  });
});

it('changes the representative without changing the resident list', async () => {
  await updateContract(22, 8, { primaryTenantId: 11, reason: REASON });
  expect(db.contractTenant.createMany).toHaveBeenCalledWith({
    data: [
      { contractId: 8, tenantId: 10, isPrimary: false },
      { contractId: 8, tenantId: 11, isPrimary: true },
    ],
  });
  expect(auditEntry().changes).toEqual([{ field: 'primaryTenant', label: 'Người đại diện', from: 'Khách 10', to: 'Khách 11' }]);
});

it('chỉ sửa được hợp đồng đang hiệu lực', async () => {
  db.contract.findFirst.mockResolvedValue({ ...record, status: 'ENDED' });
  await expect(updateContract(22, 8, { rentPrice: 3_500_000, reason: REASON })).rejects.toMatchObject({ status: 409 });
  expect(db.contract.update).not.toHaveBeenCalled();
  expect(db.contractAuditLog.create).not.toHaveBeenCalled();
});

it('ghi nhật ký giá trị cũ → mới kèm lý do khi sửa', async () => {
  await updateContract(22, 8, {
    rentPrice: 3_500_000, deposit: 3_000_000, startDate: new Date('2026-01-01T00:00:00Z'), reason: REASON,
  });
  expect(auditEntry()).toMatchObject({
    contractId: 8, roomId: 5, action: 'UPDATED', actorId: 22, reason: REASON,
    changes: [{ field: 'rentPrice', label: 'Giá thuê', from: 3_000_000, to: 3_500_000 }],
  });
});

it('từ chối khi không có gì thay đổi', async () => {
  await expect(updateContract(22, 8, { rentPrice: 3_000_000, reason: REASON })).rejects.toMatchObject({ status: 400 });
  expect(db.contractAuditLog.create).not.toHaveBeenCalled();
});

it('không cho lùi ngày bắt đầu khi hợp đồng đã có hóa đơn', async () => {
  db.invoice.findFirst.mockResolvedValue({ period: '2026-03' });
  await expect(updateContract(22, 8, { startDate: new Date('2025-12-01T00:00:00Z'), reason: REASON }))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining('không thể đổi ngày bắt đầu') });
  expect(db.contract.update).not.toHaveBeenCalled();
});

it('không cho ngày kết thúc rơi vào kỳ đã lập hóa đơn, cho phép từ ngày cuối kỳ đó', async () => {
  db.invoice.findFirst.mockResolvedValue({ period: '2026-03' });
  await expect(updateContract(22, 8, { endDate: new Date('2026-03-15T00:00:00Z'), reason: REASON }))
    .rejects.toMatchObject({ status: 409 });
  await updateContract(22, 8, { endDate: new Date('2026-03-31T00:00:00Z'), reason: REASON });
  expect(auditEntry().changes).toEqual([{ field: 'endDate', label: 'Ngày kết thúc', from: null, to: '2026-03-31' }]);
});

it('không cho khoảng ngày mới trùng hợp đồng khác của phòng', async () => {
  db.contract.findMany.mockResolvedValue([{ startDate: new Date('2025-06-01T00:00:00Z'), endDate: new Date('2025-12-20T00:00:00Z') }]);
  await expect(updateContract(22, 8, { startDate: new Date('2025-12-15T00:00:00Z'), reason: REASON }))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining('trùng') });
  await updateContract(22, 8, { startDate: new Date('2025-12-21T00:00:00Z'), reason: REASON });
  expect(db.contract.update).toHaveBeenCalledTimes(1);
});

it('kết thúc hợp đồng giữa tháng: lưu chỉ số trả phòng và ghi nhật ký', async () => {
  await endContract(22, 8, { endDate: new Date('2026-03-10T00:00:00Z'), moveOutElectric: 1500, moveOutWater: 80, reason: 'Khách chuyển đi' });
  expect(db.contract.update).toHaveBeenCalledWith({
    where: { id: 8 },
    data: { status: 'ENDED', endDate: new Date('2026-03-10T00:00:00Z'), moveOutElectric: 1500, moveOutWater: 80 },
  });
  expect(db.room.update).toHaveBeenCalledWith({ where: { id: 5 }, data: { status: 'VACANT' } });
  expect(auditEntry()).toMatchObject({ action: 'ENDED', reason: 'Khách chuyển đi' });
});

it('không cho kết thúc vào giữa kỳ đã có hóa đơn', async () => {
  db.invoice.findFirst.mockResolvedValue({ period: '2026-03' });
  await expect(endContract(22, 8, { endDate: new Date('2026-03-10T00:00:00Z') })).rejects.toMatchObject({ status: 409 });
  expect(db.contract.update).not.toHaveBeenCalled();
});
