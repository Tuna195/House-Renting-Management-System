/**
 * Đo tải Cron (Đặc tả 04, mục 7) trên một DATABASE RIÊNG, không chạy trên DB thật vì script xóa và sinh dữ liệu:
 *   DATABASE_URL=postgresql://.../hrms_bench npx tsx prisma/bench-cron-scale.ts [số tòa=200] [phòng mỗi tòa=50]
 * P2: tạo nháp cho toàn bộ phòng qua generateDraftsJob, ghi đỉnh heap và tổng thời gian.
 * P3: ghi 30.000 thông báo nhắc nợ bằng notifyBatch.
 * P1 (EXPLAIN chuông thông báo trên 1 triệu dòng) chạy bằng SQL, xem README mục Cron Job.
 */
import { prisma } from '../src/lib/prisma';
import { runWithLease, generateDraftsJob } from '../src/modules/cron/cron.service';
import { notifyBatch } from '../src/modules/notifications/notifications.service';

const BUILDINGS = Number(process.argv[2] ?? 200);
const ROOMS_PER_BUILDING = Number(process.argv[3] ?? 50);
const PERIOD = '2026-11';

async function seed() {
  if (!/bench/.test(process.env.DATABASE_URL ?? '')) throw new Error('Chỉ chạy trên database có tên chứa "bench"');
  await prisma.$executeRawUnsafe('TRUNCATE "User", "Building", "Notification", "CronJobRun" RESTART IDENTITY CASCADE');
  const owner = await prisma.user.create({ data: { email: 'bench-owner@example.test', fullName: 'Chủ nhà đo tải', role: 'LANDLORD', passwordHash: 'x' } });
  for (let b = 0; b < BUILDINGS; b++) {
    const building = await prisma.building.create({ data: {
      ownerId: owner.id, name: `Tòa ${b + 1}`, address: `Số ${b + 1}`, electricityPrice: 3500, waterPrice: 20000,
      electricityTiers: { create: [{ upTo: 50, price: 2000 }, { upTo: null, price: 3000 }] },
    } });
    const rooms = await prisma.room.createManyAndReturn({
      data: Array.from({ length: ROOMS_PER_BUILDING }, (_, r) => ({ buildingId: building.id, name: `P${r + 101}`, baseRent: 3_000_000 })),
      select: { id: true },
    });
    await prisma.contract.createMany({ data: rooms.map(({ id }) => ({ roomId: id, rentPrice: 3_000_000, startDate: new Date('2026-01-01T00:00:00+07:00') })) });
    await prisma.meterReading.createMany({ data: rooms.map(({ id }) => ({
      roomId: id, period: PERIOD, recordedById: owner.id, electricStart: 100, electricEnd: 230, waterStart: 10, waterEnd: 15,
    })) });
  }
  return owner;
}

async function main() {
  const owner = await seed();
  console.log(`Đã sinh ${BUILDINGS} tòa × ${ROOMS_PER_BUILDING} phòng`);

  let peak = process.memoryUsage().heapUsed;
  const sampler = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 100);
  const started = performance.now();
  const outcome = await runWithLease('generate-drafts', `bench-${Date.now()}`, 'MANUAL',
    { now: new Date('2026-12-01T01:00:00+07:00'), ownerId: owner.id }, generateDraftsJob);
  const seconds = (performance.now() - started) / 1000;
  clearInterval(sampler);
  console.log('P2 tạo nháp:', JSON.stringify({ status: outcome.status, summary: 'summary' in outcome ? outcome.summary : null }));
  console.log(`P2 thời gian ${seconds.toFixed(1)} s, đỉnh heap ${(peak / 1024 / 1024).toFixed(0)} MB`);

  const tenants = await prisma.user.createManyAndReturn({
    data: Array.from({ length: 1000 }, (_, i) => ({ email: `bench-tenant-${i}@example.test`, fullName: `Khách ${i}`, role: 'TENANT' as const, passwordHash: 'x' })),
    select: { id: true },
  });
  const rows = Array.from({ length: 30_000 }, (_, i) => ({
    userId: tenants[i % tenants.length].id,
    data: { title: 'Hóa đơn quá hạn 1 ngày', body: 'Phòng P101 còn thiếu 1.500.000 đ', category: 'INVOICE_OVERDUE_REMINDER' as const, dedupeKey: `bench:${i}` },
  }));
  const notifyStarted = performance.now();
  const written = await notifyBatch(rows);
  console.log(`P3 ghi ${written} thông báo trong ${((performance.now() - notifyStarted) / 1000).toFixed(1)} s`);
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
