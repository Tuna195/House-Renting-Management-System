import { redactPii } from '../../lib/pii-crypto';
import { Prisma, type PaymentMethod } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/app-error';
import { buildInvoiceItems, sumItems } from '../billing/billing';
import { notifyBatch, type NotifyInput } from '../notifications/notifications.service';
import { emitChange } from '../../lib/realtime';
import {
  assertCanApplyPayment, assertCanCancelInvoice, assertCanEditDraft, assertCanIssueInvoice, resolveIssuedStatus, resolvePaymentStatus,
} from './invoice-state';
import { hasValidElectricityTiers, invoiceDueDate, invoicePeriod, missingHandover, toInvoiceInput } from './invoices.input';
import type { BuildingPeriodInput, CancelInvoiceInput, GenerateInvoicesInput, InvoiceIssueRunInput, InvoicePreflightQuery, UpdateDraftInput } from './invoices.schema';
import { requireInvoiceBuilding } from './invoices.list';
import { appendInvoiceAudit, landlordActor, listTransferReports, type AuditActor } from './invoice-audit';
import { sealInvoices, verifyInvoiceIntegrity, withSnapshotNames } from './invoice-integrity';
import { resolveInvoiceQr } from './invoice-qr';
import { newPaymentCode } from './payment-code';

const invoiceFields = {
  id: true,
  contractId: true,
  period: true,
  revision: true,
  status: true,
  totalAmount: true,
  paidAmount: true,
  dueDate: true,
} satisfies Prisma.InvoiceSelect;

function invoiceContractFields(ownerId: number) {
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

type InvoiceWithContract = Prisma.InvoiceGetPayload<{
  select: typeof invoiceFields & { contract: ReturnType<typeof invoiceContractFields> };
}>;

function presentInvoice<T extends InvoiceWithContract>({ contract, ...invoice }: T) {
  const { building, ...room } = contract.room;
  return { ...invoice, building, room, primaryTenant: contract.tenants[0]?.tenant ?? null };
}

function ownerRoom(ownerId: number, buildingId?: number) {
  return { buildingId, building: { ownerId } };
}

export async function getInvoice(ownerId: number, id: number) {
  const invoice = await prisma.invoice.findFirst({
    where: { id, contract: { room: ownerRoom(ownerId) } },
    select: {
      ...invoiceFields,
      issuedAt: true,
      paymentCode: true,
      note: true,
      issuedSnapshot: true,
      contract: invoiceContractFields(ownerId),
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
  const { issuedSnapshot, ...rest } = invoice;
  const integrity = await verifyInvoiceIntegrity(id);
  const [qrResult, transferReports] = await Promise.all([
    resolveInvoiceQr({
      invoiceId: id,
      status: invoice.status,
      totalAmount: invoice.totalAmount,
      paidAmount: invoice.paidAmount,
      paymentCode: invoice.paymentCode,
      issuedSnapshot,
      integrity,
    }),
    listTransferReports(id),
  ]);
  return { ...withSnapshotNames(presentInvoice(rest), issuedSnapshot), integrity, ...qrResult, transferReports };
}

export type PreflightCode =
  | 'INVALID_ELECTRICITY_TIERS' | 'WATER_NOT_PER_M3' | 'INVALID_DUE_DAY'
  | 'NO_CONTRACT' | 'MULTIPLE_CONTRACTS' | 'PARTIAL_PERIOD'
  | 'MISSING_READING' | 'ALREADY_EXISTS' | 'INVALID_SERVICE' | 'CALCULATION_ERROR';
type Ref = { id: number; name: string };
export type PreflightIssue = { code: PreflightCode; message: string; building: Ref; room: Ref | null; contractId: number | null };
type Eligible = { building: Ref; room: Ref; contractId: number; totalAmount: number };
type EligibleDraft = Eligible & {
  dueDate: Date;
  items: ReturnType<typeof buildInvoiceItems>;
  // Giữ đầu vào để tính lại trong transaction theo chỉ số đã khóa.
  inputs: { contract: Parameters<typeof toInvoiceInput>[0]; building: Parameters<typeof toInvoiceInput>[2] };
};

type BuildingConfig = {
  name: string;
  waterBillingType: string;
  invoiceDueDay: number;
  electricityTiers: Parameters<typeof hasValidElectricityTiers>[0];
};

function buildingConfigIssues(building: BuildingConfig): { code: PreflightCode; message: string }[] {
  const issues: { code: PreflightCode; message: string }[] = [];
  if (!hasValidElectricityTiers(building.electricityTiers)) {
    issues.push({ code: 'INVALID_ELECTRICITY_TIERS', message: `Tòa nhà “${building.name}” chưa có bảng giá điện bậc thang hợp lệ` });
  }
  if (building.waterBillingType !== 'PER_M3') {
    issues.push({ code: 'WATER_NOT_PER_M3', message: `Tòa nhà “${building.name}” cần cấu hình tính tiền nước theo m³` });
  }
  if (!Number.isInteger(building.invoiceDueDay) || building.invoiceDueDay < 1 || building.invoiceDueDay > 28) {
    issues.push({ code: 'INVALID_DUE_DAY', message: `Ngày đóng tiền của tòa nhà “${building.name}” phải từ 1 đến 28` });
  }
  return issues;
}

/** Kiểm tra mọi phòng trong phạm vi: phòng đủ điều kiện kèm bản nháp, phòng chưa đủ kèm mã lý do. */
async function checkInvoiceScope(ownerId: number, input: GenerateInvoicesInput) {
  const { period } = input;
  const roomIds = input.scope === 'ROOM' ? [input.roomId] : input.scope === 'ROOMS' ? [...new Set(input.roomIds)] : undefined;
  const roomWhere = roomIds && { id: { in: roomIds } };
  const bounds = invoicePeriod(period);
  const buildings = await prisma.building.findMany({
    where: {
      ownerId,
      ...(input.scope === 'BUILDING' && { id: input.buildingId }),
      ...(roomWhere && { rooms: { some: roomWhere } }),
    },
    select: {
      id: true, name: true, waterPrice: true, waterBillingType: true, invoiceDueDay: true,
      electricityTiers: { select: { upTo: true, price: true }, orderBy: { upTo: { sort: 'asc', nulls: 'last' } } },
      rooms: {
        where: roomWhere,
        select: {
          id: true, name: true,
          contracts: {
            where: {
              status: { in: ['ACTIVE', 'ENDED'] },
              startDate: { lt: bounds.next },
              OR: [{ endDate: null }, { endDate: { gte: bounds.start } }],
            },
            select: {
              id: true, startDate: true, endDate: true, rentPrice: true,
              moveInElectric: true, moveInWater: true, moveOutElectric: true, moveOutWater: true,
              services: {
                select: { service: { select: { name: true, price: true, buildingId: true } } },
                orderBy: { serviceId: 'asc' },
              },
              // Hóa đơn đã hủy không chặn việc tạo phiên bản mới cho kỳ.
              invoices: { where: { period, status: { not: 'CANCELLED' } }, select: { id: true } },
            },
            orderBy: { id: 'asc' },
          },
          meterReadings: {
            where: { period },
            select: { period: true, electricStart: true, electricEnd: true, waterStart: true, waterEnd: true },
          },
        },
        orderBy: { id: 'asc' },
      },
    },
    orderBy: { id: 'asc' },
  });
  if (input.scope === 'BUILDING' && !buildings.length) throw new AppError(404, 'Không tìm thấy tòa nhà');
  if (roomIds && buildings.reduce((count, { rooms }) => count + rooms.length, 0) !== roomIds.length) {
    throw new AppError(404, 'Không tìm thấy phòng');
  }

  const periodText = `kỳ ${monthLabel(period)}`;
  const issues: PreflightIssue[] = [];
  const eligible: EligibleDraft[] = [];
  for (const { rooms, ...building } of buildings) {
    const buildingRef = { id: building.id, name: building.name };
    const blockers = buildingConfigIssues(building);
    issues.push(...blockers.map((issue) => ({ ...issue, building: buildingRef, room: null, contractId: null })));
    for (const { contracts, meterReadings: [reading], ...room } of rooms) {
      const roomRef = { id: room.id, name: room.name };
      const skip = (code: PreflightCode, message: string, contractId: number | null = null) => {
        issues.push({ code, message, building: buildingRef, room: roomRef, contractId });
      };
      if (!contracts.length) {
        skip('NO_CONTRACT', `Phòng “${room.name}” chưa có hợp đồng hiệu lực trong ${periodText}`);
        continue;
      }
      // Đổi khách trong kỳ: một bộ chỉ số của phòng được tách theo chỉ số bàn giao của từng hợp đồng.
      const turnover = contracts.length > 1;
      for (const contract of contracts) {
        if (contract.invoices.length) {
          skip('ALREADY_EXISTS', `Phòng “${room.name}” đã có hóa đơn ${periodText}`, contract.id);
          continue;
        }
        if (!reading) {
          skip('MISSING_READING', `Phòng “${room.name}” chưa nhập chỉ số điện, nước ${periodText}`, contract.id);
          continue;
        }
        const missing = turnover ? missingHandover(contract, period) : [];
        if (missing.length) {
          skip('MULTIPLE_CONTRACTS', `Phòng “${room.name}” đổi khách trong ${periodText}: hợp đồng #${contract.id} `
            + `chưa ghi ${missing.join(' và ')} nên chưa tách được tiền điện nước`, contract.id);
          continue;
        }
        if (contract.services.some(({ service }) => service.buildingId !== building.id)) {
          skip('INVALID_SERVICE', `Phòng “${room.name}” có dịch vụ không thuộc tòa nhà`, contract.id);
          continue;
        }
        // Cấu hình tòa nhà sai đã được báo một lần ở cấp tòa nhà.
        if (blockers.length) continue;
        // Vào/trả phòng giữa tháng: tiền phòng chia theo số ngày ở (toInvoiceInput),
        // điện nước tính theo chỉ số bàn giao nếu có, không thì theo chỉ số của kỳ.
        try {
          const items = buildInvoiceItems(toInvoiceInput(contract, reading, building, period));
          const totalAmount = sumItems(items);
          eligible.push({
            building: buildingRef, room: roomRef, contractId: contract.id, totalAmount,
            dueDate: invoiceDueDate(period, building.invoiceDueDay), items, inputs: { contract, building },
          });
        } catch (error) {
          const reason = error instanceof Error && error.message ? error.message : 'Kiểm tra chỉ số và các khoản tiền';
          skip('CALCULATION_ERROR', `Không tính được hóa đơn phòng “${room.name}” ${periodText}: ${reason}`, contract.id);
        }
      }
    }
  }
  return { eligible, issues };
}

const previewPageSize = 10;
const generationBatchSize = 50;

function previewRow({ building, room, contractId, totalAmount }: EligibleDraft): Eligible {
  return { building, room, contractId, totalAmount };
}

function issueCounts(issues: PreflightIssue[]) {
  const counts: Partial<Record<PreflightCode, number>> = {};
  for (const { code } of issues) counts[code] = (counts[code] ?? 0) + 1;
  return counts;
}

export async function preflightInvoices(ownerId: number, input: GenerateInvoicesInput, view?: InvoicePreflightQuery) {
  const { eligible, issues } = await checkInvoiceScope(ownerId, input);
  if (view?.group === 'SUMMARY') {
    return { readyCount: eligible.length, totalAmount: eligible.reduce((sum, row) => sum + row.totalAmount, 0), issueCounts: issueCounts(issues) };
  }
  if (view?.group) {
    const offset = (view.page - 1) * previewPageSize;
    if (view.group === 'READY') {
      return { rows: eligible.slice(offset, offset + previewPageSize).map(previewRow), total: eligible.length };
    }
    const group = issues.filter(({ code }) => code === view.group);
    return { rows: group.slice(offset, offset + previewPageSize), total: group.length };
  }
  return { period: input.period, eligible: eligible.map(previewRow), issues };
}

type ReadingRow = { roomId: number; period: string; electricStart: number; electricEnd: number; waterStart: number; waterEnd: number };

/** Một lô nguyên tử: khóa hợp đồng và chỉ số, tính lại bằng billing.ts rồi ghi hóa đơn cùng các dòng khoản. */
async function createDraftBatch(ownerId: number, period: string, drafts: EligibleDraft[], actor: AuditActor) {
  return prisma.$transaction(async (tx) => {
    const skipped: PreflightIssue[] = [];
    // Sắp theo ID để hai lô giao nhau (cron và tạo tay) không deadlock.
    const locked = await tx.$queryRaw<{ id: number }[]>`
      SELECT c.id FROM "Contract" c JOIN "Room" r ON r.id = c."roomId" JOIN "Building" b ON b.id = r."buildingId"
      WHERE c.id IN (${Prisma.join(drafts.map(({ contractId }) => contractId))}) AND b."ownerId" = ${ownerId}
      ORDER BY c.id FOR UPDATE OF c`;
    if (locked.length !== drafts.length) throw new AppError(409, 'Phòng vừa thay đổi, vui lòng kiểm tra và thử lại');
    // FOR SHARE chờ lượt sửa chỉ số đang chạy và chặn lượt mới tới khi lô commit: số trên hóa đơn khớp số đã lưu.
    const readings = await tx.$queryRaw<ReadingRow[]>`
      SELECT "roomId", period, "electricStart", "electricEnd", "waterStart", "waterEnd" FROM "MeterReading"
      WHERE "roomId" IN (${Prisma.join(drafts.map(({ room }) => room.id))}) AND period = ${period}
      ORDER BY "roomId" FOR SHARE`;
    const readingByRoom = new Map(readings.map((reading) => [reading.roomId, reading]));
    const history = await tx.invoice.groupBy({
      by: ['contractId', 'status'], where: { contractId: { in: locked.map(({ id }) => id) }, period }, _max: { revision: true },
    });
    const active = new Set(history.filter(({ status }) => status !== 'CANCELLED').map(({ contractId }) => contractId));
    const versions = new Map(history.filter(({ status }) => status === 'CANCELLED').map(({ contractId, _max }) => [contractId, _max.revision ?? 0]));
    const label = `kỳ ${monthLabel(period)}`;
    const newDrafts: EligibleDraft[] = [];
    for (const draft of drafts) {
      const { building, room, contractId, inputs } = draft;
      const skip = (code: PreflightCode, message: string) => skipped.push({ code, message, building, room, contractId });
      if (active.has(contractId)) {
        skip('ALREADY_EXISTS', `Phòng “${room.name}” đã có hóa đơn ${label}`);
        continue;
      }
      const reading = readingByRoom.get(room.id);
      if (!reading) {
        skip('MISSING_READING', `Phòng “${room.name}” chưa nhập chỉ số điện, nước ${label}`);
        continue;
      }
      try {
        const items = buildInvoiceItems(toInvoiceInput(inputs.contract, reading, inputs.building, period));
        newDrafts.push({ ...draft, items, totalAmount: sumItems(items) });
      } catch (error) {
        const reason = error instanceof Error && error.message ? error.message : 'Kiểm tra chỉ số và các khoản tiền';
        skip('CALCULATION_ERROR', `Không tính được hóa đơn phòng “${room.name}” ${label}: ${reason}`);
      }
    }
    if (!newDrafts.length) return { created: 0, skipped };

    const created = await tx.invoice.createManyAndReturn({
      data: newDrafts.map(({ contractId, dueDate, totalAmount }) => {
        const revision = (versions.get(contractId) ?? 0) + 1;
        return { contractId, period, totalAmount, dueDate, revision, paymentCode: newPaymentCode(period) };
      }),
      select: { id: true, contractId: true, revision: true, totalAmount: true, paymentCode: true },
    });
    const invoiceIds = new Map(created.map(({ contractId, id }) => [contractId, id]));
    await tx.invoiceItem.createMany({ data: newDrafts.flatMap(({ contractId, items }) =>
      items.map((item) => ({ ...item, invoiceId: invoiceIds.get(contractId)! }))) });
    const action = actor.type === 'CRON' ? 'DRAFT_CREATED_CRON' : 'DRAFT_CREATED_MANUAL';
    await appendInvoiceAudit(tx, actor, created.map(({ id, contractId, ...payload }) => ({ invoiceId: id, action, payload })));
    return { created: created.length, skipped };
  });
}

const RETRYABLE_DB_CODES = new Set(['40P01', '40001']);

function isRetryable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  // P2002: lô khác vừa ghi trước (chốt chặn partial unique index); chạy lại sẽ thấy ALREADY_EXISTS.
  if (error.code === 'P2034' || error.code === 'P2002') return true;
  const dbCode = (error.meta as { code?: string } | undefined)?.code;
  return error.code === 'P2010' && dbCode !== undefined && RETRYABLE_DB_CODES.has(dbCode);
}

/** Thử lại tối đa 2 lần khi xung đột ghi, deadlock hoặc trùng unique, có backoff ngắn. */
async function withWriteRetry<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isRetryable(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * attempt + Math.random() * 25));
    }
  }
}

/** Tạo nháp cho phòng đủ điều kiện theo lô 50 hợp đồng; phòng bị bỏ qua được trả lại nguyên lý do để hiển thị. */
export async function generateInvoices(ownerId: number, input: GenerateInvoicesInput, actor: AuditActor = landlordActor(ownerId)) {
  const { period } = input;
  const { eligible, issues } = await checkInvoiceScope(ownerId, input);
  const result = { created: 0, skipped: issues };
  for (let offset = 0; offset < eligible.length; offset += generationBatchSize) {
    const batch = eligible.slice(offset, offset + generationBatchSize);
    const { created, skipped } = await withWriteRetry(() => createDraftBatch(ownerId, period, batch, actor));
    if (created) emitChange([ownerId], 'invoice:changed');
    result.created += created;
    result.skipped.push(...skipped);
  }
  return result;
}

export function summarizeInvoiceGeneration({ created, skipped }: Awaited<ReturnType<typeof generateInvoices>>) {
  return { created, issueCounts: issueCounts(skipped) };
}

const MAX_DB_INT = 2_147_483_647;
const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const vietnamDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
const monthLabel = (period: string) => `${Number(period.slice(5))}/${period.slice(0, 4)}`;

const tenantUsers = {
  select: {
    room: { select: { id: true, name: true, building: { select: { id: true, name: true } } } },
    tenants: { where: { tenant: { userId: { not: null } } }, select: { tenant: { select: { userId: true } } } },
  },
} satisfies Prisma.ContractDefaultArgs;

type TenantUsers = {
  contract: { room: { id: number; name: string; building: { id: number; name: string } }; tenants: { tenant: { userId: number | null } }[] };
};
type TenantNotice = TenantUsers & { id: number; period: string; title: string; body: string; category: NonNullable<NotifyInput['category']> };

/** Mỗi khách có tài khoản trong hợp đồng một dòng, kèm nhãn Tòa / Phòng / Kỳ để giao diện gắn badge. */
function tenantNoticeRows(invoices: TenantNotice[]) {
  return invoices.flatMap(({ id, period, title, body, category, contract: { room, tenants } }) => tenants.flatMap(({ tenant }) => tenant.userId === null ? [] : [{
    userId: tenant.userId,
    data: {
      title, body, category, link: `/portal/invoices/${id}`,
      metadata: { buildingId: room.building.id, buildingName: room.building.name, roomId: room.id, roomName: room.name, period, invoiceId: id },
    },
  }]));
}

/** Gửi thông báo best-effort: lỗi thông báo không làm hỏng nghiệp vụ đã commit. */
async function notifyTenants(invoices: TenantNotice[]) {
  emitChange(tenantNoticeRows(invoices).map(({ userId }) => userId), 'invoice:changed');
  try {
    await notifyBatch(tenantNoticeRows(invoices));
  } catch (error) {
    console.error('Lỗi gửi thông báo hóa đơn:', error);
  }
}

function issuedNotice<T extends TenantUsers & { id: number; period: string; totalAmount: number; dueDate: Date }>(invoice: T) {
  return {
    ...invoice,
    category: 'INVOICE_ISSUED' as const,
    title: `Hóa đơn tháng ${monthLabel(invoice.period)}`,
    body: `Số tiền ${vnd.format(invoice.totalAmount)}, hạn đóng ${vietnamDate.format(invoice.dueDate)}.`,
  };
}

const issueBatchSize = 100;

/** Mỗi request xử lý một lô và ghi tiến độ cùng transaction với hóa đơn và thông báo. */
export async function advanceInvoiceIssueRun(ownerId: number, { buildingId, period, runId }: InvoiceIssueRunInput) {
  await requireInvoiceBuilding(ownerId, buildingId);
  const recipients: number[] = [];
  const outcome = await prisma.$transaction(async (tx) => {
    if (!await tx.invoiceIssueRun.findUnique({ where: { id: runId }, select: { id: true } })) {
      await tx.$executeRaw`
        INSERT INTO "InvoiceIssueRun" (id, "buildingId", period, "throughId", total)
        SELECT ${runId}::uuid, ${buildingId}, ${period}, coalesce(max(i.id), 0), count(*)::int
        FROM "Invoice" i JOIN "Contract" c ON c.id = i."contractId"
        JOIN "Room" r ON r.id = c."roomId" JOIN "Building" b ON b.id = r."buildingId"
        WHERE b.id = ${buildingId} AND b."ownerId" = ${ownerId} AND i.period = ${period} AND i.status = 'DRAFT'
        ON CONFLICT (id) DO NOTHING`;
    }
    await tx.$queryRaw`SELECT id FROM "InvoiceIssueRun" WHERE id = ${runId}::uuid FOR UPDATE`;
    const run = await tx.invoiceIssueRun.findFirst({ where: { id: runId, buildingId, period, building: { ownerId } } });
    if (!run) throw new AppError(404, 'Không tìm thấy đợt phát hành');
    if (run.done) return { total: run.total, issued: run.issued, done: true };

    const locked = await tx.$queryRaw<{ id: number }[]>`
      SELECT i.id FROM "Invoice" i JOIN "Contract" c ON c.id = i."contractId"
      JOIN "Room" r ON r.id = c."roomId" JOIN "Building" b ON b.id = r."buildingId"
      WHERE b.id = ${buildingId} AND b."ownerId" = ${ownerId} AND i.period = ${period} AND i.status = 'DRAFT'
        AND i.id > ${run.afterId} AND i.id <= ${run.throughId}
      ORDER BY i.id LIMIT ${issueBatchSize} FOR UPDATE OF i`;
    const ids = locked.map(({ id }) => id);
    const drafts = ids.length ? await tx.invoice.findMany({ where: { id: { in: ids } }, select: issueFields }) : [];
    if (drafts.length) {
      await tx.$executeRaw`UPDATE "Invoice" SET
        status = CASE WHEN "totalAmount" = 0 THEN 'PAID'::"InvoiceStatus" ELSE 'UNPAID'::"InvoiceStatus" END,
        "updatedAt" = now() AT TIME ZONE 'UTC'
        WHERE id IN (${Prisma.join(ids)})`;
      // issuedAt ghi qua Prisma trong sealInvoices để giữ đúng UTC (DB đặt múi giờ VN).
      await sealIssued(tx, ownerId, drafts, new Date());
      const notices = tenantNoticeRows(drafts.map(issuedNotice));
      await notifyBatch(notices, tx);
      recipients.push(...notices.map(({ userId }) => userId));
    }
    const afterId = ids.at(-1) ?? run.afterId;
    return tx.invoiceIssueRun.update({
      where: { id: runId },
      data: { afterId, issued: { increment: drafts.length }, done: ids.length < issueBatchSize || afterId === run.throughId },
      select: { total: true, issued: true, done: true },
    });
  });
  emitChange(recipients, 'notifications:changed');
  emitChange([ownerId, ...recipients], 'invoice:changed');
  return outcome;
}

const issueFields = {
  id: true, status: true, period: true, totalAmount: true, dueDate: true, contract: tenantUsers,
} satisfies Prisma.InvoiceSelect;

/** Niêm phong các hóa đơn vừa chuyển khỏi DRAFT và ghi nhật ký ISSUED, trong transaction phát hành. */
async function sealIssued(tx: Prisma.TransactionClient, ownerId: number, invoices: { id: number; totalAmount: number }[], issuedAt: Date) {
  const hashes = await sealInvoices(tx, invoices.map(({ id }) => id), issuedAt);
  await appendInvoiceAudit(tx, landlordActor(ownerId), invoices.map(({ id, totalAmount }) => ({
    invoiceId: id, action: 'ISSUED', payload: { status: resolveIssuedStatus({ totalAmount }), totalAmount, integrityHash: hashes.get(id) ?? null },
  })));
}

async function findOwnedInvoice<S extends Prisma.InvoiceSelect>(ownerId: number, id: number, select: S) {
  const invoice = await prisma.invoice.findFirst({ where: { id, contract: { room: ownerRoom(ownerId) } }, select });
  if (!invoice) throw new AppError(404, 'Không tìm thấy hóa đơn');
  return invoice;
}

const staleInvoice = () => new AppError(409, 'Hóa đơn vừa được cập nhật, vui lòng tải lại và thử lại');

export async function updateDraftInvoice(ownerId: number, id: number, { items, dueDate, note }: UpdateDraftInput) {
  assertCanEditDraft(await findOwnedInvoice(ownerId, id, { status: true }));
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
    await appendInvoiceAudit(tx, landlordActor(ownerId), [{ invoiceId: id, action: 'DRAFT_EDITED', payload: { totalAmount, itemCount: items.length } }]);
  });
  emitChange([ownerId], 'invoice:changed');
  return getInvoice(ownerId, id);
}

export async function issueInvoice(ownerId: number, id: number) {
  const invoice = await findOwnedInvoice(ownerId, id, issueFields);
  assertCanIssueInvoice(invoice);
  const issuedAt = new Date();
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.invoice.updateMany({
      where: { id, status: 'DRAFT', totalAmount: invoice.totalAmount },
      data: { issuedAt, status: resolveIssuedStatus(invoice) },
    });
    if (!count) throw staleInvoice();
    await sealIssued(tx, ownerId, [invoice], issuedAt);
  });
  emitChange([ownerId], 'invoice:changed');
  await notifyTenants([issuedNotice(invoice)]);
  return getInvoice(ownerId, id);
}

export async function issueBulkInvoices(ownerId: number, { buildingId, period }: BuildingPeriodInput) {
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
        data: { issuedAt, status: resolveIssuedStatus(invoice) },
      });
      if (count) done.push(invoice);
    }
    await sealIssued(tx, ownerId, done, issuedAt);
    return done;
  });
  if (issued.length) emitChange([ownerId], 'invoice:changed');
  await notifyTenants(issued.map(issuedNotice));
  return { issued: issued.length, invoiceIds: issued.map(({ id }) => id) };
}

export async function cancelInvoice(ownerId: number, id: number, { note }: CancelInvoiceInput) {
  const invoice = await findOwnedInvoice(ownerId, id, { status: true, paidAmount: true, contract: tenantUsers });
  assertCanCancelInvoice(invoice);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.invoice.updateMany({
      where: { id, status: invoice.status, paidAmount: 0 },
      data: { status: 'CANCELLED', note },
    });
    if (!count) throw staleInvoice();
    await appendInvoiceAudit(tx, landlordActor(ownerId), [{ invoiceId: id, action: 'CANCELLED', payload: { from: invoice.status, note: note ?? null } }]);
  });
  emitChange([ownerId, ...(invoice.contract?.tenants ?? []).flatMap(({ tenant }) => tenant.userId ?? [])], 'invoice:changed');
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
  /** Đối chiếu tài khoản nhận đã niêm phong trong cùng transaction khi gọi qua webhook. */
  validateReceiver?: (tx: Prisma.TransactionClient) => Promise<void>;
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
  let result: ApplyPaymentResult & { notice?: Parameters<typeof notifyTenants>[0][number]; recipientOwnerId?: number };
  try {
    result = await prisma.$transaction(async (tx) => {
      const existing = await existingPayment(tx, input);
      if (existing) return { duplicate: true, payment: existing };
      if (input.validateReceiver) {
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId} FOR UPDATE`;
        // Đọc lại sau khi lấy khóa để nhận ra webhook cùng giao dịch vừa commit.
        const previous = await existingPayment(tx, input);
        if (previous) return { duplicate: true, payment: previous };
        await input.validateReceiver(tx);
      }
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, ...(ownerId !== undefined && { contract: { room: ownerRoom(ownerId) } }) },
        select: { id: true, status: true, period: true, totalAmount: true, paidAmount: true,
          contract: { select: {
            ...tenantUsers.select,
            room: { select: { id: true, name: true, building: { select: { id: true, name: true, ownerId: true } } } },
          } },
        },
      });
      if (!invoice) throw new AppError(404, 'Không tìm thấy hóa đơn');
      assertCanApplyPayment(invoice);
      const remaining = invoice.totalAmount - invoice.paidAmount;
      // VietQR là tiền đã vào tài khoản: ghi nhận cả khi khách chuyển dư; chủ nhà nhập tay bắt buộc ghi chú khoản dư.
      if (method !== 'VIETQR' && amount > remaining) {
        throw new AppError(400, `Số tiền vượt quá số còn phải thu (${vnd.format(remaining)})`);
      }
      if (method === 'VIETQR' && amount > remaining && ownerId !== undefined && !input.note?.trim()) {
        throw new AppError(400, 'Vui lòng nhập ghi chú xử lý khoản tiền thừa khi ghi nhận chuyển dư qua VietQR');
      }
      const paidAmount = invoice.paidAmount + amount;
      if (paidAmount > MAX_DB_INT) throw new AppError(400, 'Số tiền vượt giới hạn cho phép');
      // Khóa lạc quan: hai lần ghi đồng thời không thể cùng vượt số còn lại.
      const status = resolvePaymentStatus({ totalAmount: invoice.totalAmount, paidAmount });
      const { count } = await tx.invoice.updateMany({
        where: { id: invoice.id, status: invoice.status, paidAmount: invoice.paidAmount },
        data: { paidAmount, status },
      });
      if (!count) throw staleInvoice();
      const payment = await tx.payment.create({
        data: {
          invoiceId: invoice.id, amount, method, paidAt: input.paidAt, note: input.note,
          transactionRef: input.transactionRef,
          rawPayload: input.rawPayload === undefined ? undefined : redactPii(input.rawPayload) as Prisma.InputJsonValue,
        },
        select: paymentFields,
      });
      await appendInvoiceAudit(tx, ownerId === undefined ? { type: 'WEBHOOK', id: null } : landlordActor(ownerId), [{
        invoiceId: invoice.id, action: 'PAYMENT_APPLIED',
        payload: { paymentId: payment.id, amount, method, paidAmount, status, transactionRef: input.transactionRef ?? null },
      }]);
      const left = Math.max(0, invoice.totalAmount - paidAmount);
      const overpaid = Math.max(0, paidAmount - invoice.totalAmount);
      return {
        duplicate: false,
        payment,
        recipientOwnerId: invoice.contract.room.building.ownerId,
        notice: {
          ...invoice,
          category: 'PAYMENT_RECEIVED' as const,
          title: 'Đã ghi nhận thanh toán',
          body: `Hóa đơn tháng ${monthLabel(invoice.period)}: đã nhận ${vnd.format(amount)}. `
            + (left ? `Còn lại ${vnd.format(left)}.` : overpaid ? `Hóa đơn đã thanh toán đủ (trả dư ${vnd.format(overpaid)}).` : 'Hóa đơn đã thanh toán đủ.'),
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
  const { notice, recipientOwnerId, ...outcome } = result;
  if (notice) {
    const recipient = ownerId ?? recipientOwnerId;
    if (recipient !== undefined) emitChange([recipient], 'invoice:paid', { roomName: notice.contract.room.name, amount });
    await notifyTenants([notice]);
  }
  return outcome;
}
