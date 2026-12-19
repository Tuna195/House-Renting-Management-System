import type { Tenant } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { RegisterInput } from '../auth/auth.schema';
import { decryptPii, idNumberColumns, maskLast4 } from '../../lib/pii-crypto';
import { prisma } from '../../lib/prisma';
import type { RequestMeta } from '../../utils/request-meta';
import { AppError, notFound } from '../../utils/app-error';
import type { CreateTenantInput, UpdateTenantInput } from './tenants.schema';

/** Không bao giờ trả CCCD (dù đã mã hóa) ra API: chỉ 4 số cuối đã che. Xem đầy đủ qua revealIdNumber. */
export function presentTenant<T extends Tenant>({ idNumber: _encrypted, idNumberHash: _hash, idNumberLast4, ...tenant }: T) {
  return { ...tenant, idNumberMasked: maskLast4(idNumberLast4) };
}

function tenantData<T extends { idNumber?: string | null }>({ idNumber, ...input }: T) {
  return { ...input, ...(idNumber !== undefined && idNumberColumns(idNumber)) };
}

// QUY TẮC BẢO MẬT QUAN TRỌNG: mọi truy vấn đều lọc theo ownerId.
// Nếu chỉ tìm theo id, chủ nhà A có thể xem/sửa tòa nhà của chủ nhà B bằng cách đổi số trên URL.

export async function listTenants(ownerId: number, q?: string) {
  const tenants = await prisma.tenant.findMany({
    where: {
      ownerId,
      // Tìm theo tên, số điện thoại hoặc tên phòng đang thuê
      ...(q && {
        OR: [
          { fullName: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q } },
          {
            contracts: {
              some: { contract: { status: 'ACTIVE', room: { name: { contains: q, mode: 'insensitive' } } } },
            },
          },
        ],
      }),
    },
    orderBy: { fullName: 'asc' },
    include: {
      // Phòng đang ở (qua hợp đồng ACTIVE) — hiện ở cột "Phòng" và để sắp xếp
      contracts: {
        where: { contract: { status: 'ACTIVE' } },
        select: { contract: { select: { room: { select: { id: true, name: true } } } } },
      },
    },
  });
  return tenants.map(({ contracts, ...tenant }) => ({
    ...presentTenant(tenant),
    currentRoom: contracts[0]?.contract.room ?? null,
  }));
}

async function findOwnedTenant(ownerId: number, id: number) {
  const tenant = await prisma.tenant.findFirst({ where: { ownerId, id } });
  if (!tenant) throw notFound('người thuê');
  return tenant;
}

export async function getTenant(ownerId: number, id: number) {
  return presentTenant(await findOwnedTenant(ownerId, id));
}

export async function createTenant(ownerId: number, input: CreateTenantInput) {
  return presentTenant(await prisma.tenant.create({ data: { ...tenantData(input), ownerId } }));
}

export async function updateTenant(ownerId: number, id: number, input: UpdateTenantInput) {
  const tenant = await findOwnedTenant(ownerId, id);
  if (tenant.anonymizedAt) throw new AppError(409, 'Khách thuê đã được ẩn danh, không sửa được thông tin');
  return presentTenant(await prisma.tenant.update({ where: { id }, data: tenantData(input) }));
}

/** Chủ nhà bấm xem đầy đủ số CCCD: mỗi lần xem ghi một dòng PiiAccessLog. */
export async function revealIdNumber(ownerId: number, id: number, meta: RequestMeta) {
  const tenant = await findOwnedTenant(ownerId, id);
  if (!tenant.idNumber) throw new AppError(404, 'Khách thuê chưa có số CCCD');
  await prisma.piiAccessLog.create({ data: { actorId: ownerId, tenantId: id, field: 'idNumber', ...meta } });
  return { idNumber: decryptPii(tenant.idNumber) };
}

const CONSENT_PURPOSES = ['ACCOUNT_PROCESSING', 'AUTO_REMINDER_IN_APP', 'WEB_PUSH_REMINDER', 'EMAIL_REMINDER'] as const;

/**
 * Ẩn danh khách đã hết hợp đồng và hết nợ (quyền xóa dữ liệu, Luật BVDLCN 2025). Không xóa dòng để giữ khóa ngoại;
 * hóa đơn, thanh toán giữ nguyên số tiền nên doanh thu không đổi. Tên khách trong issuedSnapshot nằm ngoài phần
 * được niêm phong (Đặc tả 03) nên thay được mà hóa đơn vẫn VALID.
 */
export async function anonymizeTenant(ownerId: number, id: number) {
  // Hash ngoài transaction: mật khẩu ngẫu nhiên không ai biết, khóa đăng nhập vĩnh viễn.
  const lockedPassword = await bcrypt.hash(randomBytes(32).toString('base64'), 10);
  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findFirst({
      where: { id, ownerId },
      include: { contracts: { select: { isPrimary: true, contract: { select: { id: true, status: true } } } } },
    });
    if (!tenant) throw notFound('người thuê');
    if (tenant.anonymizedAt) throw new AppError(409, 'Khách thuê đã được ẩn danh');
    const contracts = tenant.contracts.map(({ contract }) => contract);
    if (contracts.some(({ status }) => status === 'ACTIVE')) {
      throw new AppError(409, 'Khách còn hợp đồng đang hiệu lực, cần kết thúc hợp đồng trước khi ẩn danh');
    }
    const contractIds = contracts.map((contract) => contract.id);
    const unpaid = await tx.invoice.count({ where: { contractId: { in: contractIds }, status: { in: ['UNPAID', 'PARTIAL'] } } });
    if (unpaid) throw new AppError(409, `Khách còn ${unpaid} hóa đơn chưa thanh toán đủ, tạm hoãn ẩn danh tới khi tất toán`);

    const alias = `Khách đã ẩn danh #T${id}`;
    const now = new Date();
    const primaryContractIds = tenant.contracts.filter(({ isPrimary }) => isPrimary).map(({ contract }) => contract.id);
    await tx.$executeRaw`
      UPDATE "Invoice" i
      SET "issuedSnapshot" = jsonb_set(i."issuedSnapshot", '{party,primaryTenantName}', to_jsonb(${alias}::text))
      FROM "Contract" c JOIN "Room" r ON r.id = c."roomId" JOIN "Building" b ON b.id = r."buildingId"
      WHERE c.id = i."contractId" AND b."ownerId" = ${ownerId}
        AND i."issuedSnapshot" #>> '{party,primaryTenantName}' IS NOT NULL
        AND (
          i."issuedSnapshot" #>> '{party,primaryTenantId}' = ${String(id)}
          OR (
            NOT (i."issuedSnapshot" -> 'party' ? 'primaryTenantId')
            AND c.id = ANY(${primaryContractIds}::integer[])
            AND NOT EXISTS (
              SELECT 1 FROM "ContractTenant" ct JOIN "Tenant" t ON t.id = ct."tenantId"
              WHERE ct."contractId" = c.id AND t.id <> ${id}
                AND t."fullName" = i."issuedSnapshot" #>> '{party,primaryTenantName}'
            )
          )
        )`;
    if (tenant.userId) {
      const userId = tenant.userId;
      await tx.user.update({
        where: { id: userId },
        data: { fullName: alias, phone: null, email: `anonymized-${userId}@anonymized.invalid`, passwordHash: lockedPassword },
      });
      await tx.pushSubscription.deleteMany({ where: { userId } });
      await tx.notification.deleteMany({ where: { userId } });
      await tx.userConsent.createMany({
        data: CONSENT_PURPOSES.map((purpose) => ({ userId, purpose, policyVersion: 'anonymized', granted: false, revokedAt: now })),
      });
    }
    // Gỡ liên kết tài khoản: token cũ còn hạn cũng không đọc được hóa đơn nào nữa.
    return presentTenant(await tx.tenant.update({
      where: { id },
      data: {
        fullName: alias, phone: '', email: null, ...idNumberColumns(null),
        dateOfBirth: null, hometown: null, note: null, userId: null, anonymizedAt: now,
      },
    }));
  });
}

export async function deleteTenant(ownerId: number, id: number) {
  // 1. Kiểm tra tenant tồn tại và thuộc quyền sở hữu
  await findOwnedTenant(ownerId, id);

  // 2. Kiểm tra xem tenant có hợp đồng nào không
  const contractExists = await prisma.contractTenant.findFirst({
    where: {
      tenantId: id,
      // Có thể cần lọc thêm ownerId của contract nếu bảng Contract có cột này
    }, // Chỉ cần lấy id để kiểm tra tồn tại cho nhẹ
  });

  if (contractExists) {
    // Trả về lỗi 409 Conflict
    throw new AppError(409, 'Không thể xóa người thuê vì đã có hợp đồng liên quan');
  }

  // 3. Nếu không có hợp đồng, tiến hành xóa
  await prisma.tenant.delete({ where: { id } });
}

export async function createTenantAccount(ownerId: number, tenantId: number, input: RegisterInput) {
  const tenantState = { where: { id: tenantId, ownerId }, select: { id: true, userId: true, anonymizedAt: true } } as const;
  // Kiểm tra quyền sở hữu trước mọi truy vấn khác, tránh lộ thông tin khách thuê của chủ nhà khác.
  const tenant = await prisma.tenant.findFirst(tenantState);
  if (!tenant) throw notFound('người thuê');
  if (tenant.anonymizedAt) throw new AppError(409, 'Khách thuê đã được ẩn danh, không cấp tài khoản được');
  if (tenant.userId !== null) throw new AppError(409, 'Người thuê đã có tài khoản');

  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new AppError(409, 'Email đã được sử dụng');

  // Hash ngoài transaction để không giữ kết nối DB trong lúc bcrypt chạy.
  const hashedPassword = await bcrypt.hash(input.password, 10);

  const result = await prisma.$transaction(async (tx) => {
    // Kiểm tra lại trong transaction: có thể request khác vừa tạo tài khoản cho khách này.
    const current = await tx.tenant.findFirst(tenantState);
    if (!current) throw notFound('người thuê');
    if (current.userId !== null) throw new AppError(409, 'Người thuê đã có tài khoản');

    const newUser = await tx.user.create({
      data: {
        email: input.email,
        passwordHash: hashedPassword,
        fullName: input.fullName,
        phone: input.phone,
        role: 'TENANT',
      },
    });

    // Compare-and-set: chỉ gán khi vẫn chưa có tài khoản; thua thì ném lỗi để rollback User vừa tạo.
    const linked = await tx.tenant.updateMany({
      where: { id: tenantId, ownerId, userId: null },
      data: { userId: newUser.id },
    });
    if (linked.count !== 1) throw new AppError(409, 'Người thuê đã có tài khoản');

    const updatedTenant = await tx.tenant.findFirst({ where: { id: tenantId, ownerId } });
    return { user: newUser, tenant: updatedTenant };
  });

  // (Tuỳ chọn) Xoá password khỏi object trả về trước khi gửi cho client
  const { passwordHash, ...userWithoutPassword } = result.user;

  return { tenant: result.tenant && presentTenant(result.tenant), user: userWithoutPassword };
}
