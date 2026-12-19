import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { emitChange } from '../../lib/realtime';
import { currentUser } from '../../middlewares/auth';
import { validationError } from '../../utils/api-errors';
import { AppError } from '../../utils/app-error';
import { databaseIdSchema, httpIdSchema } from '../../validation/id.schema';
import { BANK_BINS } from '../buildings/bank-bins';
import { verifyInvoiceIntegrity } from './invoice-integrity';
import { isDemoAccountAllowed, resolveInvoiceQr } from './invoice-qr';
import { applyPayment } from './invoices.service';
import { paymentCodesIn } from './payment-code';
import { notify } from '../notifications/notifications.service';

const payloadSchema = z.object({
  id: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  gateway: z.string().trim().min(1).max(100),
  accountNumber: z.string().trim().regex(/^\d{5,24}$/),
  code: z.string().max(100).nullish(),
  content: z.string().max(2048),
  transferType: z.enum(['in', 'out']),
  transferAmount: z.number().int().positive().max(2_147_483_647),
  transactionDate: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/),
});

export function validSePaySignature(body: Buffer, timestamp: string, signature: string, secret: string, now = Date.now()) {
  if (!/^\d{10}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300 || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

const bankKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

function verifiedOwner(bin: string | undefined, accountNumber: string) {
  const prefix = `${bin}:${accountNumber}=`;
  const owners = new Set(env.SEPAY_ACCOUNT_OWNERS?.split(',').map((entry) => entry.trim())
    .filter((entry) => entry.startsWith(prefix)).map((entry) => Number(entry.slice(prefix.length))));
  const [id] = owners;
  return owners.size === 1 && Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

async function ownerOfReceivingAccount(bin: string | undefined, accountNumber: string) {
  if (env.VIETQR_MODE === 'live') {
    const id = verifiedOwner(bin, accountNumber);
    return id && await prisma.user.findFirst({ where: { id, role: 'LANDLORD' }, select: { id: true } }) ? id : null;
  }
  if (!bin || !isDemoAccountAllowed(bin, accountNumber, env.VIETQR_DEMO_ACCOUNTS)) return null;
  const buildings = await prisma.building.findMany({
    where: { bankBin: bin, bankAccountNo: accountNumber }, select: { ownerId: true }, distinct: ['ownerId'], take: 2,
  });
  return buildings.length === 1 ? buildings[0].ownerId : null;
}

export async function receiveSePayWebhook(req: Request, res: Response) {
  const secret = env.SEPAY_WEBHOOK_SECRET;
  if (!secret) throw new AppError(404, 'Chưa cấu hình webhook thanh toán');
  if (!req.is('application/json') || !req.rawBody || req.rawBody.length > 16_384) throw new AppError(400, 'Payload webhook không hợp lệ');
  if (!validSePaySignature(req.rawBody, req.get('X-SePay-Timestamp') ?? '', req.get('X-SePay-Signature') ?? '', secret)) {
    throw new AppError(401, 'Chữ ký webhook không hợp lệ hoặc đã hết hạn');
  }
  const parsed = payloadSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'Dữ liệu giao dịch SePay không hợp lệ');
  const { id, gateway, accountNumber, code, content, transferType, transferAmount, transactionDate } = parsed.data;
  const ack = (result: string) => {
    console.info('[sepay]', { id, result });
    res.json({ success: true, result });
  };
  if (id === 0 || transferType === 'out') return ack('IGNORED');
  const paidAt = new Date(`${transactionDate.replace(' ', 'T')}+07:00`);
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() - Date.now() > 300_000) {
    throw new AppError(400, 'Thời điểm giao dịch không hợp lệ');
  }
  const externalId = `SEPAY:${id}`;
  if (await prisma.webhookEvent.findUnique({ where: { externalId }, select: { id: true } })) return ack('DUPLICATE');
  const providerBank = bankKey(gateway);
  const banks = BANK_BINS.filter((bank) => [bank.shortName, bank.code, bank.bin].some((name) => bankKey(name) === providerBank));
  const bankBin = banks.length === 1 ? banks[0].bin : undefined;
  const codes = new Set([...paymentCodesIn(content), ...paymentCodesIn(code ?? '')]);
  const paymentCode = codes.size === 1 ? [...codes][0] : null;
  const logUnmatched = async (reason: string) => {
    const ownerId = await ownerOfReceivingAccount(bankBin, accountNumber);
    await prisma.webhookEvent.upsert({
      where: { externalId },
      create: { externalId, reason, ownerId, status: 'UNMATCHED', amount: transferAmount, paidAt, paymentCode },
      update: {},
    });
    if (ownerId !== null) emitChange([ownerId], 'invoice:changed');
    return ack(reason);
  };
  if (codes.size > 1) return logUnmatched('AMBIGUOUS_CODE');
  if (!paymentCode) return logUnmatched('NO_PAYMENT_CODE');
  const invoice = await prisma.invoice.findUnique({
    where: { paymentCode }, select: { id: true, contract: { select: { room: { select: { building: { select: { ownerId: true } } } } } } },
  });
  if (!invoice) return logUnmatched('INVOICE_NOT_FOUND');
  const ownerId = invoice.contract.room.building.ownerId;
  if (env.VIETQR_MODE === 'live' && verifiedOwner(bankBin, accountNumber) !== ownerId) return logUnmatched('RECEIVER_OR_INVOICE_MISMATCH');

  try {
    const outcome = await applyPayment({
      invoiceId: invoice.id, method: 'VIETQR', amount: transferAmount, paidAt, transactionRef: externalId,
      rawPayload: { provider: 'SEPAY', eventId: id },
      validateReceiver: async (tx) => {
        const current = await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
        if (!current.issuedAt || paidAt.getTime() + 1000 < current.issuedAt.getTime()) {
          throw new UnmatchedTransfer('BEFORE_ISSUE');
        }
        const integrity = await verifyInvoiceIntegrity(invoice.id, tx);
        const { qr } = await resolveInvoiceQr({ ...current, invoiceId: current.id, integrity }, tx);
        if (!qr || qr.accountNo !== accountNumber || qr.bankBin !== bankBin) throw new UnmatchedTransfer('RECEIVER_OR_INVOICE_MISMATCH');
      },
    });
    const matched = { invoiceId: invoice.id, status: 'APPLIED' as const, reason: 'AUTO_MATCHED', ownerId };
    await prisma.webhookEvent.upsert({
      where: { externalId },
      create: { externalId, amount: transferAmount, paidAt, paymentCode, ...matched },
      update: matched,
    });
    if (!outcome.duplicate) {
      await notify(ownerId, {
        title: 'SePay đã đối soát thanh toán', body: `Đã ghi nhận ${vnd.format(transferAmount)} cho hóa đơn ${paymentCode}.`,
        link: `/invoices/${invoice.id}`, category: 'PAYMENT_RECEIVED', metadata: { invoiceId: invoice.id },
      }).catch((error) => console.error('Lỗi gửi thông báo đối soát SePay:', error));
    }
    return ack(outcome.duplicate ? 'DUPLICATE' : 'APPLIED');
  } catch (error) {
    if (error instanceof UnmatchedTransfer) return logUnmatched(error.message);
    // Xung đột cập nhật 409 và lỗi cơ sở dữ liệu phải để SePay thử lại.
    throw error;
  }
}

class UnmatchedTransfer extends Error {}

export async function listUnmatchedTransfers(req: Request, res: Response) {
  res.set('Cache-Control', 'private, no-store').json(await prisma.webhookEvent.findMany({
    where: { ownerId: currentUser(req).id, status: 'UNMATCHED' },
    select: { id: true, externalId: true, reason: true, amount: true, paidAt: true, paymentCode: true },
    orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
  }));
}

const manualMatchSchema = z.object({
  invoiceId: databaseIdSchema,
  note: z.string().trim().max(500).optional(),
}).strict();

export async function matchUnmatchedTransfer(req: Request, res: Response) {
  const id = httpIdSchema.safeParse(req.params.id);
  const input = manualMatchSchema.safeParse(req.body);
  if (!id.success) throw validationError(id.error.issues);
  if (!input.success) throw validationError(input.error.issues);
  const ownerId = currentUser(req).id;
  const event = await prisma.webhookEvent.findFirst({ where: { id: id.data, ownerId } });
  if (!event) throw new AppError(404, 'Không tìm thấy giao dịch cần đối soát');
  if (event.status !== 'UNMATCHED') throw new AppError(409, 'Giao dịch đã được đối soát');
  const { invoiceId, note } = input.data;
  await applyPayment({
    invoiceId, note, ownerId, method: 'VIETQR', amount: event.amount, paidAt: event.paidAt, transactionRef: event.externalId,
  });
  await prisma.webhookEvent.update({ where: { id: event.id }, data: { status: 'APPLIED', invoiceId, reason: 'MANUAL_MATCHED' } });
  emitChange([ownerId], 'invoice:changed');
  res.status(204).end();
}
