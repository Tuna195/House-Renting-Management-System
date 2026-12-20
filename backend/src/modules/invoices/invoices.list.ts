import { Prisma, type InvoiceStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/app-error';
import { startOfVietnamDay } from '../../utils/invoice-overdue';
import type { InvoiceFilters } from './invoices.schema';

const debtStatuses = Prisma.sql`('UNPAID', 'PARTIAL')`;

type Row = {
  id: number; status: InvoiceStatus; totalAmount: number; paidAmount: number;
  paymentCode: string; createdAt: Date; dueDate: Date; settledAt: Date | null;
  roomName: string; buildingName: string; tenantName: string | null;
};

type Totals = {
  total: number; draft: number; due: number; overdue: number; partial: number; paid: number; cancelled: number;
  invoiced: number; collected: number; remaining: number;
  filteredInvoiced: number; filteredCollected: number; filteredRemaining: number;
};

export async function requireInvoiceBuilding(ownerId: number, buildingId: number) {
  if (!await prisma.building.findFirst({ where: { id: buildingId, ownerId }, select: { id: true } })) {
    throw new AppError(404, 'Không tìm thấy tòa nhà');
  }
}

export async function listInvoices(ownerId: number, { buildingId, period, status, q, floor, roomId, page, pageSize }: InvoiceFilters) {
  if (buildingId !== undefined) await requireInvoiceBuilding(ownerId, buildingId);
  const buildingFilter = buildingId === undefined ? Prisma.empty : Prisma.sql`AND b.id = ${buildingId}`;
  const scope = Prisma.sql`FROM "Room" r
    JOIN "Building" b ON b.id = r."buildingId"
    JOIN "Contract" c ON c."roomId" = r.id
    JOIN "Invoice" i ON i."contractId" = c.id
    WHERE b."ownerId" = ${ownerId} AND i.period = ${period} ${buildingFilter}`;
  const today = startOfVietnamDay();
  const overdue = Prisma.sql`i.status IN ${debtStatuses} AND i."dueDate" < ${today}`;
  const statusFilter = status === 'ACTIVE' ? Prisma.sql`i.status <> 'CANCELLED'`
    : status === 'DUE' ? Prisma.sql`i.status IN ${debtStatuses}`
      : status === 'OVERDUE' ? overdue : Prisma.sql`i.status = ${status}::"InvoiceStatus"`;
  const floorFilter = floor === undefined ? Prisma.empty
    : floor === 'unset' ? Prisma.sql`AND r.floor IS NULL` : Prisma.sql`AND r.floor = ${floor}`;
  const roomFilter = roomId ? Prisma.sql`AND r.id = ${roomId}` : Prisma.empty;
  const searchFilter = q ? Prisma.sql`AND (
    strpos(invoice_search_text(r.name), invoice_search_text(${q})) > 0 OR EXISTS (
      SELECT 1 FROM "ContractTenant" ct JOIN "Tenant" t ON t.id = ct."tenantId"
      WHERE ct."contractId" = c.id AND ct."isPrimary" AND t."ownerId" = ${ownerId}
        AND strpos(invoice_search_text(t."fullName"), invoice_search_text(${q})) > 0
    )
  )` : Prisma.empty;

  const visible = Prisma.sql`${statusFilter} ${floorFilter} ${roomFilter} ${searchFilter}`;
  const [rows, [totals]] = await prisma.$transaction([
    prisma.$queryRaw<Row[]>`
      WITH page AS (
        SELECT i.id, i.status, i."totalAmount", i."paidAmount", i."paymentCode", i."createdAt", i."dueDate",
          c.id AS "contractId", r.name AS "roomName", b.name AS "buildingName",
          CASE WHEN i.status IN ${debtStatuses} AND i."dueDate" < ${today} THEN 0
            WHEN i.status IN ${debtStatuses} THEN 1 WHEN i.status = 'DRAFT' THEN 2
            WHEN i.status = 'PAID' THEN 3 ELSE 4 END AS priority
        ${scope} AND ${visible}
        ORDER BY priority, i."dueDate", r.name, i.id
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
      )
      SELECT p.id, p.status, p."totalAmount", p."paidAmount", p."paymentCode", p."createdAt", p."dueDate", p."roomName", p."buildingName",
        tenant."fullName" AS "tenantName", settlement."settledAt"
      FROM page p
      LEFT JOIN LATERAL (
        SELECT t."fullName" FROM "ContractTenant" ct JOIN "Tenant" t ON t.id = ct."tenantId"
        WHERE ct."contractId" = p."contractId" AND ct."isPrimary" AND t."ownerId" = ${ownerId}
        ORDER BY ct."tenantId" LIMIT 1
      ) tenant ON true
      LEFT JOIN LATERAL (
        SELECT payment_date AS "settledAt" FROM (
          SELECT pay."paidAt" AS payment_date, pay.id,
            sum(pay.amount) OVER (ORDER BY pay."paidAt", pay.id) AS running_total
          FROM "Payment" pay
          WHERE pay."invoiceId" = p.id AND p.status = 'PAID' AND p."totalAmount" > 0
        ) payments WHERE running_total >= p."totalAmount" ORDER BY payment_date, id LIMIT 1
      ) settlement ON true
      ORDER BY p.priority, p."dueDate", p."roomName", p.id`,
    prisma.$queryRaw<Totals[]>`
      SELECT count(*) FILTER (WHERE ${visible})::int AS total,
        count(*) FILTER (WHERE i.status = 'DRAFT')::int AS draft,
        count(*) FILTER (WHERE i.status IN ${debtStatuses})::int AS due,
        count(*) FILTER (WHERE ${overdue})::int AS overdue,
        count(*) FILTER (WHERE i.status = 'PARTIAL')::int AS partial,
        count(*) FILTER (WHERE i.status = 'PAID')::int AS paid,
        count(*) FILTER (WHERE i.status = 'CANCELLED')::int AS cancelled,
        coalesce(sum(i."totalAmount") FILTER (WHERE i.status IN ('UNPAID', 'PARTIAL', 'PAID')), 0)::float8 AS invoiced,
        coalesce(sum(i."paidAmount") FILTER (WHERE i.status IN ('UNPAID', 'PARTIAL', 'PAID')), 0)::float8 AS collected,
        coalesce(sum(greatest(i."totalAmount" - i."paidAmount", 0)) FILTER (WHERE i.status IN ${debtStatuses}), 0)::float8 AS remaining,
        coalesce(sum(i."totalAmount") FILTER (WHERE (${visible}) AND i.status IN ('UNPAID', 'PARTIAL', 'PAID')), 0)::float8 AS "filteredInvoiced",
        coalesce(sum(i."paidAmount") FILTER (WHERE (${visible}) AND i.status IN ('UNPAID', 'PARTIAL', 'PAID')), 0)::float8 AS "filteredCollected",
        coalesce(sum(greatest(i."totalAmount" - i."paidAmount", 0)) FILTER (WHERE (${visible}) AND i.status IN ${debtStatuses}), 0)::float8 AS "filteredRemaining"
      ${scope}`,
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const { total, filteredInvoiced, filteredCollected, filteredRemaining, ...summary } = totals;
  return { rows, total, summary, filteredTotals: { invoiced: filteredInvoiced, collected: filteredCollected, remaining: filteredRemaining }, page, pageSize };
}

/** Xuất cùng tập dữ liệu và cùng thứ tự với sổ hóa đơn trong một snapshot. */
export async function exportInvoices(ownerId: number, filters: InvoiceFilters) {
  // Một tiêu đề và tối đa 1.048.575 dòng dữ liệu trong một worksheet Excel.
  const result = await listInvoices(ownerId, { ...filters, page: 1, pageSize: 1_048_575 });
  if (result.total > result.rows.length) throw new AppError(400, 'Danh sách quá lớn. Chọn thêm bộ lọc rồi xuất lại.');
  return result.rows;
}

// Bằng giới hạn số phòng chọn được trong một lần tạo hóa đơn (schema ROOMS .max(500)): ô chọn phòng phải liệt kê đủ cả tòa.
const ROOM_OPTION_LIMIT = 500;

export async function invoiceRoomOptions(ownerId: number, buildingId: number, q: string) {
  await requireInvoiceBuilding(ownerId, buildingId);
  return prisma.$queryRaw<{ id: number; name: string }[]>`
    SELECT r.id, r.name FROM "Room" r JOIN "Building" b ON b.id = r."buildingId"
    WHERE b.id = ${buildingId} AND b."ownerId" = ${ownerId}
      AND strpos(invoice_search_text(r.name), invoice_search_text(${q})) > 0
    ORDER BY r.floor NULLS LAST, r.name, r.id LIMIT ${ROOM_OPTION_LIMIT}`;
}
