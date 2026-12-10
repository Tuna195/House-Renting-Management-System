import { Prisma, type ContractStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { startOfVietnamDay } from '../../utils/invoice-overdue';
import { AppError, notFound } from '../../utils/app-error';
import type { CreateContractInput, UpdateContractInput, ListContractsQuery } from './contracts.schema';

const DAY_MS = 24 * 60 * 60 * 1000;

type ContractListRow = {
  id: number; roomId: number; status: ContractStatus; startDate: Date; endDate: Date | null; rentPrice: number;
  roomName: string; floor: number | null; buildingId: number; buildingName: string;
  tenantName: string | null; tenantPhone: string | null;
};

/** Danh sách hợp đồng lọc và phân trang ở server: 1 truy vấn trang + 1 truy vấn đếm, luôn lọc theo ownerId. */
export async function listContracts(ownerId: number, query: ListContractsQuery) {
  const { status, buildingId, floor, roomId, q, expiringWithinDays, page, pageSize } = query;
  const conditions = [Prisma.sql`b."ownerId" = ${ownerId}`];
  if (buildingId) conditions.push(Prisma.sql`r."buildingId" = ${buildingId}`);
  if (floor !== undefined) conditions.push(floor === 'unset' ? Prisma.sql`r.floor IS NULL` : Prisma.sql`r.floor = ${floor}`);
  if (roomId) conditions.push(Prisma.sql`r.id = ${roomId}`);
  if (status) conditions.push(Prisma.sql`c.status = ${status}::"ContractStatus"`);
  if (expiringWithinDays) {
    const today = startOfVietnamDay();
    const until = new Date(today.getTime() + (expiringWithinDays + 1) * DAY_MS);
    conditions.push(Prisma.sql`c.status = 'ACTIVE' AND c."endDate" >= ${today} AND c."endDate" < ${until}`);
  }
  if (q) {
    conditions.push(Prisma.sql`(strpos(invoice_search_text(r.name), invoice_search_text(${q})) > 0 OR EXISTS (
      SELECT 1 FROM "ContractTenant" ct JOIN "Tenant" t ON t.id = ct."tenantId"
      WHERE ct."contractId" = c.id AND t."ownerId" = ${ownerId}
        AND (strpos(invoice_search_text(t."fullName"), invoice_search_text(${q})) > 0 OR strpos(t.phone, ${q}) > 0)
    ))`);
  }
  const scope = Prisma.sql`FROM "Contract" c JOIN "Room" r ON r.id = c."roomId" JOIN "Building" b ON b.id = r."buildingId"
    WHERE ${Prisma.join(conditions, ' AND ')}`;
  // Cùng thứ tự cho trang con và kết quả cuối (alias c / p đều trỏ tới cột cùng tên).
  const order = (alias: Prisma.Sql) => expiringWithinDays
    ? Prisma.sql`${alias}."endDate", ${alias}.id`
    : Prisma.sql`${alias}.status, ${alias}."startDate" DESC, ${alias}.id DESC`;

  const [rows, [{ total }]] = await prisma.$transaction([
    prisma.$queryRaw<ContractListRow[]>`
      WITH page AS (
        SELECT c.id, c."roomId", c.status, c."startDate", c."endDate", c."rentPrice",
          r.name AS "roomName", r.floor, b.id AS "buildingId", b.name AS "buildingName"
        ${scope}
        ORDER BY ${order(Prisma.raw('c'))}
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
      )
      SELECT p.*, tenant."fullName" AS "tenantName", tenant.phone AS "tenantPhone"
      FROM page p
      LEFT JOIN LATERAL (
        SELECT t."fullName", t.phone FROM "ContractTenant" ct JOIN "Tenant" t ON t.id = ct."tenantId"
        WHERE ct."contractId" = p.id AND ct."isPrimary" AND t."ownerId" = ${ownerId}
        ORDER BY ct."tenantId" LIMIT 1
      ) tenant ON true
      ORDER BY ${order(Prisma.raw('p'))}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${scope}`,
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return { rows, total, page, pageSize };
}

export async function getContract(ownerId: number, id: number) {
  const contract = await prisma.contract.findFirst({
    where: { id, room: { building: { ownerId } } },
    include: {
      room: {
        select: {
          id: true,
          name: true,
          buildingId: true,
          maxOccupants: true,
          building: { select: { id: true, name: true } },
        },
      },
      tenants: {
        include: { tenant: { select: { id: true, fullName: true, phone: true } } },
      },
      services: { include: { service: true } },
    },
  });
  if (!contract) throw notFound('Hợp đồng');
  return contract;
}

export async function createContract(ownerId: number, input: CreateContractInput) {
  return await prisma.$transaction(async (tx) => {
    // 1. Kiểm tra phòng có tồn tại, thuộc quyền sở hữu và đang VACANT không
    const room = await tx.room.findFirst({
      where: {
        id: input.roomId,
        building: { ownerId }, // Bảo mật: phòng phải của chủ nhà này
      },
    });

    if (!room) throw notFound('Phòng');
    if (room.status !== 'VACANT') {
      throw new AppError(409, 'Phòng này hiện không còn trống để tạo hợp đồng');
    }

    // 2. Kiểm tra xem phòng có hợp đồng nào đang ACTIVE không (Check lại trong transaction để tránh race condition)
    const activeContract = await tx.contract.findFirst({
      where: { roomId: input.roomId, status: 'ACTIVE' },
    });
    if (activeContract) {
      throw new AppError(409, 'Phòng này đã có hợp đồng đang hiệu lực');
    }

    // 3. Kiểm tra sức chứa (maxOccupants)
    if (input.tenantIds.length > room.maxOccupants) {
      throw new AppError(400, `Phòng này chỉ cho phép tối đa ${room.maxOccupants} người`);
    }

    // 4. Kiểm tra tất cả khách thuê có thuộc quyền quản lý của chủ nhà không
    const validTenants = await tx.tenant.count({
      where: {
        id: { in: input.tenantIds },
        ownerId,
      },
    });
    if (validTenants !== input.tenantIds.length) {
      throw new AppError(400, 'Một hoặc nhiều khách thuê không hợp lệ hoặc không thuộc quyền quản lý của bạn');
    }

    // 5. Kiểm tra dịch vụ có thuộc tòa nhà của phòng không
    if (input.services.length > 0) {
      const validServices = await tx.service.count({
        where: {
          id: { in: input.services.map((s) => s.serviceId) },
          buildingId: room.buildingId,
          isActive: true,
        },
      });
      if (validServices !== input.services.length) {
        throw new AppError(400, 'Một hoặc nhiều dịch vụ không hoạt động hoặc không thuộc tòa nhà của phòng này');
      }
    }

    // Chỉ một transaction có thể chuyển phòng từ VACANT sang OCCUPIED.
    const claimedRoom = await tx.room.updateMany({
      where: { id: input.roomId, status: 'VACANT' },
      data: { status: 'OCCUPIED' },
    });
    if (claimedRoom.count !== 1) {
      throw new AppError(409, 'Phòng này hiện không còn trống để tạo hợp đồng');
    }

    // 6. Tạo hợp đồng và các bảng liên quan
    const contract = await tx.contract.create({
      data: {
        roomId: input.roomId,
        startDate: input.startDate,
        endDate: input.endDate,
        rentPrice: input.rentPrice,
        deposit: input.deposit,
        // Tạo danh sách người ở
        tenants: {
          create: input.tenantIds.map((id) => ({
            tenantId: id,
            isPrimary: id === input.primaryTenantId,
          })),
        },
        // Tạo danh sách dịch vụ đi kèm
        services: {
          create: input.services.map((s) => ({
            serviceId: s.serviceId,
            quantity: s.quantity,
          })),
        },
      },
      include: {
        tenants: true,
        services: true,
      },
    });

    return contract;
  });
}

export async function updateContract(ownerId: number, id: number, input: UpdateContractInput) {
  return await prisma.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id, room: { building: { ownerId } } },
      include: {
        room: { select: { buildingId: true, maxOccupants: true } },
        tenants: { select: { tenantId: true, isPrimary: true } },
        services: { select: { serviceId: true, service: { select: { buildingId: true } } } },
      },
    });
    if (!contract) throw notFound('Hợp đồng');
    const startDate = input.startDate ?? contract.startDate;
    const endDate = input.endDate !== undefined ? input.endDate : contract.endDate;
    if (endDate && endDate < startDate) {
      throw new AppError(400, 'Ngày kết thúc phải từ ngày bắt đầu trở đi');
    }

    if (input.tenantIds !== undefined || input.primaryTenantId !== undefined) {
      const tenantIds = input.tenantIds ?? contract.tenants.map(({ tenantId }) => tenantId);
      if (tenantIds.length === 0) throw new AppError(400, 'Cần ít nhất 1 người ở');
      if (tenantIds.length > contract.room.maxOccupants) {
        throw new AppError(400, `Phòng này chỉ cho phép tối đa ${contract.room.maxOccupants} người`);
      }

      const validTenants = await tx.tenant.count({ where: { id: { in: tenantIds }, ownerId } });
      if (validTenants !== tenantIds.length) {
        throw new AppError(400, 'Một hoặc nhiều khách thuê không hợp lệ hoặc không thuộc quyền quản lý của bạn');
      }

      const currentPrimaryId = contract.tenants.find(({ isPrimary }) => isPrimary)?.tenantId;
      const primaryTenantId = input.primaryTenantId
        ?? (currentPrimaryId && tenantIds.includes(currentPrimaryId) ? currentPrimaryId : tenantIds[0]);
      if (!tenantIds.includes(primaryTenantId)) {
        throw new AppError(400, 'Người đại diện phải nằm trong danh sách người ở');
      }

      await tx.contractTenant.deleteMany({ where: { contractId: id } });
      await tx.contractTenant.createMany({
        data: tenantIds.map((tenantId) => ({
          contractId: id,
          tenantId,
          isPrimary: tenantId === primaryTenantId,
        })),
      });
    }

    if (input.services) {
      const currentServices = new Map(
        contract.services.map(({ serviceId, service }) => [serviceId, service.buildingId]),
      );
      const newServiceIds = input.services
        .filter(({ serviceId }) => !currentServices.has(serviceId))
        .map(({ serviceId }) => serviceId);
      const validNewServices = newServiceIds.length === 0
        ? 0
        : await tx.service.count({
            where: {
              id: { in: newServiceIds },
              buildingId: contract.room.buildingId,
              isActive: true,
            },
          });
      const invalidExistingService = input.services.some(({ serviceId }) => {
        const buildingId = currentServices.get(serviceId);
        return buildingId !== undefined && buildingId !== contract.room.buildingId;
      });
      if (validNewServices !== newServiceIds.length || invalidExistingService) {
        throw new AppError(400, 'Một hoặc nhiều dịch vụ không hoạt động hoặc không thuộc tòa nhà của hợp đồng');
      }

      await tx.contractService.deleteMany({ where: { contractId: id } });
      if (input.services.length > 0) {
        await tx.contractService.createMany({
          data: input.services.map((service) => ({
            contractId: id,
            serviceId: service.serviceId,
            quantity: service.quantity,
          })),
        });
      }
    }

    return tx.contract.update({
      where: { id },
      data: {
        ...(input.startDate !== undefined && { startDate: input.startDate }),
        ...(input.endDate !== undefined && { endDate: input.endDate }),
        ...(input.rentPrice !== undefined && { rentPrice: input.rentPrice }),
        ...(input.deposit !== undefined && { deposit: input.deposit }),
      },
    });
  });
}

export async function deleteContract(ownerId: number, id: number) {
  return await prisma.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id, room: { building: { ownerId } } },
      include: { invoices: true },
    });
    if (!contract) throw notFound('Hợp đồng');

    // Chặn xóa nếu đã có hóa đơn
    if (contract.invoices.length > 0) {
      throw new AppError(409, 'Không thể xóa hợp đồng đã phát sinh hóa đơn');
    }

    // Nếu hợp đồng đang ACTIVE, khi xóa phải trả phòng về VACANT
    if (contract.status === 'ACTIVE') {
      await tx.room.update({
        where: { id: contract.roomId },
        data: { status: 'VACANT' },
      });
    }

    // Xóa hợp đồng (Prisma sẽ tự cascade xóa ContractTenant và ContractService nếu schema có onDelete: Cascade)
    await tx.contract.delete({ where: { id } });
  });
}

/**
 * ⭐ KẾT THÚC HỢP ĐỒNG (Theo yêu cầu file)
 */
export async function endContract(ownerId: number, id: number, endDate: Date) {
  return await prisma.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id, room: { building: { ownerId } } },
    });
    if (!contract) throw notFound('Hợp đồng');
    if (contract.status !== 'ACTIVE') {
      throw new AppError(400, 'Chỉ có thể kết thúc hợp đồng đang hiệu lực');
    }
    if (endDate < contract.startDate) {
      throw new AppError(400, 'Ngày kết thúc phải từ ngày bắt đầu trở đi');
    }

    // Cập nhật hợp đồng thành ENDED
    const updated = await tx.contract.update({
      where: { id },
      data: { status: 'ENDED', endDate },
    });

    // Trả phòng về VACANT
    await tx.room.update({
      where: { id: contract.roomId },
      data: { status: 'VACANT' },
    });

    return updated;
  });
}
