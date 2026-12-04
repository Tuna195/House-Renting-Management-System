import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBuilding, getBuilding, listBuildings, updateBuilding } from './buildings.service';

const db = vi.hoisted(() => ({
  building: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  buildingElectricityTier: {
    deleteMany: vi.fn(),
  },
  service: {
    deleteMany: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock('../../lib/prisma', () => ({ prisma: db }));

const tieredBuilding = {
  id: 10,
  ownerId: 1,
  name: 'Nhà trọ Bách Khoa',
  address: 'Hà Nội',
  description: null,
  electricityPrice: 2000,
  waterPrice: 25000,
  waterBillingType: 'PER_M3' as const,
  invoiceDueDay: 5,
  _count: { rooms: 2 },
  electricityTiers: [
    { id: 1, upTo: 50, price: 2000 },
    { id: 2, upTo: 100, price: 2500 },
    { id: 3, upTo: null, price: 3000 },
  ],
};

const flatBuilding = {
  ...tieredBuilding,
  id: 11,
  electricityPrice: 3500,
  electricityTiers: [{ id: 4, upTo: null, price: 3500 }],
};

const missingTiersBuilding = {
  ...tieredBuilding,
  id: 12,
  electricityPrice: 3800,
  electricityTiers: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((execute) => (typeof execute === 'function' ? execute(db) : Promise.all(execute)));
});

describe('buildings.service', () => {
  it('listBuildings lọc theo ownerId và include electricityTiers theo thứ tự asc, nulls last', async () => {
    db.building.findMany.mockResolvedValue([tieredBuilding]);

    const result = await listBuildings(1);

    expect(result).toEqual([tieredBuilding]);
    expect(db.building.findMany).toHaveBeenCalledWith({
      where: { ownerId: 1 },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { rooms: true } },
        electricityTiers: {
          select: { id: true, upTo: true, price: true },
          orderBy: { upTo: { sort: 'asc', nulls: 'last' } },
        },
      },
    });
  });

  it('getBuilding trả 404 nếu tòa nhà không tồn tại hoặc thuộc chủ nhà khác', async () => {
    db.building.findFirst.mockResolvedValue(null);

    await expect(getBuilding(2, 10)).rejects.toMatchObject({ status: 404 });
    expect(db.building.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 10, ownerId: 2 } }),
    );
  });

  it('createBuilding tự khởi tạo 1 bậc cố định khi không truyền electricityTiers', async () => {
    db.building.create.mockResolvedValue(flatBuilding);

    await createBuilding(1, {
      name: 'Tòa B',
      address: 'Hà Nội',
      electricityPrice: 3500,
      waterPrice: 25000,
      waterBillingType: 'PER_M3',
      invoiceDueDay: 5,
    });

    expect(db.building.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerId: 1,
          electricityPrice: 3500,
          electricityTiers: { create: [{ upTo: null, price: 3500 }] },
        }),
      }),
    );
  });

  it('createBuilding lưu đúng electricityTiers khi client truyền lên', async () => {
    const tiers = [
      { upTo: 50, price: 2000 },
      { upTo: null, price: 3000 },
    ];
    db.building.create.mockResolvedValue(tieredBuilding);

    await createBuilding(1, {
      name: 'Tòa C',
      address: 'Hà Nội',
      electricityPrice: 2000,
      electricityTiers: tiers,
      waterPrice: 25000,
      waterBillingType: 'PER_M3',
      invoiceDueDay: 5,
    });

    expect(db.building.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerId: 1,
          electricityTiers: { create: tiers },
        }),
      }),
    );
  });

  it('updateBuilding thay thế electricityTiers trong transaction và tự đồng bộ electricityPrice theo bậc 1', async () => {
    const newTiers = [
      { upTo: 50, price: 2200 },
      { upTo: null, price: 3200 },
    ];
    db.building.findFirst.mockResolvedValue(tieredBuilding);
    db.building.update.mockResolvedValue({ ...tieredBuilding, electricityPrice: 2200, electricityTiers: newTiers });

    await updateBuilding(1, 10, {
      electricityTiers: newTiers,
      waterPrice: 30000,
      waterBillingType: 'PER_M3',
    });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.buildingElectricityTier.deleteMany).toHaveBeenCalledWith({
      where: { buildingId: 10, building: { ownerId: 1 } },
    });
    expect(db.building.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10, ownerId: 1 },
        data: expect.objectContaining({
          electricityPrice: 2200,
          waterPrice: 30000,
          waterBillingType: 'PER_M3',
        }),
      }),
    );
  });

  it.each([
    ['tòa nhà 1 bậc cố định', flatBuilding],
    ['tòa nhà chưa có bậc thang', missingTiersBuilding],
  ])('updateBuilding chỉ truyền electricityPrice cho %s vẫn đồng bộ electricityTiers thành 1 bậc cố định', async (_, target) => {
    db.building.findFirst.mockResolvedValue(target);
    db.building.update.mockResolvedValue({
      ...target,
      electricityPrice: 4000,
      electricityTiers: [{ id: 9, upTo: null, price: 4000 }],
    });

    await updateBuilding(1, target.id, { electricityPrice: 4000 });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.buildingElectricityTier.deleteMany).toHaveBeenCalledWith({
      where: { buildingId: target.id, building: { ownerId: 1 } },
    });
    expect(db.building.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: target.id, ownerId: 1 },
        data: expect.objectContaining({
          electricityTiers: { create: [{ upTo: null, price: 4000 }] },
        }),
      }),
    );
  });

  it('updateBuilding chỉ truyền electricityPrice cho tòa nhà đang dùng nhiều bậc thì không ghi đè electricityTiers', async () => {
    db.building.findFirst.mockResolvedValue(tieredBuilding);
    db.building.update.mockResolvedValue(tieredBuilding);

    await updateBuilding(1, 10, { name: 'Tên mới' });

    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.buildingElectricityTier.deleteMany).not.toHaveBeenCalled();
  });
});
