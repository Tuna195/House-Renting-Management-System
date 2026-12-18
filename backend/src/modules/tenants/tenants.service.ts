import bcrypt from 'bcryptjs';
import { RegisterInput } from '../auth/auth.schema';
import { prisma } from '../../lib/prisma';
import { AppError, notFound } from '../../utils/app-error';
import type { CreateTenantInput, UpdateTenantInput } from './tenants.schema';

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
    ...tenant,
    currentRoom: contracts[0]?.contract.room ?? null,
  }));
}

export async function getTenant(ownerId: number, id: number) {
  const tenant = await prisma.tenant.findFirst({
    where: {
      ownerId,
      id,
    },
  });
  if (!tenant) throw notFound('người thuê');
  return tenant;
}

export function createTenant(ownerId: number, input: CreateTenantInput) {
  return prisma.tenant.create({ data: { ...input, ownerId } });
}

export async function updateTenant(ownerId: number, id: number, input: UpdateTenantInput) {
  const tenant = await getTenant(ownerId, id);
  return prisma.tenant.update({ where: { id }, data: input });
}

export async function deleteTenant(ownerId: number, id: number) {
  // 1. Kiểm tra tenant tồn tại và thuộc quyền sở hữu
  const tenant = await getTenant(ownerId, id);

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
  const tenantState = { where: { id: tenantId, ownerId }, select: { id: true, userId: true } } as const;
  // Kiểm tra quyền sở hữu trước mọi truy vấn khác, tránh lộ thông tin khách thuê của chủ nhà khác.
  const tenant = await prisma.tenant.findFirst(tenantState);
  if (!tenant) throw notFound('người thuê');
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

  return { ...result, user: userWithoutPassword };
}
