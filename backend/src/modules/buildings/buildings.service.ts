import { prisma } from '../../lib/prisma';
import { AppError, notFound } from '../../utils/app-error';
import type { CreateBuildingInput, UpdateBuildingInput } from './buildings.schema';

const BUILDING_INCLUDE = {
  _count: { select: { rooms: true } },
  electricityTiers: {
    select: { id: true, upTo: true, price: true },
    orderBy: { upTo: { sort: 'asc' as const, nulls: 'last' as const } },
  },
};

// QUY TẮC BẢO MẬT QUAN TRỌNG: mọi truy vấn đều lọc theo ownerId.
// Nếu chỉ tìm theo id, chủ nhà A có thể xem/sửa tòa nhà của chủ nhà B bằng cách đổi số trên URL.

export function listBuildings(ownerId: number) {
  return prisma.building.findMany({
    where: { ownerId },
    orderBy: { createdAt: 'desc' },
    include: BUILDING_INCLUDE,
  });
}

export async function getBuilding(ownerId: number, id: number) {
  const building = await prisma.building.findFirst({
    where: { id, ownerId },
    include: BUILDING_INCLUDE,
  });
  if (!building) throw notFound('tòa nhà');
  return building;
}

export function createBuilding(ownerId: number, input: CreateBuildingInput) {
  const { electricityTiers, ...rest } = input;
  const tiersToCreate = electricityTiers ?? [{ upTo: null, price: rest.electricityPrice }];
  return prisma.building.create({
    data: { ...rest, ownerId, electricityTiers: { create: tiersToCreate } },
    include: BUILDING_INCLUDE,
  });
}

export async function updateBuilding(ownerId: number, id: number, input: UpdateBuildingInput) {
  const existing = await getBuilding(ownerId, id);
  const { electricityTiers, ...rest } = input;
  const flatPrice = electricityTiers === undefined && existing.electricityTiers.length <= 1
    ? rest.electricityPrice
    : undefined;
  const replacementTiers = flatPrice === undefined ? electricityTiers : [{ upTo: null, price: flatPrice }];
  const where = { id, ownerId };
  if (replacementTiers === undefined) {
    return prisma.building.update({ where, data: rest, include: BUILDING_INCLUDE });
  }

  return prisma.$transaction(async (tx) => {
    // Khóa hàng tòa nhà trước khi thay bậc để hai lượt lưu đồng thời không trộn bảng giá.
    const locked = await tx.building.update({
      where,
      data: { ...rest, electricityPrice: rest.electricityPrice ?? replacementTiers[0].price },
      include: BUILDING_INCLUDE,
    });
    if (flatPrice !== undefined && locked.electricityTiers.length > 1) return locked;

    await tx.buildingElectricityTier.deleteMany({ where: { buildingId: id, building: { ownerId } } });
    return tx.building.update({
      where,
      data: { electricityTiers: { create: replacementTiers } },
      include: BUILDING_INCLUDE,
    });
  });
}

export async function deleteBuilding(ownerId: number, id: number) {
  const building = await getBuilding(ownerId, id);
  if (building._count.rooms > 0) {
    throw new AppError(409, 'Tòa nhà vẫn còn phòng, hãy xóa các phòng trước');
  }
  await prisma.$transaction([
    prisma.service.deleteMany({ where: { buildingId: id, building: { ownerId } } }),
    prisma.building.delete({ where: { id, ownerId } }),
  ]);
}
