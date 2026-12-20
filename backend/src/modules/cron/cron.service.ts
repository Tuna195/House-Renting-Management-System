import type { CronTrigger, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/app-error';
import { CRON_ACTOR } from '../invoices/invoice-audit';
import { generateInvoices, type PreflightCode } from '../invoices/invoices.service';
import { notify } from '../notifications/notifications.service';
import { retentionJob } from './retention.job';
import { sendRemindersJob } from './reminders.job';

// Lease ngắn, gia hạn sau mỗi tòa nhà: worker chết thì lượt sau chỉ phải chờ tối đa 3 phút.
export const LEASE_MS = 3 * 60_000;
export const MANUAL_COOLDOWN_MS = 60_000;
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

export const CRON_JOBS = ['generate-drafts', 'send-reminders', 'retention'] as const;
/** Tác vụ chủ nhà được bấm "Chạy ngay"; retention chỉ chạy toàn hệ thống. */
export const OWNER_JOBS = ['generate-drafts', 'send-reminders'] as const;
export type CronJobName = (typeof CRON_JOBS)[number];

export class LeaseLostError extends Error {
  constructor() {
    super('Lượt chạy đã mất quyền giữ khóa (lease hết hạn và bị tiến trình khác giành)');
  }
}

class DraftRunIncompleteError extends Error {
  constructor(readonly summary: Prisma.InputJsonObject, failedBuildings: number) {
    super(`Không tạo xong hóa đơn nháp cho ${failedBuildings} tòa nhà`);
  }
}

/** Ngày lịch Việt Nam "YYYY-MM-DD" của một thời điểm. */
export function vietnamDate(now: Date) {
  return new Date(now.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
}

/** Kỳ tháng vừa kết thúc theo lịch Việt Nam: ngày 2/12 → "2026-11". */
export function previousPeriod(now: Date) {
  const vn = new Date(now.getTime() + VIETNAM_OFFSET_MS);
  const month = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth() - 1, 1));
  return month.toISOString().slice(0, 7);
}

type Lease = { id: number; token: string };

/**
 * Giành lease nguyên tử bằng INSERT ... ON CONFLICT: chỉ thắng khi chưa có lượt nào cùng khóa,
 * hoặc lượt cũ đã FAILED, hoặc lượt cũ RUNNING nhưng quá hạn lease (worker chết ngang).
 * Không phụ thuộc trạng thái phiên kết nối nên chạy đúng qua PgBouncer transaction pooling.
 */
export async function acquireLease(jobName: string, runKey: string, trigger: CronTrigger, ownerId: number | null): Promise<Lease | null> {
  const token = randomUUID();
  const rows = await prisma.$queryRaw<{ id: number }[]>`
    INSERT INTO "CronJobRun" ("jobName", "runKey", trigger, "ownerId", "leaseToken", "leaseExpiresAt", "startedAt")
    VALUES (${jobName}, ${runKey}, ${trigger}::"CronTrigger", ${ownerId}, ${token}::uuid,
      (now() AT TIME ZONE 'UTC') + ${LEASE_MS} * interval '1 millisecond', now() AT TIME ZONE 'UTC')
    ON CONFLICT ("jobName", "runKey") DO UPDATE SET
      status = 'RUNNING', trigger = EXCLUDED.trigger, "leaseToken" = EXCLUDED."leaseToken",
      "leaseExpiresAt" = EXCLUDED."leaseExpiresAt", "startedAt" = EXCLUDED."startedAt",
      "finishedAt" = NULL, "errorMessage" = NULL, summary = NULL, attempts = "CronJobRun".attempts + 1
    WHERE "CronJobRun".status = 'FAILED'
      OR ("CronJobRun".status = 'RUNNING' AND "CronJobRun"."leaseExpiresAt" < now() AT TIME ZONE 'UTC')
    RETURNING id`;
  return rows[0] ? { id: rows[0].id, token } : null;
}

/** Gia hạn lease; mất lease thì dừng ngay để không chạy song song với tiến trình đã giành lại. */
export async function renewLease({ id, token }: Lease) {
  const renewed = await prisma.$executeRaw`
    UPDATE "CronJobRun" SET "leaseExpiresAt" = (now() AT TIME ZONE 'UTC') + ${LEASE_MS} * interval '1 millisecond'
    WHERE id = ${id} AND "leaseToken" = ${token}::uuid AND status = 'RUNNING'`;
  if (!renewed) throw new LeaseLostError();
}

async function finishLease({ id, token }: Lease, data: Prisma.CronJobRunUpdateManyMutationInput) {
  await prisma.cronJobRun.updateMany({ where: { id, leaseToken: token, status: 'RUNNING' }, data: { ...data, finishedAt: new Date() } });
}

export type JobContext = { now: Date; ownerId: number | null; runId: number; heartbeat: () => Promise<void> };
export type RunOutcome =
  | { status: 'SKIPPED'; reason: string }
  | { status: 'COMPLETED'; runId: number; summary: Prisma.InputJsonObject }
  | { status: 'FAILED'; runId: number; error: string };

/** Khung chung cho mọi job: giành lease, chạy, ghi lịch sử. Mọi đầu kích hoạt (lịch, HTTP, nút) đều đi qua đây. */
export async function runWithLease(
  jobName: string, runKey: string, trigger: CronTrigger, ctx: { now: Date; ownerId: number | null },
  job: (ctx: JobContext) => Promise<Prisma.InputJsonObject>,
): Promise<RunOutcome> {
  const lease = await acquireLease(jobName, runKey, trigger, ctx.ownerId);
  if (!lease) return { status: 'SKIPPED', reason: 'Đang có lượt chạy khác hoặc lượt này đã hoàn tất' };
  try {
    const summary = await job({ ...ctx, runId: lease.id, heartbeat: () => renewLease(lease) });
    await finishLease(lease, { status: 'COMPLETED', summary });
    return { status: 'COMPLETED', runId: lease.id, summary };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishLease(lease, {
      status: 'FAILED',
      errorMessage: message.slice(0, 1000),
      ...(error instanceof DraftRunIncompleteError && { summary: error.summary }),
    });
    return { status: 'FAILED', runId: lease.id, error: message };
  }
}

/**
 * Tạo hóa đơn nháp cho kỳ tháng trước. Duyệt tòa nhà theo keyset (id tăng dần, 100 tòa/lượt đọc)
 * nên bộ nhớ chỉ phụ thuộc kích thước một tòa; lỗi ở một tòa được ghi lại và không dừng các tòa khác.
 */
export async function generateDraftsJob({ now, ownerId, heartbeat, runId }: JobContext) {
  const period = previousPeriod(now);
  const issueCounts: Partial<Record<PreflightCode, number>> = {};
  const failedBuildings: { buildingId: number; message: string }[] = [];
  let created = 0;
  let buildings = 0;
  for (let cursor = 0; ;) {
    const page = await prisma.building.findMany({
      where: { id: { gt: cursor }, ...(ownerId !== null && { ownerId }) },
      select: { id: true, ownerId: true, name: true },
      orderBy: { id: 'asc' },
      take: 100,
    });
    if (!page.length) break;
    for (const building of page) {
      try {
        const result = await generateInvoices(building.ownerId, { scope: 'BUILDING', buildingId: building.id, period }, CRON_ACTOR);
        created += result.created;
        for (const { code } of result.skipped) issueCounts[code] = (issueCounts[code] ?? 0) + 1;
        if (result.created) await notifyDraftDigest(building, period, result, runId);
      } catch (error) {
        failedBuildings.push({ buildingId: building.id, message: error instanceof Error ? error.message : String(error) });
      }
      buildings++;
      await heartbeat();
    }
    cursor = page[page.length - 1].id;
  }
  const summary = { period, buildings, created, issueCounts, failedBuildings };
  if (failedBuildings.length > 0) throw new DraftRunIncompleteError(summary, failedBuildings.length);
  return summary;
}

/** Một thông báo gom cho mỗi (tòa, kỳ, lượt chạy) thay vì một tin mỗi phòng. Lỗi thông báo không làm hỏng lượt tạo nháp. */
async function notifyDraftDigest(
  building: { id: number; ownerId: number; name: string }, period: string,
  { created, skipped }: Awaited<ReturnType<typeof generateInvoices>>, runId: number,
) {
  const missing = skipped.filter(({ code }) => code === 'MISSING_READING').length;
  await notify(building.ownerId, {
    category: 'INVOICE_DRAFT_DIGEST',
    title: `Đã tạo ${created} hóa đơn nháp`,
    body: `Kiểm tra rồi phát hành cho khách${missing ? `. ${missing} phòng còn thiếu chỉ số điện nước` : ''}.`,
    link: `/invoices?buildingId=${building.id}&period=${period}&status=DRAFT`,
    metadata: { buildingId: building.id, buildingName: building.name, period, count: created, missingReadingCount: missing },
    dedupeKey: `draft-digest:${runId}:${building.id}`,
  }).catch((error: unknown) => {
    if ((error as { code?: string }).code !== 'P2002') console.error('[cron] Không gửi được thông báo nháp:', error);
  });
}

const JOBS: Record<CronJobName, (ctx: JobContext) => Promise<Prisma.InputJsonObject>> = {
  'generate-drafts': generateDraftsJob,
  'send-reminders': sendRemindersJob,
  retention: retentionJob,
};

/** Chạy theo lịch hoặc từ endpoint nội bộ: toàn hệ thống, mỗi ngày lịch VN tối đa một lượt hoàn tất. */
export function runSystemJob(jobName: CronJobName, trigger: CronTrigger, now = new Date()) {
  const runKey = jobName === 'generate-drafts' ? `${previousPeriod(now)}:${vietnamDate(now)}` : vietnamDate(now);
  return runWithLease(jobName, runKey, trigger, { now, ownerId: null }, JOBS[jobName]);
}

/** "Chạy ngay" của chủ nhà: cùng lõi nghiệp vụ, phạm vi ép theo ownerId, tối đa 1 lần mỗi 60 giây. */
export async function runOwnerJob(ownerId: number, jobName: CronJobName, now = new Date()) {
  const since = new Date(Date.now() - MANUAL_COOLDOWN_MS);
  if (await prisma.cronJobRun.findFirst({ where: { jobName, ownerId, trigger: 'MANUAL', startedAt: { gt: since } }, select: { id: true } })) {
    throw new AppError(429, 'Bạn vừa chạy tác vụ này, vui lòng đợi 1 phút rồi thử lại', undefined, 'RATE_LIMITED');
  }
  // Khóa theo phút chặn hai lần bấm đồng thời lọt qua bước kiểm tra trên.
  const runKey = `manual:${ownerId}:${Math.floor(Date.now() / MANUAL_COOLDOWN_MS)}`;
  const outcome = await runWithLease(jobName, runKey, 'MANUAL', { now, ownerId }, JOBS[jobName]);
  if (outcome.status === 'SKIPPED') throw new AppError(429, 'Bạn vừa chạy tác vụ này, vui lòng đợi 1 phút rồi thử lại', undefined, 'RATE_LIMITED');
  return outcome;
}

/** Lịch sử chạy tay của chính chủ nhà; lượt chạy toàn hệ thống chỉ hiện trạng thái, không lộ số liệu chủ nhà khác. */
export async function listOwnerRuns(ownerId: number) {
  const [manual, system] = await Promise.all([
    prisma.cronJobRun.findMany({
      where: { ownerId },
      select: { id: true, jobName: true, trigger: true, status: true, startedAt: true, finishedAt: true, summary: true, errorMessage: true },
      orderBy: { startedAt: 'desc' },
      take: 20,
    }),
    prisma.cronJobRun.findMany({
      // Lượt dọn dữ liệu là việc nội bộ hệ thống, không hiện cho chủ nhà.
      where: { ownerId: null, jobName: { in: [...OWNER_JOBS] } },
      select: { id: true, jobName: true, trigger: true, status: true, startedAt: true, finishedAt: true },
      orderBy: { startedAt: 'desc' },
      take: 20,
    }),
  ]);
  return [...manual, ...system.map((run) => ({ ...run, summary: null, errorMessage: null }))]
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .slice(0, 20);
}
