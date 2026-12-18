import { beforeEach, expect, it, vi } from 'vitest';
import { getContract, updateContract } from './contracts.service';

const db = vi.hoisted(() => ({
  contract: { findFirst: vi.fn(), update: vi.fn() },
  tenant: { count: vi.fn() },
  service: { count: vi.fn() },
  contractTenant: { deleteMany: vi.fn(), createMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  contractService: { deleteMany: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));

const record = {
  id: 8,
  startDate: new Date('2026-01-01T00:00:00Z'),
  room: { buildingId: 3, maxOccupants: 2 },
  tenants: [{ tenantId: 10, isPrimary: true }, { tenantId: 11, isPrimary: false }],
  services: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((execute) => execute(db));
  db.contract.findFirst.mockResolvedValue(record);
  db.tenant.count.mockResolvedValue(1);
  db.service.count.mockResolvedValue(1);
});

it('returns 404 for another owner contract and applies the owner scope to the lookup', async () => {
  db.contract.findFirst.mockResolvedValue(null);
  await expect(getContract(22, 8)).rejects.toMatchObject({ status: 404 });
  expect(db.contract.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 8, room: { building: { ownerId: 22 } } },
  }));
});

it('rejects resident changes beyond the room capacity before mutating relationships', async () => {
  await expect(updateContract(22, 8, { tenantIds: [10, 11, 12] })).rejects.toMatchObject({ status: 400 });
  expect(db.contractTenant.deleteMany).not.toHaveBeenCalled();
});

it('rejects residents not owned by the caller', async () => {
  db.tenant.count.mockResolvedValue(0);
  await expect(updateContract(22, 8, { tenantIds: [99] })).rejects.toMatchObject({ status: 400 });
  expect(db.contractTenant.deleteMany).not.toHaveBeenCalled();
});

it('rejects services outside the contract building before replacing current services', async () => {
  db.service.count.mockResolvedValue(0);
  await expect(updateContract(22, 8, { services: [{ serviceId: 99, quantity: 1 }] }))
    .rejects.toMatchObject({ status: 400 });
  expect(db.service.count).toHaveBeenCalledWith({
    where: { id: { in: [99] }, buildingId: 3, isActive: true },
  });
  expect(db.contractService.deleteMany).not.toHaveBeenCalled();
});

it('rejects a start date later than the existing end date', async () => {
  db.contract.findFirst.mockResolvedValue({
    ...record,
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-06-01T00:00:00Z'),
  });
  await expect(updateContract(22, 8, { startDate: new Date('2026-07-01T00:00:00Z') }))
    .rejects.toMatchObject({ status: 400 });
  expect(db.contract.update).not.toHaveBeenCalled();
});

it('retains the current representative when other residents are changed', async () => {
  db.tenant.count.mockResolvedValue(2);
  await updateContract(22, 8, { tenantIds: [10, 12] });
  expect(db.contractTenant.createMany).toHaveBeenCalledWith({
    data: [
      { contractId: 8, tenantId: 10, isPrimary: true },
      { contractId: 8, tenantId: 12, isPrimary: false },
    ],
  });
});

it('changes the representative without changing the resident list', async () => {
  db.tenant.count.mockResolvedValue(2);
  await updateContract(22, 8, { primaryTenantId: 11 });
  expect(db.contractTenant.createMany).toHaveBeenCalledWith({
    data: [
      { contractId: 8, tenantId: 10, isPrimary: false },
      { contractId: 8, tenantId: 11, isPrimary: true },
    ],
  });
});
