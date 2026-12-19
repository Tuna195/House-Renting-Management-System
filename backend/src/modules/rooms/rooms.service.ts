import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError, notFound } from '../../utils/app-error';
import { overdueInvoiceWhere } from '../../utils/invoice-overdue';
import { getBuilding } from '../buildings/buildings.service';
import type { CreateRoomInput, ListRoomsQuery, RoomOptionsQuery, UpdateRoomInput } from './rooms.schema';

// Phòng KHÔNG có ownerId → kiểm tra quyền gián tiếp qua tòa nhà: room.building.ownerId.
// Mọi truy vấn đều phải có điều kiện `building: { ownerId }`.

export async function listRooms(ownerId: number, query: ListRoomsQuery) {
  const where = {
    building: { ownerId },
    ...(query.buildingId && { buildingId: query.buildingId }),
    ...(query.status && { status: query.status }),
  };

  const [rooms, overdue, maintenance] = await Promise.all([
    prisma.room.findMany({
      where,
      orderBy: [{ buildingId: 'asc' }, { name: 'asc' }],
      include: {
        building: { select: { id: true, name: true } },
        // Người đại diện của hợp đồng đang hiệu lực (dùng cho Sơ đồ phòng và bảng Phòng)
        contracts: {
          where: { status: 'ACTIVE' },
          orderBy: { id: 'asc' },
          select: {
            endDate: true,
            tenants: {
              where: { isPrimary: true },
              select: { tenant: { select: { id: true, fullName: true, phone: true } } },
            },
          },
        },
      },
    }),
    // Một truy vấn lấy luôn các phòng có hóa đơn quá hạn (kể cả của hợp đồng cũ chưa trả hết)
    prisma.invoice.findMany({
      where: { ...overdueInvoiceWhere(), contract: { room: where } },
      select: { dueDate: true, totalAmount: true, paidAmount: true, contract: { select: { roomId: true } } },
    }),
    prisma.maintenanceRequest.groupBy({
      by: ['roomId'],
      where: { room: where, status: 'OPEN' },
      _count: { _all: true },
    }),
  ]);

  const overdueByRoom = new Map<number, { since: Date; balance: number }>();
  for (const invoice of overdue) {
    const roomId = invoice.contract.roomId;
    const amount = invoice.totalAmount - invoice.paidAmount;
    const prior = overdueByRoom.get(roomId);
    overdueByRoom.set(roomId, {
      since: prior && prior.since < invoice.dueDate ? prior.since : invoice.dueDate,
      balance: (prior?.balance ?? 0) + amount,
    });
  }
  const maintenanceByRoom = new Map(maintenance.map(({ roomId, _count }) => [roomId, _count._all]));
  return rooms.map(({ contracts, ...room }) => ({
    ...room,
    primaryTenant: contracts[0]?.tenants[0]?.tenant ?? null,
    hasOverdueInvoice: overdueByRoom.has(room.id),
    overdue: overdueByRoom.get(room.id) ?? null,
    contractEndDate: contracts[0]?.endDate ?? null,
    openMaintenanceCount: maintenanceByRoom.get(room.id) ?? 0,
  }));
}

/** Các tầng có phòng trong tòa nhà; null (chưa gán tầng) xếp cuối. */
export async function listRoomFloors(ownerId: number, buildingId: number) {
  const rows = await prisma.room.findMany({
    where: { buildingId, building: { ownerId } },
    distinct: ['floor'],
    select: { floor: true },
    orderBy: { floor: 'asc' },
  });
  return rows.map(({ floor }) => floor);
}

const ROOM_OPTION_LIMIT = 20;

/** Gợi ý cho ô tìm phòng: lọc theo tòa nhà/tầng/trạng thái, tìm không dấu, tối đa 20 phòng. */
export function listRoomOptions(ownerId: number, { buildingId, floor, status, q, roomId }: RoomOptionsQuery) {
  const floorFilter = floor === undefined ? Prisma.empty
    : floor === 'unset' ? Prisma.sql`AND r.floor IS NULL` : Prisma.sql`AND r.floor = ${floor}`;
  const statusFilter = status ? Prisma.sql`AND r.status = ${status}::"RoomStatus"` : Prisma.empty;
  const keepSelected = roomId ? Prisma.sql`OR r.id = ${roomId}` : Prisma.empty;
  return prisma.$queryRaw<{ id: number; name: string; floor: number | null; baseRent: number; maxOccupants: number }[]>`
    SELECT r.id, r.name, r.floor, r."baseRent", r."maxOccupants"
    FROM "Room" r JOIN "Building" b ON b.id = r."buildingId"
    WHERE b.id = ${buildingId} AND b."ownerId" = ${ownerId} ${floorFilter} ${statusFilter}
      AND (strpos(invoice_search_text(r.name), invoice_search_text(${q})) > 0 ${keepSelected})
    ORDER BY r.id = ${roomId ?? 0} DESC, r.name, r.id
    LIMIT ${ROOM_OPTION_LIMIT}`;
}

export async function getRoom(ownerId: number, id: number) {
  const room = await prisma.room.findFirst({
    where: { id, building: { ownerId } },
    include: {
      building: { select: { id: true, name: true, address: true } },
      // Hợp đồng đang hiệu lực (nếu có) kèm danh sách người ở và dịch vụ đang dùng
      contracts: {
        where: { status: 'ACTIVE' },
        include: {
          tenants: {
            orderBy: { isPrimary: 'desc' }, // người đại diện lên đầu
            include: { tenant: { select: { id: true, fullName: true, phone: true } } },
          },
          services: { include: { service: true } },
        },
      },
      // 6 kỳ chỉ số gần nhất ("YYYY-MM" sắp xếp theo chuỗi đúng thứ tự thời gian)
      meterReadings: { orderBy: { period: 'desc' }, take: 6 },
      _count: { select: { contracts: true } },
    },
  });
  if (!room) throw notFound('phòng');

  const { contracts, ...rest } = room;
  return { ...rest, currentContract: contracts[0] ?? null };
}

// Báo lỗi dễ hiểu thay vì lỗi P2002 chung chung "Dữ liệu bị trùng"
async function ensureNameAvailable(buildingId: number, name: string, exceptId?: number) {
  const existing = await prisma.room.findFirst({
    where: { buildingId, name, ...(exceptId && { NOT: { id: exceptId } }) },
  });
  if (existing) throw new AppError(409, 'Tên phòng đã tồn tại trong tòa nhà này');
}

export async function createRoom(ownerId: number, input: CreateRoomInput) {
  await getBuilding(ownerId, input.buildingId); // tòa nhà phải là của mình, không thì 404
  await ensureNameAvailable(input.buildingId, input.name);
  return prisma.room.create({ data: input });
}

export async function updateRoom(ownerId: number, id: number, input: UpdateRoomInput) {
  const room = await getRoom(ownerId, id);
  if (input.name && input.name !== room.name) {
    await ensureNameAvailable(room.buildingId, input.name, id);
  }
  if (input.status && room.status === 'OCCUPIED') {
    throw new AppError(409, 'Phòng đang có người thuê, không thể đổi trạng thái');
  }
  return prisma.room.update({ where: { id }, data: input });
}

export async function deleteRoom(ownerId: number, id: number) {
  const room = await getRoom(ownerId, id);
  if (room._count.contracts > 0) {
    throw new AppError(409, 'Phòng đã từng có hợp đồng, không thể xóa');
  }
  await prisma.room.delete({ where: { id } });
}
