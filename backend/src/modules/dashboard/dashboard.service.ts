import { Prisma } from '@prisma/client';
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

export async function getRevenue(ownerId: number, now: Date = new Date(), buildingId?: number) {
  const vietnamNow = new Date(now.getTime() + VIETNAM_OFFSET_MS);
  const months = Array.from({ length: 6 }, (_, index) =>
    new Date(Date.UTC(vietnamNow.getUTCFullYear(), vietnamNow.getUTCMonth() + index - 5, 1)));
  const start = new Date(months[0].getTime() - VIETNAM_OFFSET_MS);
  const { end } = vietnamMonthRange(now);
  const totals = await prisma.$queryRaw<{ period: string; amount: bigint }[]>`
    SELECT to_char(p."paidAt" + interval '7 hours', 'YYYY-MM') AS period, SUM(p.amount) AS amount
    FROM "Payment" p
    JOIN "Invoice" i ON i.id = p."invoiceId"
    JOIN "Contract" c ON c.id = i."contractId"
    JOIN "Room" r ON r.id = c."roomId"
    JOIN "Building" b ON b.id = r."buildingId"
    WHERE b."ownerId" = ${ownerId} AND p."paidAt" >= ${start} AND p."paidAt" < ${end}
      ${buildingId === undefined ? Prisma.empty : Prisma.sql`AND b.id = ${buildingId}`}
    GROUP BY 1`;
  const byMonth = new Map(totals.map(({ period, amount }) => [period, Number(amount)]));
  return months.map((date) => {
    const period = date.toISOString().slice(0, 7);
    return { period, amount: byMonth.get(period) ?? 0 };
  });
}

export async function getSummary(ownerId: number, now: Date = new Date(), buildingId?: number) {
  const roomScope = { building: { ownerId }, buildingId };
  const ownInvoice = { contract: { room: roomScope } };
  const unpaidWhere = { ...ownInvoice, status: { in: ['UNPAID' as const, 'PARTIAL' as const] } };
  const overdueWhere = { ...ownInvoice, ...overdueInvoiceWhere(now) };
  const openMaintenanceWhere = {
    room: roomScope,
    status: { in: ['OPEN' as const, 'IN_PROGRESS' as const] },
  };
  const month = vietnamMonthRange(now);
  const period = new Date(now.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 7);
  const expiringWhere = {
    room: roomScope,
    status: 'ACTIVE' as const,
    endDate: { gte: now, lte: new Date(now.getTime() + EXPIRING_DAYS * DAY_MS) },
  };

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
    overdue,
    expiringContracts,
    readings,
    billingInvoices,
  ] = await Promise.all([
    prisma.room.groupBy({ by: ['status'], where: roomScope, _count: { _all: true } }),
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
    prisma.contract.count({ where: expiringWhere }),
    prisma.invoice.aggregate({ where: overdueWhere, _sum: { totalAmount: true, paidAmount: true } }),
    prisma.contract.findMany({
      where: expiringWhere,
      orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
      take: LIST_SIZE,
      select: {
        id: true,
        endDate: true,
        room: { select: { name: true } },
        tenants: { where: { isPrimary: true }, select: { tenant: { select: { fullName: true } } } },
      },
    }),
    prisma.meterReading.count({ where: { period, room: { ...roomScope, status: 'OCCUPIED' } } }),
    prisma.invoice.groupBy({
      by: ['status'],
      where: { ...ownInvoice, period, status: { not: 'CANCELLED' } },
      _count: { _all: true },
    }),
  ]);

  const rooms = { total: 0, VACANT: 0, OCCUPIED: 0, MAINTENANCE: 0 };
  for (const g of roomGroups) {
    rooms[g.status] = g._count._all;
    rooms.total += g._count._all;
  }
  const generated = billingInvoices.reduce((count, group) => count + group._count._all, 0);
  const drafts = billingInvoices.find(({ status }) => status === 'DRAFT')?._count._all ?? 0;
  const paid = billingInvoices.find(({ status }) => status === 'PAID')?._count._all ?? 0;

  return {
    rooms: {
      ...rooms,
      occupancyRate: rooms.total ? Math.round((rooms.OCCUPIED / rooms.total) * 100) : 0, // % làm tròn
    },
    collectedThisMonth: collected._sum.amount ?? 0,
    outstanding: (unpaid._sum.totalAmount ?? 0) - (unpaid._sum.paidAmount ?? 0),
    overdueCount,
    overdueBalance: (overdue._sum.totalAmount ?? 0) - (overdue._sum.paidAmount ?? 0),
    openMaintenanceCount,
    expiringContractsCount,
    expiringContracts: expiringContracts.map(({ tenants, room, ...contract }) => ({
      ...contract, roomName: room.name, tenantName: tenants[0]?.tenant.fullName ?? null,
    })),
    billing: { period, deadline: month.end, readings, generated, issued: generated - drafts, paid },
    overdueInvoices: overdueInvoices.map(({ contract, ...invoice }) => ({
      ...invoice,
      remaining: invoice.totalAmount - invoice.paidAmount,
      room: contract.room,
      primaryTenant: contract.tenants[0]?.tenant ?? null,
    })),
    recentMaintenance,
  };
}
