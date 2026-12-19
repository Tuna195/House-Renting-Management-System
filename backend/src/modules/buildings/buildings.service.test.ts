import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countOpenInvoicesUsingCurrentBank, createBuilding, getBuilding, listBuildings, updateBuilding } from './buildings.service';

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
  bankAccountAuditLog: {
    create: vi.fn(),
  },
  invoice: {
    findMany: vi.fn(),
  },
  invoiceAuditLog: {
    findFirst: vi.fn(),
  },
  service: {
    deleteMany: vi.fn(),
  },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));

const notificationsMock = vi.hoisted(() => ({
  notify: vi.fn(),
  notifyBatch: vi.fn(),
}));

const auditMock = vi.hoisted(() => ({
  appendInvoiceAudit: vi.fn(),
  findLatestPaymentInstruction: vi.fn(),
  landlordActor: (ownerId: number) => ({ type: 'LANDLORD' as const, id: ownerId }),
}));

vi.mock('../../lib/prisma', () => ({ prisma: db }));
vi.mock('../notifications/notifications.service', () => notificationsMock);
vi.mock('../invoices/invoice-audit', () => auditMock);

const oldBank = {
  bankBin: '970436',
  bankAccountNo: '0123456789',
  bankAccountName: 'NGUYEN VAN A',
};

const newBank = {
  bankBin: '970422',
  bankAccountNo: '0987654321',
  bankAccountName: 'NGUYEN VAN B',
};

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
  bankBin: null as string | null,
  bankAccountNo: null as string | null,
  bankAccountName: null as string | null,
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
    expect(db.bankAccountAuditLog.create).not.toHaveBeenCalled();
    expect(notificationsMock.notify).not.toHaveBeenCalled();
  });

  it('T2: đổi tài khoản ngân hàng ghi đúng 1 BankAccountAuditLog (che giữa) và gửi 1 thông báo cho chủ nhà', async () => {
    const existing = { ...tieredBuilding, ...oldBank };
    db.building.findFirst.mockResolvedValue(existing);
    db.building.update.mockResolvedValue({ ...existing, ...newBank });
    db.bankAccountAuditLog.create.mockResolvedValue({ id: 1 });

    await updateBuilding(1, 10, { ...newBank, oldAccountStillValid: true });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.invoice.findMany).not.toHaveBeenCalled();
    expect(auditMock.appendInvoiceAudit).not.toHaveBeenCalled();
    expect(db.bankAccountAuditLog.create).toHaveBeenCalledTimes(1);
    expect(db.bankAccountAuditLog.create).toHaveBeenCalledWith({
      data: {
        buildingId: 10,
        actorId: 1,
        oldBankBin: '970436',
        newBankBin: '970422',
        oldAccountNoMasked: '012****789',
        newAccountNoMasked: '098****321',
        oldAccountName: 'NGUYEN VAN A',
        newAccountName: 'NGUYEN VAN B',
        oldAccountStillValid: true,
        affectedInvoiceCount: 0,
      },
    });
    expect(notificationsMock.notify).toHaveBeenCalledTimes(1);
    expect(notificationsMock.notify).toHaveBeenCalledWith(1, expect.objectContaining({
      body: expect.stringContaining('012****789'),
      link: '/buildings',
      category: 'GENERAL',
    }));
    expect(notificationsMock.notifyBatch).not.toHaveBeenCalled();
  });

  it('T2.1: oldAccountStillValid=false chỉ nối PAYMENT_INSTRUCTION_CHANGED cho hóa đơn chưa trả đủ dùng tài khoản cũ và báo khách', async () => {
    const existing = { ...tieredBuilding, ...oldBank };
    const matchedInvoice = {
      id: 101,
      period: '2026-12',
      issuedSnapshot: { sealed: { bankAccount: oldBank } },
      contract: { room: { id: 5, name: 'P101' }, tenants: [{ tenant: { userId: 77 } }] },
    };
    const otherBankInvoice = {
      id: 102,
      period: '2026-12',
      issuedSnapshot: { sealed: { bankAccount: { bankBin: '970415', bankAccountNo: '1111222233', bankAccountName: 'KHAC' } } },
      contract: { room: { id: 6, name: 'P102' }, tenants: [{ tenant: { userId: 88 } }] },
    };
    const unsealedInvoice = {
      id: 103,
      period: '2026-12',
      issuedSnapshot: null,
      contract: { room: { id: 7, name: 'P103' }, tenants: [{ tenant: { userId: 99 } }] },
    };

    db.building.findFirst.mockResolvedValue(existing);
    db.building.update.mockResolvedValue({ ...existing, ...newBank });
    db.invoice.findMany.mockResolvedValue([matchedInvoice, otherBankInvoice, unsealedInvoice]);
    auditMock.findLatestPaymentInstruction.mockResolvedValue(undefined);
    db.$queryRaw.mockResolvedValue([{ id: matchedInvoice.id }]);
    db.bankAccountAuditLog.create.mockResolvedValue({ id: 2 });

    await updateBuilding(1, 10, { ...newBank, oldAccountStillValid: false });

    expect(db.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        status: { in: ['UNPAID', 'PARTIAL'] },
        issuedAt: { not: null },
        contract: { room: { buildingId: 10, building: { ownerId: 1 } } },
      },
    }));
    expect(auditMock.appendInvoiceAudit).toHaveBeenCalledTimes(1);
    expect(auditMock.appendInvoiceAudit).toHaveBeenCalledWith(
      db,
      { type: 'LANDLORD', id: 1 },
      [{
        invoiceId: 101,
        action: 'PAYMENT_INSTRUCTION_CHANGED',
        payload: {
          bankBin: newBank.bankBin,
          bankAccountNo: newBank.bankAccountNo,
          bankAccountName: newBank.bankAccountName,
          previousBankBin: oldBank.bankBin,
          previousAccountNoMasked: '012****789',
        },
      }],
    );
    expect(db.bankAccountAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ oldAccountStillValid: false, affectedInvoiceCount: 1 }),
    }));
    expect(notificationsMock.notifyBatch).toHaveBeenCalledTimes(1);
    expect(notificationsMock.notifyBatch).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: 77,
        data: expect.objectContaining({ link: '/portal/invoices/101' }),
      }),
    ]);
  });

  it('countOpenInvoicesUsingCurrentBank trả 0 nếu tòa chưa có tài khoản, ngược lại đếm đúng hóa đơn hiệu lực theo tài khoản cũ', async () => {
    db.building.findFirst.mockResolvedValueOnce(tieredBuilding);
    expect(await countOpenInvoicesUsingCurrentBank(1, 10)).toEqual({ count: 0 });
    expect(db.invoice.findMany).not.toHaveBeenCalled();

    db.building.findFirst.mockResolvedValueOnce({ ...tieredBuilding, ...oldBank });
    db.invoice.findMany.mockResolvedValueOnce([
      { id: 1, period: '2026-12', issuedSnapshot: { sealed: { bankAccount: oldBank } }, contract: { room: { id: 1, name: 'P101' }, tenants: [] } },
      { id: 2, period: '2026-12', issuedSnapshot: { sealed: { bankAccount: oldBank } }, contract: { room: { id: 2, name: 'P102' }, tenants: [] } },
    ]);
    auditMock.findLatestPaymentInstruction
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(newBank);

    expect(await countOpenInvoicesUsingCurrentBank(1, 10)).toEqual({ count: 1 });
  });
});
