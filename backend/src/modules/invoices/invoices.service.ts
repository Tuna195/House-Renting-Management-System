import { Prisma, type PaymentMethod } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/app-error';
import { buildInvoiceItems, sumItems } from '../billing/billing';
import { notify } from '../notifications/notifications.service';
import { coversEntireInvoicePeriod, hasValidElectricityTiers, invoiceDueDate, invoicePeriod, toInvoiceInput } from './invoices.input';
import type { CancelInvoiceInput, GenerateInvoicesInput, InvoiceFilters, UpdateDraftInput } from './invoices.schema';

const invoiceFields = {
  id: true,
  contractId: true,
  period: true,
  status: true,
  totalAmount: true,
  paidAmount: true,
  dueDate: true,
} satisfies Prisma.InvoiceSelect;

function invoiceContractFields(ownerId: number) {
  return {
    select: {
      room: { select: { id: true, name: true, building: { select: { id: true, name: true } } } },
      tenants: {
        where: { isPrimary: true, tenant: { ownerId } },
        select: { tenant: { select: { id: true, fullName: true } } },
        orderBy: { tenantId: 'asc' },
        take: 1,
      },
    },
  } satisfies Prisma.ContractDefaultArgs;
}

function invoiceDetailContractFields(ownerId: number) {
  return {
    select: {
      room: { select: { id: true, name: true, building: { select: { id: true, name: true, address: true } } } },
      tenants: {
        where: { isPrimary: true, tenant: { ownerId } },
        select: { tenant: { select: { id: true, fullName: true } } },
        orderBy: { tenantId: 'asc' },
        take: 1,
      },
    },
  } satisfies Prisma.ContractDefaultArgs;
}

type InvoiceWithContract = {
  contract: {
    room: { id: number; name: string; building: { id: number; name: string; address?: string } };
    tenants: { tenant: { id: number; fullName: string } }[];
  };
};

function presentInvoice<T extends InvoiceWithContract>({ contract, ...invoice }: T) {
  const { building, ...room } = contract.room;
  return { ...invoice, building, room, primaryTenant: contract.tenants[0]?.tenant ?? null };
}

function ownerRoom(ownerId: number, buildingId?: number) {
  return { buildingId, building: { ownerId } };
}

export async function listInvoices(ownerId: number, { buildingId, period, status }: InvoiceFilters) {
  if (buildingId !== undefined && !await prisma.building.findFirst({
    where: { id: buildingId, ownerId },
    select: { id: true },
  })) throw new AppError(404, 'Không tìm thấy tòa nhà');

  const invoices = await prisma.invoice.findMany({
    where: { period, status, contract: { room: ownerRoom(ownerId, buildingId) } },
    select: { ...invoiceFields, contract: invoiceContractFields(ownerId) },
    orderBy: [{ period: 'desc' }, { id: 'desc' }],
  });
  return invoices.map(presentInvoice);
}

export async function getInvoice(ownerId: number, id: number) {
  const invoice = await prisma.invoice.findFirst({
    where: { id, contract: { room: ownerRoom(ownerId) } },
    select: {
      ...invoiceFields,
      issuedAt: true,
      paymentCode: true,
      note: true,
      contract: invoiceDetailContractFields(ownerId),
      items: {
        select: { id: true, type: true, description: true, quantity: true, unitPrice: true, amount: true },
        orderBy: { id: 'asc' },
      },
      payments: {
        select: { id: true, amount: true, method: true, paidAt: true, note: true },
        orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      },
    },
  });
  if (!invoice) throw new AppError(404, 'Không tìm thấy hóa đơn');
  return presentInvoice(invoice);
}

type ContractReference = { roomId: number; roomName: string; contractId: number };
type SkipReason = 'ALREADY_EXISTS' | 'MULTIPLE_CONTRACTS' | 'PARTIAL_PERIOD';
type GenerationResult = {
  created: number;
  skipped: (ContractReference & { reason: SkipReason })[];
  missingReadings: ContractReference[];
};

export async function generateInvoices(ownerId: number, { buildingId, period }: GenerateInvoicesInput): Promise<GenerationResult> {
  const scope = ownerRoom(ownerId, buildingId);
  const building = await prisma.building.findFirst({
    where: { id: buildingId, ownerId },
    select: {
      name: true, waterPrice: true, waterBillingType: true, invoiceDueDay: true,
      electricityTiers: { select: { upTo: true, price: true }, orderBy: { upTo: { sort: 'asc', nulls: 'last' } } },
    },
  });
  if (!building) throw new AppError(404, 'Không tìm thấy tòa nhà');
  if (!hasValidElectricityTiers(building.electricityTiers)) {
    throw new AppError(400, `Tòa nhà “${building.name}” chưa có bảng giá điện bậc thang hợp lệ`);
  }
  if (building.waterBillingType !== 'PER_M3') {
    throw new AppError(400, `Tòa nhà “${building.name}” cần cấu hình tính tiền nước theo m³`);
  }
  if (!Number.isInteger(building.invoiceDueDay) || building.invoiceDueDay < 1 || building.invoiceDueDay > 28) {
    throw new AppError(400, `Ngày đóng tiền của tòa nhà “${building.name}” phải từ 1 đến 28`);
  }

  const bounds = invoicePeriod(period);
  const [contracts, readings] = await Promise.all([
    prisma.contract.findMany({
      where: {
        room: scope,
        status: { in: ['ACTIVE', 'ENDED'] },
        startDate: { lt: bounds.next },
        OR: [{ endDate: null }, { endDate: { gte: bounds.start } }],
      },
      select: {
        id: true, startDate: true, endDate: true, rentPrice: true, roomId: true,
        room: { select: { name: true } },
        services: {
          select: { service: { select: { name: true, price: true, buildingId: true } } },
          orderBy: { serviceId: 'asc' },
        },
        invoices: { where: { period }, select: { id: true } },
      },
      orderBy: [{ roomId: 'asc' }, { id: 'asc' }],
    }),
    prisma.meterReading.findMany({
      where: { period, room: scope },
      select: { roomId: true, period: true, electricStart: true, electricEnd: true, waterStart: true, waterEnd: true },
    }),
  ]);
  const readingsByRoom = new Map(readings.map((reading) => [reading.roomId, reading]));
  const contractsPerRoom = new Map<number, number>();
  for (const { roomId } of contracts) contractsPerRoom.set(roomId, (contractsPerRoom.get(roomId) ?? 0) + 1);

  const result: GenerationResult = { created: 0, skipped: [], missingReadings: [] };
  const drafts: { reference: ContractReference; data: Prisma.InvoiceCreateInput }[] = [];
  for (const contract of contracts) {
    const reference = { roomId: contract.roomId, roomName: contract.room.name, contractId: contract.id };
    if (contract.invoices.length) {
      result.skipped.push({ ...reference, reason: 'ALREADY_EXISTS' });
      continue;
    }
    if ((contractsPerRoom.get(contract.roomId) ?? 0) > 1) {
      result.skipped.push({ ...reference, reason: 'MULTIPLE_CONTRACTS' });
      continue;
    }
    const reading = readingsByRoom.get(contract.roomId);
    if (!reading) {
      result.missingReadings.push(reference);
      continue;
    }
    if (!coversEntireInvoicePeriod(contract, bounds)) {
      result.skipped.push({ ...reference, reason: 'PARTIAL_PERIOD' });
      continue;
    }
    if (contract.services.some(({ service }) => service.buildingId !== buildingId)) {
      throw new AppError(400, `Phòng “${reference.roomName}” có dịch vụ không thuộc tòa nhà`);
    }
    try {
      const items = buildInvoiceItems(toInvoiceInput(contract, reading, building, period));
      drafts.push({
        reference,
        data: {
          contract: { connect: { id: contract.id, room: scope } },
          period,
          status: 'DRAFT',
          totalAmount: sumItems(items),
          paymentCode: `HD${contract.id}${period.replace('-', '')}`,
          dueDate: invoiceDueDate(period, building.invoiceDueDay),
          items: { create: items },
        },
      });
    } catch (error) {
      const reason = error instanceof Error && error.message
        ? error.message
        : 'Kiểm tra chỉ số và các khoản tiền';
      throw new AppError(400, `Không tính được hóa đơn phòng “${reference.roomName}” kỳ ${period}: ${reason}`);
    }
  }

  for (const { reference, data } of drafts) {
    try {
      await prisma.$transaction((tx) => tx.invoice.create({ data, select: { id: true } }));
      result.created++;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      // PostgreSQL hủy transaction khi vi phạm unique. Kiểm tra bản thắng ngoài transaction đó.
      const existing = await prisma.invoice.findFirst({
        where: { contractId: reference.contractId, period, contract: { room: scope } },
        select: { id: true },
      });
      if (!existing) throw error;
      result.skipped.push({ ...reference, reason: 'ALREADY_EXISTS' });
    }
  }
  return result;
}

const MAX_DB_INT = 2_147_483_647;
const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const vietnamDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
const monthLabel = (period: string) => `${Number(period.slice(5))}/${period.slice(0, 4)}`;

const tenantUsers = {
  select: {
    tenants: { where: { tenant: { userId: { not: null } } }, select: { tenant: { select: { userId: true } } } },
  },
} satisfies Prisma.ContractDefaultArgs;

type TenantUsers = { contract: { tenants: { tenant: { userId: number | null } }[] } };

/** Gửi thông báo best-effort: lỗi thông báo không làm hỏng nghiệp vụ đã commit. */
async function notifyTenants(invoices: (TenantUsers & { id: number; title: string; body: string })[]) {
  await Promise.allSettled(invoices.flatMap(({ id, title, body, contract }) => contract.tenants
    .flatMap(({ tenant }) => tenant.userId === null ? [] : [notify(tenant.userId, { title, body, link: `/portal/invoices/${id}` })])));
}

function issuedNotice<T extends TenantUsers & { id: number; period: string; totalAmount: number; dueDate: Date }>(invoice: T) {
  return {
    ...invoice,
    title: `Hóa đơn tháng ${monthLabel(invoice.period)}`,
    body: `Số tiền ${vnd.format(invoice.totalAmount)}, hạn đóng ${vietnamDate.format(invoice.dueDate)}.`,
  };
}

const issueFields = {
  id: true, status: true, period: true, totalAmount: true, dueDate: true, contract: tenantUsers,
} satisfies Prisma.InvoiceSelect;

async function findOwnedInvoice<S extends Prisma.InvoiceSelect>(ownerId: number, id: number, select: S) {
  const invoice = await prisma.invoice.findFirst({ where: { id, contract: { room: ownerRoom(ownerId) } }, select });
  if (!invoice) throw new AppError(404, 'Không tìm thấy hóa đơn');
  return invoice;
}

const staleInvoice = () => new AppError(409, 'Hóa đơn vừa được cập nhật, vui lòng tải lại và thử lại');

export async function updateDraftInvoice(ownerId: number, id: number, { items, dueDate, note }: UpdateDraftInput) {
  const invoice = await findOwnedInvoice(ownerId, id, { status: true });
  if (invoice.status !== 'DRAFT') throw new AppError(400, 'Chỉ sửa được hóa đơn nháp');
  // sumItems kẹp tổng âm về 0; khi sửa tay thì phải chặn thay vì âm thầm xóa phần giảm trừ thừa.
  if (items.reduce((total, item) => total + item.amount, 0) < 0) throw new AppError(400, 'Tổng tiền sau giảm trừ không được âm');
  let totalAmount: number;
  try {
    totalAmount = sumItems(items);
  } catch (error) {
    throw new AppError(400, error instanceof Error ? error.message : 'Tổng tiền không hợp lệ');
  }
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.invoice.updateMany({ where: { id, status: 'DRAFT' }, data: { totalAmount, dueDate, note } });
    if (!count) throw staleInvoice();
    await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
    await tx.invoiceItem.createMany({ data: items.map((item) => ({ ...item, invoiceId: id })) });
  });
  return getInvoice(ownerId, id);
}

export async function issueInvoice(ownerId: number, id: number) {
  const invoice = await findOwnedInvoice(ownerId, id, issueFields);
  if (invoice.status !== 'DRAFT') throw new AppError(400, 'Chỉ phát hành được hóa đơn nháp');
  const { count } = await prisma.invoice.updateMany({
    where: { id, status: 'DRAFT', totalAmount: invoice.totalAmount },
    data: { issuedAt: new Date(), status: invoice.totalAmount === 0 ? 'PAID' : 'UNPAID' },
  });
  if (!count) throw staleInvoice();
  await notifyTenants([issuedNotice(invoice)]);
  return getInvoice(ownerId, id);
}

export async function issueBulkInvoices(ownerId: number, { buildingId, period }: GenerateInvoicesInput) {
  if (!await prisma.building.findFirst({ where: { id: buildingId, ownerId }, select: { id: true } })) {
    throw new AppError(404, 'Không tìm thấy tòa nhà');
  }
  const drafts = await prisma.invoice.findMany({
    where: { period, status: 'DRAFT', contract: { room: ownerRoom(ownerId, buildingId) } },
    select: issueFields,
    orderBy: { id: 'asc' },
  });
  const issuedAt = new Date();
  const issued = await prisma.$transaction(async (tx) => {
    const done: typeof drafts = [];
    for (const invoice of drafts) {
      const { count } = await tx.invoice.updateMany({
        where: { id: invoice.id, status: 'DRAFT', totalAmount: invoice.totalAmount },
        data: { issuedAt, status: invoice.totalAmount === 0 ? 'PAID' : 'UNPAID' },
      });
      if (count) done.push(invoice);
    }
    return done;
  });
  await notifyTenants(issued.map(issuedNotice));
  return { issued: issued.length, invoiceIds: issued.map(({ id }) => id) };
}

export async function cancelInvoice(ownerId: number, id: number, { note }: CancelInvoiceInput) {
  const invoice = await findOwnedInvoice(ownerId, id, { status: true, paidAmount: true });
  if (!(invoice.status === 'DRAFT' || (invoice.status === 'UNPAID' && invoice.paidAmount === 0))) {
    throw new AppError(400, 'Chỉ hủy được hóa đơn nháp hoặc chưa phát sinh thanh toán');
  }
  const { count } = await prisma.invoice.updateMany({
    where: { id, status: invoice.status, paidAmount: 0 },
    data: { status: 'CANCELLED', note },
  });
  if (!count) throw staleInvoice();
  return getInvoice(ownerId, id);
}

export interface ApplyPaymentInput {
  invoiceId: number;
  /** Số nguyên VND > 0. */
  amount: number;
  method: PaymentMethod;
  paidAt?: Date;
  note?: string;
  /** Mã giao dịch cổng thanh toán; trùng mã thì không ghi lần hai. */
  transactionRef?: string;
  rawPayload?: Prisma.InputJsonValue;
  /** Có khi chủ nhà thao tác; bỏ trống khi gọi từ webhook đã xác thực. */
  ownerId?: number;
}

export interface ApplyPaymentResult {
  duplicate: boolean;
  payment: { id: number; invoiceId: number; amount: number };
}

const paymentFields = { id: true, invoiceId: true, amount: true } satisfies Prisma.PaymentSelect;

async function existingPayment(db: Prisma.TransactionClient, { transactionRef, invoiceId }: ApplyPaymentInput) {
  if (!transactionRef) return null;
  const payment = await db.payment.findUnique({ where: { transactionRef }, select: paymentFields });
  if (payment && payment.invoiceId !== invoiceId) throw new AppError(409, 'Mã giao dịch đã được dùng cho hóa đơn khác');
  return payment;
}

/**
 * HÀM DÙNG CHUNG ghi nhận thanh toán (thủ công hoặc webhook VietQR).
 * Idempotent theo transactionRef; gửi thông báo cho khách thuê sau khi commit.
 */
export async function applyPayment(input: ApplyPaymentInput): Promise<ApplyPaymentResult> {
  const { invoiceId, amount, method, ownerId } = input;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new AppError(400, 'Số tiền thanh toán phải là số nguyên dương');
  let result: ApplyPaymentResult & { notice?: Parameters<typeof notifyTenants>[0][number] };
  try {
    result = await prisma.$transaction(async (tx) => {
      const existing = await existingPayment(tx, input);
      if (existing) return { duplicate: true, payment: existing };
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, ...(ownerId !== undefined && { contract: { room: ownerRoom(ownerId) } }) },
        select: { id: true, status: true, period: true, totalAmount: true, paidAmount: true, contract: tenantUsers },
      });
      if (!invoice) throw new AppError(404, 'Không tìm thấy hóa đơn');
      if (invoice.status !== 'UNPAID' && invoice.status !== 'PARTIAL') {
        throw new AppError(400, invoice.status === 'DRAFT'
          ? 'Hóa đơn chưa phát hành, không thể ghi nhận thanh toán'
          : 'Hóa đơn đã thanh toán đủ hoặc đã hủy, không thể ghi nhận thêm');
      }
      const remaining = invoice.totalAmount - invoice.paidAmount;
      // VietQR là tiền đã vào tài khoản: ghi nhận cả khi khách chuyển dư.
      if (method !== 'VIETQR' && amount > remaining) {
        throw new AppError(400, `Số tiền vượt quá số còn phải thu (${vnd.format(remaining)})`);
      }
      const paidAmount = invoice.paidAmount + amount;
      if (paidAmount > MAX_DB_INT) throw new AppError(400, 'Số tiền vượt giới hạn cho phép');
      // Khóa lạc quan: hai lần ghi đồng thời không thể cùng vượt số còn lại.
      const { count } = await tx.invoice.updateMany({
        where: { id: invoice.id, status: invoice.status, paidAmount: invoice.paidAmount },
        data: { paidAmount, status: paidAmount >= invoice.totalAmount ? 'PAID' : 'PARTIAL' },
      });
      if (!count) throw staleInvoice();
      const payment = await tx.payment.create({
        data: {
          invoiceId: invoice.id, amount, method, paidAt: input.paidAt, note: input.note,
          transactionRef: input.transactionRef, rawPayload: input.rawPayload,
        },
        select: paymentFields,
      });
      const left = Math.max(0, invoice.totalAmount - paidAmount);
      return {
        duplicate: false,
        payment,
        notice: {
          ...invoice,
          title: 'Đã ghi nhận thanh toán',
          body: `Hóa đơn tháng ${monthLabel(invoice.period)}: đã nhận ${vnd.format(amount)}. `
            + (left ? `Còn lại ${vnd.format(left)}.` : 'Hóa đơn đã thanh toán đủ.'),
        },
      };
    });
  } catch (error) {
    // Webhook gửi lặp đồng thời: bản thua vi phạm unique transactionRef, đọc lại bản thắng.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002' || !input.transactionRef) throw error;
    const payment = await existingPayment(prisma, input);
    if (!payment) throw error;
    return { duplicate: true, payment };
  }
  const { notice, ...outcome } = result;
  if (notice) await notifyTenants([notice]);
  return outcome;
}
