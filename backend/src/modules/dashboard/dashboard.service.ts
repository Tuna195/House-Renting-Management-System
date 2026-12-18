import { prisma } from '../../lib/prisma';
import { overdueInvoiceWhere } from '../../utils/invoice-overdue';

// Số liệu trang Tổng quan của chủ nhà. Chỉ đọc, không ghi.
// BẢO MẬT: mọi truy vấn đều lọc theo ownerId, gián tiếp qua tòa nhà:
//   phòng      → building.ownerId
//   hóa đơn    → contract.room.building.ownerId
//   thanh toán → invoice.contract.room.building.ownerId

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const EXPIRING_DAYS = 30; // hợp đồng hết hạn trong 30 ngày tới → "sắp hết hạn"
const LIST_SIZE = 5;

/** [0h ngày 1 tháng này, 0h ngày 1 tháng sau) theo giờ Việt Nam — để cộng "đã thu tháng này" */
export function vietnamMonthRange(now: Date = new Date()) {
  const vn = new Date(now.getTime() + VIETNAM_OFFSET_MS); // đọc các trường UTC của vn = giờ VN
  const year = vn.getUTCFullYear();
  const month = vn.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month, 1) - VIETNAM_OFFSET_MS),
    end: new Date(Date.UTC(year, month + 1, 1) - VIETNAM_OFFSET_MS),
  };
}

export async function getSummary(ownerId: number, now: Date = new Date()) {
  const ownInvoice = { contract: { room: { building: { ownerId } } } };
  const unpaidWhere = { ...ownInvoice, status: { in: ['UNPAID' as const, 'PARTIAL' as const] } };
  const overdueWhere = { ...ownInvoice, ...overdueInvoiceWhere(now) };
  const openMaintenanceWhere = {
    room: { building: { ownerId } },
    status: { in: ['OPEN' as const, 'IN_PROGRESS' as const] },
  };
  const month = vietnamMonthRange(now);

  // Các truy vấn độc lập với nhau → chạy song song cho nhanh
  const [
    roomGroups,
    collected,
    unpaid,
    overdueCount,
    overdueInvoices,
    openMaintenanceCount,
    recentMaintenance,
    expiringContractsCount,
  ] = await Promise.all([
    prisma.room.groupBy({ by: ['status'], where: { building: { ownerId } }, _count: { _all: true } }),
    prisma.payment.aggregate({
      where: { invoice: ownInvoice, paidAt: { gte: month.start, lt: month.end } },
      _sum: { amount: true },
    }),
    // Prisma không cộng được biểu thức (totalAmount − paidAmount) → lấy 2 tổng rồi trừ
    prisma.invoice.aggregate({ where: unpaidWhere, _sum: { totalAmount: true, paidAmount: true } }),
    prisma.invoice.count({ where: overdueWhere }),
    prisma.invoice.findMany({
      where: overdueWhere,
      orderBy: { dueDate: 'asc' }, // quá hạn lâu nhất lên đầu
      take: LIST_SIZE,
      select: {
        id: true,
        period: true,
        status: true,
        totalAmount: true,
        paidAmount: true,
        dueDate: true,
        contract: {
          select: {
            room: { select: { id: true, name: true, building: { select: { id: true, name: true } } } },
            tenants: { where: { isPrimary: true }, select: { tenant: { select: { fullName: true, phone: true } } } },
          },
        },
      },
    }),
    prisma.maintenanceRequest.count({ where: openMaintenanceWhere }),
    prisma.maintenanceRequest.findMany({
      where: openMaintenanceWhere,
      orderBy: { createdAt: 'desc' },
      take: LIST_SIZE,
      select: {
        id: true,
        title: true,
        status: true,
        createdAt: true,
        room: { select: { id: true, name: true, building: { select: { name: true } } } },
      },
    }),
    prisma.contract.count({
      where: {
        room: { building: { ownerId } },
        status: 'ACTIVE',
        endDate: { gte: now, lte: new Date(now.getTime() + EXPIRING_DAYS * DAY_MS) },
      },
    }),
  ]);

  const rooms = { total: 0, VACANT: 0, OCCUPIED: 0, MAINTENANCE: 0 };
  for (const g of roomGroups) {
    rooms[g.status] = g._count._all;
    rooms.total += g._count._all;
  }

  return {
    rooms: {
      ...rooms,
      occupancyRate: rooms.total ? Math.round((rooms.OCCUPIED / rooms.total) * 100) : 0, // % làm tròn
    },
    collectedThisMonth: collected._sum.amount ?? 0,
    outstanding: (unpaid._sum.totalAmount ?? 0) - (unpaid._sum.paidAmount ?? 0),
    overdueCount,
    openMaintenanceCount,
    expiringContractsCount,
    overdueInvoices: overdueInvoices.map(({ contract, ...invoice }) => ({
      ...invoice,
      remaining: invoice.totalAmount - invoice.paidAmount,
      room: contract.room,
      primaryTenant: contract.tenants[0]?.tenant ?? null,
    })),
    recentMaintenance,
  };
}
