import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSummary, vietnamMonthRange } from './dashboard.service';

const db = vi.hoisted(() => ({
  room: { groupBy: vi.fn() },
  payment: { aggregate: vi.fn() },
  invoice: { aggregate: vi.fn(), count: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
  maintenanceRequest: { count: vi.fn(), findMany: vi.fn() },
  contract: { count: vi.fn(), findMany: vi.fn() },
  meterReading: { count: vi.fn() },
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));

const NOW = new Date('2026-11-29T03:00:00Z'); // 10h sáng 29/11/2026 giờ VN
const OWNER = 7;

beforeEach(() => {
  vi.resetAllMocks();
  db.room.groupBy.mockResolvedValue([
    { status: 'OCCUPIED', _count: { _all: 3 } },
    { status: 'VACANT', _count: { _all: 2 } },
    { status: 'MAINTENANCE', _count: { _all: 1 } },
  ]);
  db.payment.aggregate.mockResolvedValue({ _sum: { amount: 5_000_000 } });
  db.invoice.aggregate.mockResolvedValue({ _sum: { totalAmount: 9_000_000, paidAmount: 1_500_000 } });
  db.invoice.count.mockResolvedValue(2);
  db.invoice.findMany.mockResolvedValue([
    {
      id: 11,
      period: '2026-10',
      status: 'PARTIAL',
      totalAmount: 3_940_000,
      paidAmount: 1_000_000,
      dueDate: new Date('2026-11-04T17:00:00Z'),
      contract: {
        room: { id: 2, name: 'P101', building: { id: 1, name: 'Nhà A' } },
        tenants: [{ tenant: { fullName: 'Trần Thị Thuê', phone: '0987654321' } }],
      },
    },
  ]);
  db.maintenanceRequest.count.mockResolvedValue(4);
  db.maintenanceRequest.findMany.mockResolvedValue([]);
  db.contract.count.mockResolvedValue(1);
  db.contract.findMany.mockResolvedValue([]);
  db.meterReading.count.mockResolvedValue(2);
  db.invoice.groupBy.mockResolvedValue([
    { status: 'DRAFT', _count: { _all: 1 } },
    { status: 'PAID', _count: { _all: 1 } },
  ]);
});

describe('vietnamMonthRange', () => {
  it('tháng theo giờ VN: [01/11 0h, 01/12 0h)', () => {
    const { start, end } = vietnamMonthRange(NOW);
    expect(start.toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });

  it('18h UTC ngày 30/11 đã là tháng 12 ở VN', () => {
    expect(vietnamMonthRange(new Date('2026-11-30T18:00:00Z')).start.toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });
});

describe('getSummary', () => {
  it('gộp số liệu: phòng, tỷ lệ lấp đầy, đã thu, còn phải thu, quá hạn', async () => {
    const result = await getSummary(OWNER, NOW);
    expect(result.rooms).toEqual({ total: 6, VACANT: 2, OCCUPIED: 3, MAINTENANCE: 1, occupancyRate: 50 });
    expect(result.collectedThisMonth).toBe(5_000_000);
    expect(result.outstanding).toBe(7_500_000); // 9.000.000 − 1.500.000
    expect(result.overdueCount).toBe(2);
    expect(result.billing).toMatchObject({ period: '2026-11', readings: 2, generated: 2, issued: 1, paid: 1 });
    expect(result.openMaintenanceCount).toBe(4);
    expect(result.expiringContractsCount).toBe(1);
    expect(result.overdueInvoices[0]).toMatchObject({
      id: 11,
      remaining: 2_940_000,
      room: { name: 'P101' },
      primaryTenant: { fullName: 'Trần Thị Thuê' },
    });
  });

  it('chưa có dữ liệu → toàn số 0, không chia cho 0', async () => {
    db.room.groupBy.mockResolvedValue([]);
    db.payment.aggregate.mockResolvedValue({ _sum: { amount: null } });
    db.invoice.aggregate.mockResolvedValue({ _sum: { totalAmount: null, paidAmount: null } });
    const result = await getSummary(OWNER, NOW);
    expect(result.rooms.occupancyRate).toBe(0);
    expect(result.collectedThisMonth).toBe(0);
    expect(result.outstanding).toBe(0);
  });

  it('mọi truy vấn đều lọc theo ownerId', async () => {
    await getSummary(OWNER, NOW);
    const calls = [
      db.room.groupBy,
      db.payment.aggregate,
      db.invoice.aggregate,
      db.invoice.count,
      db.invoice.findMany,
      db.maintenanceRequest.count,
      db.maintenanceRequest.findMany,
      db.contract.count,
    ];
    for (const fn of calls) {
      expect(JSON.stringify(fn.mock.calls[0][0].where)).toContain(`"ownerId":${OWNER}`);
    }
  });

  it('đã thu chỉ tính thanh toán trong tháng này; quá hạn tính từ 0h hôm nay giờ VN', async () => {
    await getSummary(OWNER, NOW);
    expect(db.payment.aggregate.mock.calls[0][0].where.paidAt).toEqual({
      gte: new Date('2026-10-31T17:00:00Z'),
      lt: new Date('2026-11-30T17:00:00Z'),
    });
    expect(db.invoice.count.mock.calls[0][0].where.dueDate).toEqual({ lt: new Date('2026-11-28T17:00:00Z') });
  });
});
