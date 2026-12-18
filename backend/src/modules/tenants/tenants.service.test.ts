import { beforeEach, expect, it, vi } from 'vitest';
import { createTenantAccount } from './tenants.service';

const db = vi.hoisted(() => ({
  tenant: { findFirst: vi.fn(), updateMany: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));

const input = {
  email: 'tenant@example.test',
  password: 'password123',
  fullName: 'Tenant Example',
  phone: '0900000000',
};
const tenant = { id: 8, userId: null };
const user = {
  id: 21,
  email: input.email,
  passwordHash: 'hashed',
  fullName: input.fullName,
  phone: input.phone,
  role: 'TENANT',
};

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((execute) => execute(db));
  db.user.findUnique.mockResolvedValue(null);
});

it('returns 404 for another owner tenant before looking up or creating an account', async () => {
  db.tenant.findFirst.mockResolvedValue(null);

  await expect(createTenantAccount(22, tenant.id, input)).rejects.toMatchObject({ status: 404 });

  expect(db.tenant.findFirst).toHaveBeenCalledWith({
    where: { id: tenant.id, ownerId: 22 },
    select: { id: true, userId: true, anonymizedAt: true },
  });
  expect(db.user.findUnique).not.toHaveBeenCalled();
  expect(db.$transaction).not.toHaveBeenCalled();
});

it('returns 409 instead of replacing an existing tenant account', async () => {
  db.tenant.findFirst.mockResolvedValue({ ...tenant, userId: 30 });

  await expect(createTenantAccount(22, tenant.id, input)).rejects.toMatchObject({ status: 409 });

  expect(db.user.findUnique).not.toHaveBeenCalled();
  expect(db.$transaction).not.toHaveBeenCalled();
});

it('rechecks ownership and account status in the transaction before creating a user', async () => {
  db.tenant.findFirst
    .mockResolvedValueOnce(tenant)
    .mockResolvedValueOnce({ ...tenant, userId: 30 });

  await expect(createTenantAccount(22, tenant.id, input)).rejects.toMatchObject({ status: 409 });

  expect(db.tenant.findFirst).toHaveBeenLastCalledWith({
    where: { id: tenant.id, ownerId: 22 },
    select: { id: true, userId: true, anonymizedAt: true },
  });
  expect(db.user.create).not.toHaveBeenCalled();
});

it('links the account with an owner-scoped compare-and-set', async () => {
  db.tenant.findFirst
    .mockResolvedValueOnce(tenant)
    .mockResolvedValueOnce(tenant)
    .mockResolvedValueOnce({ id: tenant.id, ownerId: 22, userId: user.id });
  db.user.create.mockResolvedValue(user);
  db.tenant.updateMany.mockResolvedValue({ count: 1 });

  const result = await createTenantAccount(22, tenant.id, input);

  expect(db.tenant.updateMany).toHaveBeenCalledWith({
    where: { id: tenant.id, ownerId: 22, userId: null },
    data: { userId: user.id },
  });
  expect(result).toMatchObject({ user: { id: user.id }, tenant: { userId: user.id } });
  expect(result.user).not.toHaveProperty('passwordHash');
});

it('rolls back user creation if another request links an account first', async () => {
  db.tenant.findFirst.mockResolvedValueOnce(tenant).mockResolvedValueOnce(tenant);
  db.user.create.mockResolvedValue(user);
  db.tenant.updateMany.mockResolvedValue({ count: 0 });

  await expect(createTenantAccount(22, tenant.id, input)).rejects.toMatchObject({ status: 409 });

  expect(db.tenant.findFirst).toHaveBeenCalledTimes(2);
  expect(db.tenant.findFirst).toHaveBeenNthCalledWith(2, {
    where: { id: tenant.id, ownerId: 22 },
    select: { id: true, userId: true, anonymizedAt: true },
  });
});
