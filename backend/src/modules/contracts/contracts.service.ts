import { Prisma, type ContractStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { startOfVietnamDay } from '../../utils/invoice-overdue';
import { AppError, notFound } from '../../utils/app-error';
import { notifyBatch } from '../notifications/notifications.service';
import {
  appendContractAudit, billedDateViolation, change, overlapMessage, rangesOverlap, vnDateText, vnDay, type ContractChange,
} from './contract-audit';
import type { CreateContractInput, EndContractInput, UpdateContractInput, ListContractsQuery } from './contracts.schema';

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

type Tx = Prisma.TransactionClient;
type DateRange = { startDate: Date; endDate: Date | null };

/** Khoảng thời gian không được trùng với hợp đồng khác (chưa hủy) của cùng phòng. */
async function assertNoOverlap(tx: Tx, roomId: number, range: DateRange, exceptContractId?: number) {
  const others = await tx.contract.findMany({
    where: { roomId, status: { in: ['ACTIVE', 'ENDED'] }, ...(exceptContractId && { id: { not: exceptContractId } }) },
    select: { startDate: true, endDate: true },
  });
  const clash = others.find((other) => rangesOverlap(range, other));
  if (clash) throw new AppError(409, overlapMessage(clash));
}

/** Kỳ gần nhất đã có hóa đơn chưa hủy (kể cả nháp) của hợp đồng. */
async function lastBilledPeriod(tx: Tx, contractId: number) {
  const invoice = await tx.invoice.findFirst({
    where: { contractId, status: { not: 'CANCELLED' } },
    orderBy: { period: 'desc' },
    select: { period: true },
  });
  return invoice?.period ?? null;
}

const tenantList = (names: string[]) => (names.length ? names.join(', ') : null);
const serviceText = ({ name, quantity }: { name: string; quantity: number }) => (quantity > 1 ? `${name} × ${quantity}` : name);

/** Báo khách có tài khoản trong hợp đồng; lỗi thông báo không làm hỏng thao tác đã commit. */
async function notifyContractTenants(contractId: number, title: string, body: string) {
  try {
    const rows = await prisma.contractTenant.findMany({
      where: { contractId, tenant: { userId: { not: null } } },
      select: { tenant: { select: { userId: true } } },
    });
    await notifyBatch(rows.flatMap(({ tenant }) => (tenant.userId === null ? [] : [{
      userId: tenant.userId,
      data: { title, body, link: '/portal/contract' },
    }])));
  } catch (error) {
    console.error('Lỗi gửi thông báo hợp đồng:', error);
  }
}

function describeChanges(changes: ContractChange[]) {
  return changes.map(({ label }) => label.toLowerCase()).join(', ');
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
    // Lùi ngày bắt đầu không được chồng lên thời gian của hợp đồng cũ đã kết thúc.
    await assertNoOverlap(tx, input.roomId, { startDate: input.startDate, endDate: input.endDate ?? null });

    // 3. Kiểm tra sức chứa (maxOccupants)
    if (input.tenantIds.length > room.maxOccupants) {
      throw new AppError(400, `Phòng này chỉ cho phép tối đa ${room.maxOccupants} người`);
    }

    // 4. Kiểm tra tất cả khách thuê có thuộc quyền quản lý của chủ nhà không
    const validTenants = await tx.tenant.findMany({
      where: { id: { in: input.tenantIds }, ownerId },
      select: { id: true, fullName: true },
    });
    if (validTenants.length !== input.tenantIds.length) {
      throw new AppError(400, 'Một hoặc nhiều khách thuê không hợp lệ hoặc không thuộc quyền quản lý của bạn');
    }

    // 5. Kiểm tra dịch vụ có thuộc tòa nhà của phòng không
    const validServices = input.services.length === 0 ? [] : await tx.service.findMany({
      where: {
        id: { in: input.services.map((s) => s.serviceId) },
        buildingId: room.buildingId,
        isActive: true,
      },
      select: { id: true, name: true },
    });
    if (validServices.length !== input.services.length) {
      throw new AppError(400, 'Một hoặc nhiều dịch vụ không hoạt động hoặc không thuộc tòa nhà của phòng này');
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
        moveInElectric: input.moveInElectric ?? null,
        moveInWater: input.moveInWater ?? null,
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

    const tenantName = new Map(validTenants.map(({ id, fullName }) => [id, fullName]));
    const serviceName = new Map(validServices.map(({ id, name }) => [id, name]));
    await appendContractAudit(tx, {
      contractId: contract.id, roomId: contract.roomId, action: 'CREATED', actorId: ownerId,
      changes: [
        change('room', null, room.name),
        change('startDate', null, vnDateText(contract.startDate)),
        change('endDate', null, vnDateText(contract.endDate)),
        change('rentPrice', null, contract.rentPrice),
        change('deposit', null, contract.deposit),
        change('tenants', null, tenantList(input.tenantIds.map((id) => tenantName.get(id) ?? `#${id}`))),
        change('primaryTenant', null, tenantName.get(input.primaryTenantId) ?? null),
        change('services', null, tenantList(input.services.map(({ serviceId, quantity }) =>
          serviceText({ name: serviceName.get(serviceId) ?? `#${serviceId}`, quantity })))),
        change('moveInElectric', null, contract.moveInElectric),
        change('moveInWater', null, contract.moveInWater),
      ],
    });

    return contract;
  });
}

/**
 * Sửa hợp đồng — quy tắc (xem thêm contract-audit.ts):
 * - Chỉ sửa hợp đồng ĐANG HIỆU LỰC; hợp đồng đã kết thúc/hủy giữ nguyên để đối chiếu.
 * - Bắt buộc lý do; mọi trường thay đổi được ghi giá trị cũ → mới vào ContractAuditLog (chỉ thêm, không sửa/xóa được).
 * - Đã có hóa đơn: không đổi ngày bắt đầu; ngày kết thúc không được lùi vào kỳ đã lập hóa đơn.
 * - Khoảng ngày mới không được trùng hợp đồng khác của phòng.
 * - Giá thuê, tiền cọc, người ở, dịch vụ được sửa; chỉ áp dụng cho hóa đơn tạo sau đó.
 * - Khách có tài khoản nhận thông báo kèm lý do.
 */
export async function updateContract(ownerId: number, id: number, input: UpdateContractInput) {
  const result = await prisma.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id, room: { building: { ownerId } } },
      include: {
        room: { select: { buildingId: true, maxOccupants: true } },
        tenants: { select: { tenantId: true, isPrimary: true, tenant: { select: { fullName: true } } } },
        services: { select: { serviceId: true, quantity: true, service: { select: { buildingId: true, name: true } } } },
      },
    });
    if (!contract) throw notFound('Hợp đồng');
    if (contract.status !== 'ACTIVE') {
      throw new AppError(409, 'Chỉ sửa được hợp đồng đang hiệu lực. Hợp đồng đã kết thúc hoặc đã hủy được giữ nguyên để đối chiếu.');
    }
    const startDate = input.startDate ?? contract.startDate;
    const endDate = input.endDate !== undefined ? input.endDate : contract.endDate;
    if (endDate && endDate < startDate) {
      throw new AppError(400, 'Ngày kết thúc phải từ ngày bắt đầu trở đi');
    }

    const changes: ContractChange[] = [];
    const startChanged = vnDay(startDate) !== vnDay(contract.startDate);
    const endChanged = (endDate && vnDay(endDate)) !== (contract.endDate && vnDay(contract.endDate));
    if (startChanged) changes.push(change('startDate', vnDateText(contract.startDate), vnDateText(startDate)));
    if (endChanged) changes.push(change('endDate', vnDateText(contract.endDate), vnDateText(endDate)));
    if (input.rentPrice !== undefined && input.rentPrice !== contract.rentPrice) {
      changes.push(change('rentPrice', contract.rentPrice, input.rentPrice));
    }
    if (input.deposit !== undefined && input.deposit !== contract.deposit) {
      changes.push(change('deposit', contract.deposit, input.deposit));
    }

    const handoverChanges = (['moveInElectric', 'moveInWater'] as const).flatMap((field) =>
      input[field] !== undefined && input[field] !== contract[field] ? [change(field, contract[field], input[field] ?? null)] : []);
    changes.push(...handoverChanges);

    if (startChanged || endChanged || handoverChanges.length) {
      const billed = await lastBilledPeriod(tx, id);
      const violation = billedDateViolation(billed, contract, { startDate, endDate });
      if (violation) throw new AppError(409, violation);
      // Chỉ số nhận phòng quyết định tiền điện nước kỳ đầu: đã lập hóa đơn thì không đổi được nữa.
      if (handoverChanges.length && billed) {
        throw new AppError(409, 'Hợp đồng đã có hóa đơn nên không thể đổi chỉ số lúc nhận phòng. '
          + 'Nếu thực sự cần sửa, hãy hủy các hóa đơn liên quan trước rồi sửa lại.');
      }
      if (startChanged || endChanged) await assertNoOverlap(tx, contract.roomId, { startDate, endDate }, id);
    }

    let tenantWrite: { tenantIds: number[]; primaryTenantId: number } | undefined;
    if (input.tenantIds !== undefined || input.primaryTenantId !== undefined) {
      const tenantIds = input.tenantIds ?? contract.tenants.map(({ tenantId }) => tenantId);
      if (tenantIds.length === 0) throw new AppError(400, 'Cần ít nhất 1 người ở');
      if (tenantIds.length > contract.room.maxOccupants) {
        throw new AppError(400, `Phòng này chỉ cho phép tối đa ${contract.room.maxOccupants} người`);
      }

      const validTenants = await tx.tenant.findMany({ where: { id: { in: tenantIds }, ownerId }, select: { id: true, fullName: true } });
      if (validTenants.length !== tenantIds.length) {
        throw new AppError(400, 'Một hoặc nhiều khách thuê không hợp lệ hoặc không thuộc quyền quản lý của bạn');
      }

      const currentPrimaryId = contract.tenants.find(({ isPrimary }) => isPrimary)?.tenantId;
      const primaryTenantId = input.primaryTenantId
        ?? (currentPrimaryId && tenantIds.includes(currentPrimaryId) ? currentPrimaryId : tenantIds[0]);
      if (!tenantIds.includes(primaryTenantId)) {
        throw new AppError(400, 'Người đại diện phải nằm trong danh sách người ở');
      }

      const names = new Map<number, string>([
        ...contract.tenants.map(({ tenantId, tenant }) => [tenantId, tenant.fullName] as const),
        ...validTenants.map(({ id: tenantId, fullName }) => [tenantId, fullName] as const),
      ]);
      const nameOf = (tenantId: number) => names.get(tenantId) ?? `#${tenantId}`;
      const before = [...contract.tenants.map(({ tenantId }) => tenantId)].sort((a, b) => a - b);
      const after = [...tenantIds].sort((a, b) => a - b);
      if (before.join() !== after.join()) {
        changes.push(change('tenants', tenantList(before.map(nameOf)), tenantList(after.map(nameOf))));
      }
      if (primaryTenantId !== currentPrimaryId) {
        changes.push(change('primaryTenant', currentPrimaryId ? nameOf(currentPrimaryId) : null, nameOf(primaryTenantId)));
      }
      if (before.join() !== after.join() || primaryTenantId !== currentPrimaryId) tenantWrite = { tenantIds, primaryTenantId };
    }

    let serviceWrite = false;
    if (input.services) {
      const currentServices = new Map(
        contract.services.map(({ serviceId, service }) => [serviceId, service.buildingId]),
      );
      const newServiceIds = input.services
        .filter(({ serviceId }) => !currentServices.has(serviceId))
        .map(({ serviceId }) => serviceId);
      const validNewServices = newServiceIds.length === 0
        ? []
        : await tx.service.findMany({
            where: {
              id: { in: newServiceIds },
              buildingId: contract.room.buildingId,
              isActive: true,
            },
            select: { id: true, name: true },
          });
      const invalidExistingService = input.services.some(({ serviceId }) => {
        const buildingId = currentServices.get(serviceId);
        return buildingId !== undefined && buildingId !== contract.room.buildingId;
      });
      if (validNewServices.length !== newServiceIds.length || invalidExistingService) {
        throw new AppError(400, 'Một hoặc nhiều dịch vụ không hoạt động hoặc không thuộc tòa nhà của hợp đồng');
      }

      const names = new Map<number, string>([
        ...contract.services.map(({ serviceId, service }) => [serviceId, service.name] as const),
        ...validNewServices.map(({ id: serviceId, name }) => [serviceId, name] as const),
      ]);
      const text = (list: readonly { serviceId: number; quantity: number }[]) => tenantList([...list]
        .sort((a, b) => a.serviceId - b.serviceId)
        .map(({ serviceId, quantity }) => serviceText({ name: names.get(serviceId) ?? `#${serviceId}`, quantity })));
      const before = text(contract.services);
      const after = text(input.services);
      if (before !== after) {
        changes.push(change('services', before, after));
        serviceWrite = true;
      }
    }

    if (changes.length === 0) throw new AppError(400, 'Không có thay đổi nào so với hợp đồng hiện tại');

    if (tenantWrite) {
      await tx.contractTenant.deleteMany({ where: { contractId: id } });
      await tx.contractTenant.createMany({
        data: tenantWrite.tenantIds.map((tenantId) => ({
          contractId: id,
          tenantId,
          isPrimary: tenantId === tenantWrite.primaryTenantId,
        })),
      });
    }

    if (serviceWrite && input.services) {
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

    const updated = await tx.contract.update({
      where: { id },
      data: {
        ...(startChanged && { startDate }),
        ...(endChanged && { endDate }),
        ...(input.rentPrice !== undefined && { rentPrice: input.rentPrice }),
        ...(input.deposit !== undefined && { deposit: input.deposit }),
        ...(input.moveInElectric !== undefined && { moveInElectric: input.moveInElectric }),
        ...(input.moveInWater !== undefined && { moveInWater: input.moveInWater }),
      },
    });
    await appendContractAudit(tx, {
      contractId: id, roomId: contract.roomId, action: 'UPDATED', actorId: ownerId, reason: input.reason, changes,
    });
    return { updated, changes };
  });
  await notifyContractTenants(id, 'Hợp đồng thuê đã được cập nhật',
    `Chủ nhà đã sửa ${describeChanges(result.changes)}. Lý do: ${input.reason}. Xem chi tiết trong mục Hợp đồng.`);
  return result.updated;
}

export async function deleteContract(ownerId: number, id: number) {
  return await prisma.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id, room: { building: { ownerId } } },
      include: { invoices: { select: { id: true } }, room: { select: { name: true } } },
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
    // Nhật ký không có FK nên vẫn còn sau khi xóa: lưu lại thông tin chính của hợp đồng đã xóa.
    await appendContractAudit(tx, {
      contractId: id, roomId: contract.roomId, action: 'DELETED', actorId: ownerId,
      changes: [
        change('room', contract.room.name, null),
        change('startDate', vnDateText(contract.startDate), null),
        change('endDate', vnDateText(contract.endDate), null),
        change('rentPrice', contract.rentPrice, null),
        change('deposit', contract.deposit, null),
      ],
    });
  });
}

/**
 * ⭐ KẾT THÚC HỢP ĐỒNG: ghi ngày trả phòng thực tế (có thể giữa tháng), trả phòng về VACANT và ghi nhật ký.
 */
export async function endContract(
  ownerId: number,
  id: number,
  { endDate, reason, moveOutElectric, moveOutWater }: EndContractInput,
) {
  const updated = await prisma.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id, room: { building: { ownerId } } },
    });
    if (!contract) throw notFound('Hợp đồng');
    if (contract.status !== 'ACTIVE') {
      throw new AppError(400, 'Chỉ có thể kết thúc hợp đồng đang hiệu lực');
    }
    if (vnDay(endDate) < vnDay(contract.startDate)) {
      throw new AppError(400, 'Ngày kết thúc phải từ ngày bắt đầu trở đi');
    }
    if (moveOutElectric != null && contract.moveInElectric != null && moveOutElectric < contract.moveInElectric) {
      throw new AppError(400, `Chỉ số điện lúc trả phòng không được nhỏ hơn lúc nhận phòng (${contract.moveInElectric})`);
    }
    if (moveOutWater != null && contract.moveInWater != null && moveOutWater < contract.moveInWater) {
      throw new AppError(400, `Chỉ số nước lúc trả phòng không được nhỏ hơn lúc nhận phòng (${contract.moveInWater})`);
    }
    const violation = billedDateViolation(await lastBilledPeriod(tx, id), contract, { startDate: contract.startDate, endDate });
    if (violation) throw new AppError(409, violation);

    // Cập nhật hợp đồng thành ENDED
    const ended = await tx.contract.update({
      where: { id },
      data: { status: 'ENDED', endDate, moveOutElectric: moveOutElectric ?? null, moveOutWater: moveOutWater ?? null },
    });

    // Trả phòng về VACANT
    await tx.room.update({
      where: { id: contract.roomId },
      data: { status: 'VACANT' },
    });

    await appendContractAudit(tx, {
      contractId: id, roomId: contract.roomId, action: 'ENDED', actorId: ownerId, reason: reason || null,
      changes: [
        change('status', 'ACTIVE', 'ENDED'),
        ...(vnDay(endDate) !== (contract.endDate && vnDay(contract.endDate))
          ? [change('endDate', vnDateText(contract.endDate), vnDateText(endDate))] : []),
        ...(moveOutElectric != null ? [change('moveOutElectric', null, moveOutElectric)] : []),
        ...(moveOutWater != null ? [change('moveOutWater', null, moveOutWater)] : []),
      ],
    });
    return ended;
  });
  const day = vnDateText(endDate)!.split('-').reverse().join('/');
  await notifyContractTenants(id, 'Hợp đồng thuê đã kết thúc',
    `Hợp đồng kết thúc ngày ${day}.${reason ? ` Ghi chú: ${reason}.` : ''} Tiền phòng tháng cuối tính theo số ngày ở thực tế.`);
  return updated;
}

/** Nhật ký thay đổi của một hợp đồng (mới nhất trước), kèm tên người thao tác. */
export async function listContractHistory(ownerId: number, id: number) {
  const exists = await prisma.contract.findFirst({ where: { id, room: { building: { ownerId } } }, select: { id: true } });
  if (!exists) throw notFound('Hợp đồng');
  return contractHistory(id);
}

export async function contractHistory(contractId: number) {
  const logs = await prisma.contractAuditLog.findMany({
    where: { contractId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, action: true, actorId: true, reason: true, changes: true, createdAt: true },
  });
  const actors = await prisma.user.findMany({
    where: { id: { in: [...new Set(logs.map(({ actorId }) => actorId))] } },
    select: { id: true, fullName: true },
  });
  const actorName = new Map(actors.map(({ id, fullName }) => [id, fullName]));
  return logs.map(({ actorId, ...log }) => ({ ...log, actorName: actorName.get(actorId) ?? 'Chủ nhà' }));
}
