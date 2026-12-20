import type { Prisma, ReminderStage } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { startOfVietnamDay } from '../../utils/invoice-overdue';
import { appendInvoiceAudit, CRON_ACTOR } from '../invoices/invoice-audit';
import { notifyBatch, type NotifyInput } from '../notifications/notifications.service';
import { emitChange } from '../../lib/realtime';
import type { JobContext } from './cron.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 500;
const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const vietnamDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
const monthLabel = (period: string) => `${period.slice(5)}/${period.slice(0, 4)}`;

/** Số ngày lịch VN từ ngày hạn tới hôm nay: -2 là còn 2 ngày, 0 là đúng hạn, 1 là quá hạn 1 ngày. */
export function daysAfterDue(dueDate: Date, now: Date) {
  return Math.round((startOfVietnamDay(now).getTime() - startOfVietnamDay(dueDate).getTime()) / DAY_MS);
}

/**
 * Mốc nhắc của một ngày: trước hạn (1-2 ngày, một lần), đúng hạn, rồi quá hạn mỗi chu kỳ 3 ngày từ ngày +1.
 * Mỗi mốc có bucket riêng nên nhắc đúng hạn không chặn nhắc quá hạn ngày hôm sau.
 */
export function reminderSlot(days: number): { stage: ReminderStage; cycleBucket: string } | null {
  if (days === -2 || days === -1) return { stage: 'UPCOMING', cycleBucket: 'UPCOMING' };
  if (days === 0) return { stage: 'DUE_TODAY', cycleBucket: 'DUE:0' };
  if (days >= 1) return { stage: 'OVERDUE', cycleBucket: `OVERDUE:${Math.floor((days - 1) / 3)}` };
  return null;
}

const candidateFields = {
  id: true, period: true, totalAmount: true, paidAmount: true, dueDate: true,
  contract: {
    select: {
      room: { select: { id: true, name: true, building: { select: { id: true, name: true, ownerId: true } } } },
      tenants: { select: { tenant: { select: { userId: true } } } },
    },
  },
} satisfies Prisma.InvoiceSelect;

type Candidate = Prisma.InvoiceGetPayload<{ select: typeof candidateFields }>;
type Digest = { ownerId: number; buildingId: number; buildingName: string; period: string; rooms: string[]; missing: number };

function tenantNotice(invoice: Candidate, stage: ReminderStage, days: number): NotifyInput {
  const { room } = invoice.contract;
  const remaining = vnd.format(invoice.totalAmount - invoice.paidAmount);
  const where = `Phòng ${room.name} · ${room.building.name} · kỳ ${monthLabel(invoice.period)}`;
  const metadata = {
    buildingId: room.building.id, buildingName: room.building.name, roomId: room.id, roomName: room.name,
    period: invoice.period, invoiceId: invoice.id, stage, overdueDays: Math.max(days, 0),
  };
  const link = `/portal/invoices/${invoice.id}`;
  if (stage === 'OVERDUE') {
    return {
      category: 'INVOICE_OVERDUE_REMINDER', link, metadata,
      title: `Hóa đơn quá hạn ${days} ngày`,
      body: `${where} còn thiếu ${remaining}. Vui lòng thanh toán sớm.`,
    };
  }
  return {
    category: 'INVOICE_DUE_REMINDER', link, metadata,
    title: stage === 'DUE_TODAY' ? 'Hôm nay là hạn đóng tiền' : `Còn ${-days} ngày đến hạn đóng tiền`,
    body: `${where} còn ${remaining}, hạn đóng ${vietnamDate.format(invoice.dueDate)}.`,
  };
}

function digestNotice(digest: Digest, runId: number): NotifyInput {
  const shown = digest.rooms.slice(0, 3).join(', ');
  const more = digest.rooms.length > 3 ? ` và ${digest.rooms.length - 3} phòng khác` : '';
  const missing = digest.missing ? `; ${digest.missing} phòng chưa có tài khoản, cần gọi điện` : '';
  return {
    category: 'INVOICE_OVERDUE_DIGEST',
    title: `${digest.rooms.length} phòng quá hạn đã được nhắc`,
    body: `${shown}${more}${missing}.`,
    link: `/invoices?buildingId=${digest.buildingId}&period=${digest.period}&status=DUE`,
    metadata: {
      buildingId: digest.buildingId, buildingName: digest.buildingName, period: digest.period,
      count: digest.rooms.length, missingAccountCount: digest.missing,
    },
    dedupeKey: `overdue-digest:${runId}:${digest.buildingId}:${digest.period}`,
  };
}

/**
 * Nhắc nợ: duyệt hóa đơn UNPAID/PARTIAL theo keyset, chèn InvoiceReminderLog trước (ON CONFLICT DO NOTHING),
 * chỉ dòng chèn được mới sinh thông báo cho khách, cùng transaction với log. Chủ nhà nhận một digest cho mỗi (tòa, kỳ).
 */
export async function sendRemindersJob({ now, ownerId, heartbeat, runId }: JobContext) {
  const horizon = new Date(startOfVietnamDay(now).getTime() + 3 * DAY_MS);
  const counts = { reminded: 0, notifications: 0, noAccount: 0, UPCOMING: 0, DUE_TODAY: 0, OVERDUE: 0 };
  const digests = new Map<string, Digest>();
  for (let cursor = 0; ;) {
    const page = await prisma.invoice.findMany({
      where: {
        id: { gt: cursor }, status: { in: ['UNPAID', 'PARTIAL'] }, dueDate: { lt: horizon },
        ...(ownerId !== null && { contract: { room: { building: { ownerId } } } }),
      },
      select: candidateFields,
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
    });
    if (!page.length) break;
    cursor = page[page.length - 1].id;

    const due = page.flatMap((invoice) => {
      const days = daysAfterDue(invoice.dueDate, now);
      const slot = reminderSlot(days);
      if (!slot) return [];
      const userIds = [...new Set(invoice.contract.tenants.flatMap(({ tenant }) => tenant.userId === null ? [] : [tenant.userId]))];
      return [{ invoice, days, ...slot, userIds }];
    });
    if (!due.length) continue;

    const sent = await prisma.$transaction(async (tx) => {
      const logs = await tx.invoiceReminderLog.createManyAndReturn({
        data: due.map(({ invoice, stage, cycleBucket, userIds }) => ({
          invoiceId: invoice.id, stage, cycleBucket, sentAt: now, recipientCount: userIds.length, skippedNoAccount: !userIds.length,
        })),
        skipDuplicates: true,
        select: { invoiceId: true },
      });
      const fresh = new Set(logs.map(({ invoiceId }) => invoiceId));
      const winners = due.filter(({ invoice }) => fresh.has(invoice.id));
      if (!winners.length) return winners;
      await tx.invoice.updateMany({ where: { id: { in: [...fresh] } }, data: { lastRemindedAt: now } });
      await appendInvoiceAudit(tx, CRON_ACTOR, winners.map(({ invoice, stage, cycleBucket, userIds }) => ({
        invoiceId: invoice.id, action: 'REMINDED', payload: { stage, cycleBucket, recipientCount: userIds.length },
      })));
      counts.notifications += await notifyBatch(winners.flatMap(({ invoice, stage, cycleBucket, days, userIds }) => userIds.map((userId) => ({
        userId, data: { ...tenantNotice(invoice, stage, days), dedupeKey: `reminder:${invoice.id}:${cycleBucket}:${userId}` },
      }))), tx);
      return winners;
    });

    emitChange(sent.flatMap(({ userIds }) => userIds), 'notifications:changed');
    for (const { invoice, stage, userIds } of sent) {
      counts.reminded++;
      counts[stage]++;
      if (!userIds.length) counts.noAccount++;
      if (stage !== 'OVERDUE') continue;
      const { room } = invoice.contract;
      const key = `${room.building.id}:${invoice.period}`;
      const digest = digests.get(key) ?? {
        ownerId: room.building.ownerId, buildingId: room.building.id, buildingName: room.building.name, period: invoice.period, rooms: [], missing: 0,
      };
      digest.rooms.push(room.name);
      if (!userIds.length) digest.missing++;
      digests.set(key, digest);
    }
    await heartbeat();
  }
  const digestCount = await notifyBatch([...digests.values()].map((digest) => ({ userId: digest.ownerId, data: digestNotice(digest, runId) })));
  return { date: startOfVietnamDay(now).toISOString(), ...counts, digests: digestCount };
}
