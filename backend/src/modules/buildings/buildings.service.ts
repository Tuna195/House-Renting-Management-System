import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError, notFound } from '../../utils/app-error';
import { appendInvoiceAudit, findLatestPaymentInstruction, landlordActor } from '../invoices/invoice-audit';
import { extractSealedBankAccount, type SealedBankAccount } from '../invoices/invoice-integrity';
import { notify, notifyBatch } from '../notifications/notifications.service';
import { getBankName, maskBankAccountNo } from './bank-bins';
import type { CreateBuildingInput, UpdateBuildingInput } from './buildings.schema';

const BUILDING_INCLUDE = {
  _count: { select: { rooms: true } },
  electricityTiers: {
    select: { id: true, upTo: true, price: true },
    orderBy: { upTo: { sort: 'asc' as const, nulls: 'last' as const } },
  },
};

function buildingBankAccount(source: {
  bankBin?: string | null;
  bankAccountNo?: string | null;
  bankAccountName?: string | null;
}): SealedBankAccount | null {
  if (!source.bankBin || !source.bankAccountNo || !source.bankAccountName) return null;
  return {
    bankBin: source.bankBin,
    bankAccountNo: source.bankAccountNo,
    bankAccountName: source.bankAccountName,
  };
}

function sameBankAccount(a: SealedBankAccount | null, b: SealedBankAccount | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.bankBin === b.bankBin && a.bankAccountNo === b.bankAccountNo && a.bankAccountName === b.bankAccountName;
}

function formatBankSummary(bank: SealedBankAccount | null): string {
  if (!bank) return 'chưa thiết lập';
  return `${getBankName(bank.bankBin)} (${maskBankAccountNo(bank.bankAccountNo)})`;
}

async function findOpenInvoicesMatchingBank(
  db: Partial<Pick<Prisma.TransactionClient, 'invoiceAuditLog'>> & Pick<Prisma.TransactionClient, 'invoice'>,
  ownerId: number,
  buildingId: number,
  targetBank: SealedBankAccount | null,
) {
  const candidates = await db.invoice.findMany({
    where: {
      status: { in: ['UNPAID', 'PARTIAL'] },
      issuedAt: { not: null },
      contract: { room: { buildingId, building: { ownerId } } },
    },
    select: {
      id: true,
      period: true,
      issuedSnapshot: true,
      contract: {
        select: {
          room: { select: { id: true, name: true } },
          tenants: {
            where: { tenant: { userId: { not: null } } },
            select: { tenant: { select: { userId: true } } },
          },
        },
      },
    },
    orderBy: { id: 'asc' },
  });

  const matched: typeof candidates = [];
  for (const invoice of candidates) {
    const instruction = await findLatestPaymentInstruction(invoice.id, db);
    // Khi thiết lập lại, chỉ khôi phục hóa đơn từng bị thu hồi chỉ dẫn.
    const effective = instruction === undefined ? extractSealedBankAccount(invoice.issuedSnapshot) : instruction;
    if (targetBank ? sameBankAccount(effective, targetBank) : instruction === null) matched.push(invoice);
  }
  return matched;
}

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

export async function countOpenInvoicesUsingCurrentBank(ownerId: number, buildingId: number) {
  const building = await getBuilding(ownerId, buildingId);
  const current = buildingBankAccount(building);
  if (!current) return { count: 0 };
  const matched = await findOpenInvoicesMatchingBank(prisma, ownerId, buildingId, current);
  return { count: matched.length };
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
  const { electricityTiers, oldAccountStillValid, ...rest } = input;
  const flatPrice = electricityTiers === undefined && existing.electricityTiers.length <= 1
    ? rest.electricityPrice
    : undefined;
  const replacementTiers = flatPrice === undefined ? electricityTiers : [{ upTo: null, price: flatPrice }];

  const bankFieldsProvided = rest.bankBin !== undefined || rest.bankAccountNo !== undefined || rest.bankAccountName !== undefined;
  const oldBank = buildingBankAccount(existing);
  const newBank = buildingBankAccount({
    bankBin: rest.bankBin !== undefined ? rest.bankBin : existing.bankBin,
    bankAccountNo: rest.bankAccountNo !== undefined ? rest.bankAccountNo : existing.bankAccountNo,
    bankAccountName: rest.bankAccountName !== undefined ? rest.bankAccountName : existing.bankAccountName,
  });
  const bankChanged = bankFieldsProvided && !sameBankAccount(oldBank, newBank);

  const where = {
    id,
    ownerId,
    ...(bankFieldsProvided && {
      bankBin: existing.bankBin, bankAccountNo: existing.bankAccountNo, bankAccountName: existing.bankAccountName,
    }),
  };
  if (replacementTiers === undefined && !bankChanged) {
    return prisma.building.update({ where, data: rest, include: BUILDING_INCLUDE });
  }

  const { updated, affectedInvoices } = await prisma.$transaction(async (tx) => {
    let saved;
    if (replacementTiers === undefined) {
      saved = await tx.building.update({ where, data: rest, include: BUILDING_INCLUDE });
    } else {
      // Khóa hàng tòa nhà trước khi thay bậc để hai lượt lưu đồng thời không trộn bảng giá.
      const locked = await tx.building.update({
        where,
        data: { ...rest, electricityPrice: rest.electricityPrice ?? replacementTiers[0].price },
        include: BUILDING_INCLUDE,
      });
      if (flatPrice !== undefined && locked.electricityTiers.length > 1) {
        saved = locked;
      } else {
        await tx.buildingElectricityTier.deleteMany({ where: { buildingId: id, building: { ownerId } } });
        saved = await tx.building.update({
          where,
          data: { electricityTiers: { create: replacementTiers } },
          include: BUILDING_INCLUDE,
        });
      }
    }

    let switched: Awaited<ReturnType<typeof findOpenInvoicesMatchingBank>> = [];
    if (bankChanged) {
      if (oldBank && (oldAccountStillValid === false || (!newBank && oldAccountStillValid !== true))) {
        switched = await findOpenInvoicesMatchingBank(tx, ownerId, id, oldBank);
      } else if (!oldBank && newBank) {
        switched = await findOpenInvoicesMatchingBank(tx, ownerId, id, null);
      }
      // Giữ nguyên bản niêm phong. Dòng cuối cùng có thể đổi tài khoản hoặc thu hồi chỉ dẫn.
      if (switched.length > 0) {
        const locked = await tx.$queryRaw<{ id: number }[]>`
          SELECT id FROM "Invoice"
          WHERE id = ANY(${switched.map(({ id }) => id)}::integer[]) AND status IN ('UNPAID', 'PARTIAL')
          ORDER BY id FOR UPDATE`;
        const openIds = new Set(locked.map(({ id }) => id));
        switched = switched.filter(({ id }) => openIds.has(id));
        await appendInvoiceAudit(tx, landlordActor(ownerId), switched.map((invoice) => ({
          invoiceId: invoice.id,
          action: 'PAYMENT_INSTRUCTION_CHANGED',
          payload: {
            ...(newBank ?? { revoked: true }),
            previousBankBin: oldBank?.bankBin ?? null,
            previousAccountNoMasked: maskBankAccountNo(oldBank?.bankAccountNo),
          },
        })));
      }

      await tx.bankAccountAuditLog.create({
        data: {
          buildingId: id,
          actorId: ownerId,
          oldBankBin: oldBank?.bankBin ?? null,
          newBankBin: newBank?.bankBin ?? null,
          oldAccountNoMasked: maskBankAccountNo(oldBank?.bankAccountNo),
          newAccountNoMasked: maskBankAccountNo(newBank?.bankAccountNo),
          oldAccountName: oldBank?.bankAccountName ?? null,
          newAccountName: newBank?.bankAccountName ?? null,
          oldAccountStillValid: oldAccountStillValid ?? null,
          affectedInvoiceCount: switched.length,
        },
      });
    }

    return { updated: saved, affectedInvoices: switched };
  });

  if (bankChanged) {
    try {
      const switchNote = affectedInvoices.length > 0
        ? ` Đã cập nhật chỉ dẫn thanh toán cho ${affectedInvoices.length} hóa đơn chưa trả đủ.`
        : '';
      await notify(ownerId, {
        title: `Đã cập nhật tài khoản nhận tiền — ${updated.name}`,
        body: `Từ ${formatBankSummary(oldBank)} sang ${formatBankSummary(newBank)}.${switchNote}`,
        link: '/buildings',
        category: 'GENERAL',
        metadata: { buildingId: id, buildingName: updated.name },
      });

      if (affectedInvoices.length > 0) {
        const tenantRows = affectedInvoices.flatMap((invoice) => invoice.contract.tenants.flatMap(({ tenant }) => (
          tenant.userId === null ? [] : [{
            userId: tenant.userId,
            data: {
              title: 'Thông tin chuyển khoản hóa đơn đã thay đổi',
              body: newBank
                ? `Phòng ${invoice.contract.room.name}: vui lòng kiểm tra tài khoản mới ${formatBankSummary(newBank)} trên portal trước khi chuyển.`
                : `Phòng ${invoice.contract.room.name}: tài khoản cũ đã ngừng nhận. Vui lòng liên hệ chủ nhà trước khi chuyển khoản.`,
              link: `/portal/invoices/${invoice.id}`,
              category: 'INVOICE_ISSUED' as const,
              metadata: {
                buildingId: id,
                buildingName: updated.name,
                roomId: invoice.contract.room.id,
                roomName: invoice.contract.room.name,
                period: invoice.period,
                invoiceId: invoice.id,
              },
            },
          }]
        )));
        if (tenantRows.length > 0) await notifyBatch(tenantRows);
      }
    } catch (error) {
      console.error('Lỗi gửi thông báo đổi tài khoản ngân hàng:', error);
    }
  }

  return updated;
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
