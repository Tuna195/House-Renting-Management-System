import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/app-error';
import { appendInvoiceAudit, listTransferReports, tenantActor } from '../invoices/invoice-audit';
import { verifyInvoiceIntegrity, withSnapshotNames } from '../invoices/invoice-integrity';
import { resolveInvoiceQr } from '../invoices/invoice-qr';
import { notify } from '../notifications/notifications.service';
import type { CreateMaintenanceInput, ReportTransferInput } from './portal.schema';

const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const vnDateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

const portalInvoiceFields = {
  id: true,
  contractId: true,
  period: true,
  revision: true,
  status: true,
  totalAmount: true,
  paidAmount: true,
  dueDate: true,
  issuedAt: true,
  paymentCode: true,
} satisfies Prisma.InvoiceSelect;

const portalInvoiceContractFields = {
  select: {
    room: {
      select: {
        id: true,
        name: true,
        building: {
          select: { id: true, name: true, address: true },
        },
      },
    },
  },
} satisfies Prisma.ContractDefaultArgs;

type PortalInvoiceWithContract = Prisma.InvoiceGetPayload<{
  select: typeof portalInvoiceFields & { contract: typeof portalInvoiceContractFields };
}>;

function presentPortalInvoice<T extends PortalInvoiceWithContract>({ contract, ...invoice }: T) {
  const { building, ...room } = contract.room;
  return { ...invoice, building, room };
}

function portalInvoiceScope(userId: number) {
  return {
    // Chỉ hóa đơn đã phát hành: loại nháp và nháp bị hủy, vẫn giữ lịch sử hóa đơn phát hành rồi hủy.
    issuedAt: { not: null },
    contract: {
      tenants: {
        some: {
          tenant: { userId },
        },
      },
    },
  };
}

/**
 * Lấy hợp đồng đang hiệu lực của khách (trả về null nếu chưa có, không throw lỗi).
 * Dùng để frontend hiển thị thông tin phòng hoặc cảnh báo nếu chưa được xếp phòng.
 */
export async function findActiveContractOfUser(userId: number) {
  return prisma.contract.findFirst({
    where: {
      status: 'ACTIVE',
      tenants: {
        some: {
          tenant: { userId },
        },
      },
    },
    include: {
      room: {
        include: { building: true },
      },
    },
  });
}

/**
 * Lấy thông tin tổng quan cổng khách thuê (/api/portal/me):
 * tài khoản hiện tại, phòng, tòa nhà, hợp đồng hiệu lực, người ở cùng và dịch vụ.
 */
export async function getPortalMe(userId: number) {
  const [user, contract] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
      },
    }),
    prisma.contract.findFirst({
      where: {
        status: 'ACTIVE',
        tenants: {
          some: {
            tenant: { userId },
          },
        },
      },
      orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        roomId: true,
        startDate: true,
        endDate: true,
        rentPrice: true,
        deposit: true,
        status: true,
        room: {
          select: {
            id: true,
            name: true,
            floor: true,
            area: true,
            maxOccupants: true,
            building: {
              select: {
                id: true,
                name: true,
                address: true,
              },
            },
          },
        },
        tenants: {
          orderBy: [{ isPrimary: 'desc' }, { tenantId: 'asc' }],
          select: {
            tenantId: true,
            isPrimary: true,
            tenant: {
              select: {
                id: true,
                fullName: true,
                phone: true,
                email: true,
              },
            },
          },
        },
        services: {
          orderBy: { serviceId: 'asc' },
          select: {
            serviceId: true,
            quantity: true,
            service: {
              select: {
                id: true,
                name: true,
                price: true,
                unit: true,
                isActive: true,
              },
            },
          },
        },
      },
    }),
  ]);

  if (!user) {
    throw new AppError(401, 'Tài khoản không tồn tại');
  }

  return { user, contract };
}

/**
 * Lấy danh sách hóa đơn của khách thuê (chỉ các hóa đơn thuộc hợp đồng mình tham gia và đã phát hành).
 * Mới nhất hiển thị trên đầu.
 */
export async function listPortalInvoices(userId: number) {
  const invoices = await prisma.invoice.findMany({
    where: portalInvoiceScope(userId),
    orderBy: [{ period: 'desc' }, { id: 'desc' }],
    select: {
      ...portalInvoiceFields,
      contract: portalInvoiceContractFields,
    },
  });

  return invoices.map(presentPortalInvoice);
}

/**
 * Lấy chi tiết 1 hóa đơn của khách thuê.
 * Dùng findFirst kèm điều kiện userId và đã phát hành để trả 404 nếu không thuộc quyền xem (chống IDOR).
 */
export async function getPortalInvoice(userId: number, invoiceId: number) {
  const invoice = await prisma.invoice.findFirst({
    where: {
      id: invoiceId,
      ...portalInvoiceScope(userId),
    },
    select: {
      ...portalInvoiceFields,
      note: true,
      issuedSnapshot: true,
      contract: {
        select: {
          ...portalInvoiceContractFields.select,
          tenants: {
            where: { isPrimary: true },
            select: {
              tenant: {
                select: { id: true, fullName: true },
              },
            },
            orderBy: { tenantId: 'asc' },
            take: 1,
          },
        },
      },
      items: {
        select: {
          id: true,
          type: true,
          description: true,
          quantity: true,
          unitPrice: true,
          amount: true,
        },
        orderBy: { id: 'asc' },
      },
      payments: {
        select: {
          id: true,
          amount: true,
          method: true,
          paidAt: true,
          note: true,
        },
        orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      },
    },
  });

  if (!invoice) {
    throw new AppError(404, 'Không tìm thấy hóa đơn');
  }

  const { issuedSnapshot, ...rest } = invoice;
  const view = { ...presentPortalInvoice(rest), primaryTenant: rest.contract.tenants?.[0]?.tenant ?? null };
  const integrity = await verifyInvoiceIntegrity(invoiceId);
  const [qrResult, transferReports] = await Promise.all([
    resolveInvoiceQr({
      invoiceId,
      status: invoice.status,
      totalAmount: invoice.totalAmount,
      paidAmount: invoice.paidAmount,
      paymentCode: invoice.paymentCode,
      issuedSnapshot,
      integrity,
    }),
    listTransferReports(invoiceId),
  ]);
  return { ...withSnapshotNames(view, issuedSnapshot), integrity, ...qrResult, transferReports };
}

/**
 * Khách báo "Tôi đã chuyển khoản": chỉ ghi nhận vào nhật ký kiểm toán và báo chủ nhà kiểm tra.
 * Tuyệt đối không tự đổi trạng thái hay paidAmount của hóa đơn.
 */
export async function reportPortalInvoiceTransfer(userId: number, invoiceId: number, input: ReportTransferInput) {
  const note = input.note?.trim() || null;
  const transferredAtIso = input.transferredAt.toISOString();

  const invoice = await prisma.$transaction(async (tx) => {
    const found = await tx.invoice.findFirst({
      where: {
        id: invoiceId,
        ...portalInvoiceScope(userId),
      },
      select: {
        id: true,
        status: true,
        period: true,
        paymentCode: true,
        contract: {
          select: {
            room: {
              select: {
                id: true,
                name: true,
                building: { select: { id: true, name: true, ownerId: true } },
              },
            },
          },
        },
      },
    });
    if (!found) throw new AppError(404, 'Không tìm thấy hóa đơn');
    if (found.status !== 'UNPAID' && found.status !== 'PARTIAL') {
      throw new AppError(400, 'Chỉ báo chuyển khoản cho hóa đơn chưa thanh toán đủ');
    }

    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${found.id} FOR UPDATE`;
    }

    await appendInvoiceAudit(tx, tenantActor(userId), [{
      invoiceId: found.id,
      action: 'TENANT_TRANSFER_REPORTED',
      payload: {
        amount: input.amount,
        transferredAt: transferredAtIso,
        note,
      },
    }]);

    return found;
  });

  try {
    const { room } = invoice.contract;
    await notify(room.building.ownerId, {
      title: `Khách báo đã chuyển khoản — ${room.name}`,
      body: `Hóa đơn ${invoice.paymentCode}: khách báo đã chuyển ${vnd.format(input.amount)} lúc ${vnDateTime.format(input.transferredAt)}. Vui lòng kiểm tra sao kê và xác nhận thủ công.`,
      link: `/invoices/${invoice.id}`,
      category: 'GENERAL',
      metadata: {
        buildingId: room.building.id,
        buildingName: room.building.name,
        roomId: room.id,
        roomName: room.name,
        period: invoice.period,
        invoiceId: invoice.id,
      },
    });
  } catch (error) {
    console.error('Lỗi gửi thông báo báo chuyển khoản:', error);
  }

  return {
    reported: true,
    invoiceId: invoice.id,
    amount: input.amount,
    transferredAt: transferredAtIso,
    note,
  };
}

/**
 * Tìm hợp đồng đang hiệu lực (ACTIVE) của người dùng khách thuê (ném lỗi 400 nếu không có).
 * Hàm này dùng chung cho toàn bộ cổng khách thuê (sự cố, hóa đơn, thông tin phòng...).
 */
export async function getActiveContractOfUser(userId: number) {
  const contract = await findActiveContractOfUser(userId);

  if (!contract) {
    throw new AppError(400, 'Bạn chưa có hợp đồng thuê đang hiệu lực');
  }

  return contract;
}

/**
 * Lấy danh sách các yêu cầu sửa chữa do khách này gửi, mới nhất lên đầu.
 */
export async function listMyMaintenance(userId: number) {
  return prisma.maintenanceRequest.findMany({
    where: { createdById: userId },
    orderBy: { createdAt: 'desc' },
    include: {
      room: {
        select: {
          id: true,
          name: true,
          building: {
            select: { id: true, name: true, address: true },
          },
        },
      },
    },
  });
}

/**
 * Tạo yêu cầu sửa chữa mới.
 * Phòng được tự động lấy từ hợp đồng ACTIVE của user (bảo mật tuyệt đối, không nhận roomId từ client).
 */
export async function createMaintenance(userId: number, input: CreateMaintenanceInput) {
  const contract = await getActiveContractOfUser(userId);

  const created = await prisma.maintenanceRequest.create({
    data: {
      title: input.title,
      description: input.description,
      imageUrl: input.imageUrl || null,
      roomId: contract.roomId,
      createdById: userId,
      status: 'OPEN',
    },
    include: {
      room: {
        select: {
          id: true,
          name: true,
          building: {
            select: { id: true, name: true, address: true, ownerId: true },
          },
        },
      },
    },
  });

  // 🔔 Tự động bắn thông báo cho chủ nhà
  try {
    const ownerId = created.room.building.ownerId;
    await notify(ownerId, {
      title: `Sự cố mới phòng ${created.room.name}`,
      body: `Khách báo: ${input.title}. Nhấn để xem và xử lý.`,
      link: '/maintenance',
      category: 'MAINTENANCE',
      metadata: {
        buildingId: created.room.building.id, buildingName: created.room.building.name, roomId: created.room.id, roomName: created.room.name,
      },
    });
  } catch (err) {
    console.error('Lỗi gửi thông báo cho chủ nhà:', err);
  }

  return created;
}
