import assert from 'node:assert/strict';
import { PrismaClient, type InvoiceStatus, type Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { buildInvoiceItems, sumItems, type InvoiceItemInput } from '../src/modules/billing/billing';
import { invoiceDueDate, invoicePeriod, toInvoiceInput } from '../src/modules/invoices/invoices.input';
import { startOfVietnamDay } from '../src/utils/invoice-overdue';

const ownerEmail = 'billing.owner@example.test';
const portalEmails = ['billing.p101@example.test', 'billing.p102@example.test'];
const buildingName = 'Demo điện nước · 6 tầng';
const configurationBuildings = [
  { name: 'Demo · thiếu biểu giá điện', prefix: 'D' },
  { name: 'Demo · nước theo người', prefix: 'N' },
  { name: 'Demo · hạn đóng cũ không hợp lệ', prefix: 'H' },
];
const password = 'BillingDemo2026!';
const statuses: InvoiceStatus[] = ['UNPAID', 'PARTIAL', 'PAID', 'DRAFT', 'CANCELLED'];
const electricityUsage = [0, 49, 50, 51, 99, 100, 101, 175];
const monthInVietnam = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit' });

function demoPeriods(date: Date) {
  const [year, month] = monthInVietnam.format(date).split('-').map(Number);
  const period = (offset: number) => new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
  return { overdue: period(-2), previous: period(-1), current: period(0), next: period(1) };
}

type InvoiceData = Omit<Prisma.InvoiceUncheckedCreateInput, 'payments' | 'items' | 'totalAmount' | 'paidAmount' | 'paymentCode'>;

function invoice(data: InvoiceData, items: ReturnType<typeof buildInvoiceItems>): Prisma.InvoiceUncheckedCreateInput {
  const totalAmount = sumItems(items);
  const paidAmount = data.status === 'PAID' ? totalAmount : data.status === 'PARTIAL' ? Math.floor(totalAmount / 3) : 0;
  const firstPayment = Math.floor(paidAmount / 2);
  return {
    ...data, totalAmount, paidAmount,
    paymentCode: `HD${data.contractId}-${data.period.replace('-', '')}-${data.revision ?? 1}`,
    items: { create: items },
    ...(paidAmount > 0 && { payments: { create: [
      { amount: firstPayment, method: 'CASH', paidAt: data.issuedAt! },
      { amount: paidAmount - firstPayment, method: data.status === 'PAID' ? 'VIETQR' : 'BANK_TRANSFER', paidAt: data.issuedAt! },
    ] } }),
  };
}

async function createDemo(tx: Prisma.TransactionClient) {
  const existing = await tx.user.findUnique({ where: { email: ownerEmail } });
  if (existing) return { owner: existing, created: false };

  const passwordHash = await bcrypt.hash(password, 10);
  const owner = await tx.user.create({ data: { email: ownerEmail, fullName: 'Chủ nhà kiểm thử hóa đơn', passwordHash, role: 'LANDLORD' } });
  const periods = demoPeriods(owner.createdAt);
  const buildingData = { ownerId: owner.id, address: 'Địa chỉ giả lập', electricityPrice: 3_500, waterPrice: 25_000, invoiceDueDay: 5 };
  const electricityTiers = [{ upTo: 50, price: 2_000 }, { upTo: 100, price: 2_500 }, { upTo: null, price: 3_000 }];
  const building = await tx.building.create({ data: { ...buildingData, name: buildingName, electricityTiers: { create: electricityTiers } } });
  const flatRate = { create: { upTo: null, price: 3_500 } };
  const [emptyBuilding] = await Promise.all([
    tx.building.create({ data: { ...buildingData, name: 'Demo · tòa nhà trống', electricityTiers: flatRate } }),
    tx.building.create({ data: { ...buildingData, name: 'Demo · thiếu biểu giá điện' } }),
    tx.building.create({ data: { ...buildingData, name: 'Demo · nước theo người', waterBillingType: 'PER_PERSON', electricityTiers: flatRate } }),
    tx.building.create({ data: { ...buildingData, name: 'Demo · hạn đóng cũ không hợp lệ', invoiceDueDay: 31, electricityTiers: flatRate } }),
  ]);
  const services = await Promise.all(['Internet', 'Vệ sinh khu vực dùng chung'].map((name) => tx.service.create({
    data: { buildingId: building.id, name, price: 120_000 },
  })));
  const foreignService = await tx.service.create({
    data: { buildingId: emptyBuilding.id, name: 'Internet tòa khác', price: 120_000 },
  });
  const baseRent = 3_300_000;

  for (let index = 0; index < 120; index++) {
    const floor = Math.floor(index / 20) + 1;
    const name = `P${floor}${String(index % 20 + 1).padStart(2, '0')}`;
    const room = await tx.room.create({ data: {
      buildingId: building.id, name, floor: index === 7 ? null : floor, area: 18 + index % 14,
      baseRent: baseRent + index * 15_000, maxOccupants: 3, status: 'OCCUPIED',
    } });
    const fullName = `${['Nguyễn Ánh', 'Đỗ Minh', 'Trần Bảo', 'Vũ Thu'][index % 4]} ${String(index + 1).padStart(3, '0')}`;
    const email = portalEmails[index];
    const user = email ? await tx.user.create({ data: { email, fullName, role: 'TENANT', passwordHash } }) : null;
    const contract = await tx.contract.create({ data: {
      roomId: room.id, startDate: invoicePeriod(periods.overdue).start, rentPrice: room.baseRent, deposit: room.baseRent,
      tenants: { create: [
        { isPrimary: true, tenant: { create: { ownerId: owner.id, fullName, phone: `090000${String(index + 1).padStart(4, '0')}`, email, userId: user?.id } } },
        ...(index % 4 === 0 ? [{ isPrimary: false, tenant: { create: { ownerId: owner.id, fullName: `Lê Khánh ${name}`, phone: `091000${String(index + 1).padStart(4, '0')}` } } }] : []),
      ] },
      services: { create: (index % 3 === 0 ? services : services.slice(0, 1)).map(({ id }) => ({ serviceId: id })) },
    }, include: { services: { include: { service: true }, orderBy: { serviceId: 'asc' } } } });
    const kwh = electricityUsage[index % electricityUsage.length];
    const m3 = index % 11;
    const readings = Object.values(periods).map((period, offset) => {
      const electricStart = 1_000 + index * 7 + offset * kwh;
      const waterStart = 300 + index * 2 + offset * m3;
      return { roomId: room.id, period, recordedById: owner.id, electricStart, electricEnd: electricStart + kwh, waterStart, waterEnd: waterStart + m3 };
    });
    await tx.meterReading.createMany({ data: readings });
    for (const reading of [readings[0], readings[2]]) {
      const { period } = reading;
      const current = period === periods.current;
      const free = current && index === 5;
      const status = free ? 'PAID' : statuses[(index + (current ? 0 : 2)) % statuses.length];
      const input = toInvoiceInput(contract, reading, { ...building, electricityTiers }, period);
      const items = buildInvoiceItems({ ...input,
        repairs: index === 2 ? [{ description: 'Thay van nước phòng tắm', amount: 85_000 }] : undefined,
        discount: free ? sumItems(buildInvoiceItems(input)) : index === 2 ? 50_000 : undefined,
      });
      const dueDate = current && index === 0 ? startOfVietnamDay(owner.createdAt) : invoiceDueDate(period, building.invoiceDueDay);
      const createdAt = invoicePeriod(period).start;
      // P107 có bản đã phát hành rồi hủy và bản thay thế còn hiệu lực.
      const revised = current && index === 6;
      if (revised) await tx.invoice.create({ data: invoice({ contractId: contract.id, period, createdAt, dueDate,
        status: 'CANCELLED', issuedAt: createdAt, note: 'Hủy bản 1 để lập lại hóa đơn.' }, items) });
      await tx.invoice.create({ data: invoice({ contractId: contract.id, period, createdAt, dueDate, status,
        revision: revised ? 2 : 1, issuedAt: status === 'DRAFT' || (status === 'CANCELLED' && current) ? null : createdAt,
        note: status === 'CANCELLED' ? 'Dữ liệu demo: hủy do nhập nhầm.' : undefined,
      }, items) });
    }
  }

  const start = invoicePeriod(periods.current).start;
  const midMonth = new Date(`${periods.current}-15T00:00:00+07:00`);
  const cases = [
    { name: 'P901', label: 'Chỉ số lần đầu', reading: false },
    { name: 'P902', label: 'Thiếu chỉ số kỳ này, có kỳ trước', reading: false, baseline: periods.previous },
    { name: 'P903', label: 'Gợi ý qua kỳ bị bỏ trống', reading: false, baseline: periods.overdue },
    { name: 'P904', label: 'Nhận phòng giữa kỳ', startDate: midMonth },
    { name: 'P905', label: 'Trả phòng giữa kỳ', endDate: midMonth },
    { name: 'P906', label: 'Hai hợp đồng nối tiếp trong kỳ', endDate: midMonth },
    { name: 'P907', label: 'Phòng trống', noContract: true },
    { name: 'P908', label: 'Phòng bảo trì', noContract: true },
    { name: 'P909', label: 'Dịch vụ gắn nhầm tòa nhà' },
    { name: 'P910', label: 'Chỉ số cuối nhỏ hơn đầu trong dữ liệu cũ' },
    { name: 'P911', label: 'Chỉ số công tơ đạt giới hạn 2.147.483.647' },
    { name: 'P912', label: 'Phòng trống có hợp đồng đã hủy', cancelled: true },
  ];
  for (const scenario of cases) {
    const { name, label, endDate } = scenario;
    const status = scenario.noContract || scenario.cancelled || name === 'P905' ? 'VACANT' : 'OCCUPIED';
    const room = await tx.room.create({ data: { buildingId: building.id, name, floor: 9, baseRent, status: name === 'P908' ? 'MAINTENANCE' : status } });
    if (scenario.noContract) continue;
    const tenant = { ownerId: owner.id, fullName: `Khách demo ${name}`, phone: `090000${name.slice(1).padStart(4, '0')}`, note: label };
    await tx.contract.create({ data: {
      roomId: room.id, rentPrice: baseRent, startDate: scenario.startDate ?? invoicePeriod(periods.overdue).start,
      endDate, status: scenario.cancelled ? 'CANCELLED' : endDate ? 'ENDED' : 'ACTIVE', note: label,
      tenants: { create: { isPrimary: true, tenant: { create: tenant } } },
      ...(name === 'P909' && { services: { create: { serviceId: foreignService.id } } }),
    } });
    if (scenario.cancelled) continue;
    if (name === 'P906') await tx.contract.create({ data: {
      roomId: room.id, rentPrice: baseRent, startDate: new Date(start.getTime() + 15 * 86_400_000),
      tenants: { create: { isPrimary: true, tenant: { create: { ...tenant, fullName: 'Khách đến sau P906', phone: '0900000913' } } } },
    } });
    if (scenario.reading !== false || scenario.baseline) {
      await tx.meterReading.create({ data: {
        roomId: room.id, period: scenario.baseline ?? periods.current, recordedById: owner.id, note: label,
        electricStart: name === 'P911' ? 2_147_483_646 : 100,
        electricEnd: name === 'P911' ? 2_147_483_647 : name === 'P910' ? 99 : 150,
        waterStart: 20, waterEnd: 23,
      } });
    }
    if (name === 'P911') await tx.meterReading.create({ data: {
      roomId: room.id, period: periods.previous, recordedById: owner.id,
      electricStart: 2_147_483_645, electricEnd: 2_147_483_646, waterStart: 19, waterEnd: 20,
    } });
  }
  await tx.tenant.createMany({ data: [1, 2, 3, 4, 5].map((number) => ({
    ownerId: owner.id, fullName: `Khách chưa thuê ${number}`, phone: `090000099${number}`,
  })) });
  return { owner, created: true };
}

async function seedConfigurationBuildings(tx: Prisma.TransactionClient, ownerId: number, referenceDate: Date) {
  const periods = demoPeriods(referenceDate);
  const buildings = [];
  for (const { name, prefix } of configurationBuildings) {
    const building = await tx.building.findFirstOrThrow({ where: { ownerId, name } });
    buildings.push({ id: building.id, name });
    for (let index = 0; index < 8; index++) {
      const floor = Math.floor(index / 4) + 1;
      const roomName = `${prefix}${floor}0${index % 4 + 1}`;
      const key = { buildingId: building.id, name: roomName };
      if (await tx.room.findUnique({ where: { buildingId_name: key } })) continue;
      const rentPrice = 2_800_000 + index * 100_000;
      const room = await tx.room.create({ data: {
        ...key, floor, area: 19 + index, baseRent: rentPrice,
        status: index < 6 ? 'OCCUPIED' : index === 6 ? 'VACANT' : 'MAINTENANCE',
      } });
      if (index >= 6) continue;
      const contract = await tx.contract.create({ data: {
        roomId: room.id, rentPrice, deposit: rentPrice, startDate: invoicePeriod(periods.previous).start,
        endDate: index === 5 ? new Date(startOfVietnamDay(referenceDate).getTime() + 18 * 86_400_000) : undefined,
        tenants: { create: { isPrimary: true, tenant: { create: {
          ownerId, fullName: `Khách demo ${roomName}`, phone: `09000${prefix.charCodeAt(0)}00${index + 1}`,
        } } } },
      } });
      for (const [offset, period] of [periods.previous, periods.current].entries()) {
        if (index === 5 && offset === 1) continue;
        const electricUsage = 30 + 10 * index;
        const waterUsage = index + 2;
        const electricStart = 100 + offset * electricUsage;
        const waterStart = 20 + offset * waterUsage;
        await tx.meterReading.create({ data: {
          roomId: room.id, recordedById: ownerId, period, electricStart, electricEnd: electricStart + electricUsage,
          waterStart, waterEnd: waterStart + waterUsage,
        } });
        // Hóa đơn lưu sẵn theo cấu hình cũ để vẫn thử được cảnh báo khi tạo hóa đơn mới.
        const perPerson = building.waterBillingType === 'PER_PERSON';
        const items: InvoiceItemInput[] = [
          { type: 'RENT', description: 'Tiền thuê phòng', quantity: 1, unitPrice: rentPrice, amount: rentPrice },
          { type: 'ELECTRICITY', description: 'Tiền điện theo giá cố định cũ', quantity: electricUsage,
            unitPrice: building.electricityPrice, amount: electricUsage * building.electricityPrice },
          { type: 'WATER', description: perPerson ? 'Tiền nước theo đầu người' : 'Tiền nước theo m³', quantity: perPerson ? 1 : waterUsage,
            unitPrice: building.waterPrice, amount: (perPerson ? 1 : waterUsage) * building.waterPrice },
        ];
        const status = offset === 0 ? 'PAID' : statuses[index];
        const createdAt = invoicePeriod(period).start;
        await tx.invoice.create({ data: invoice({
          contractId: contract.id, status, period, createdAt, dueDate: invoiceDueDate(period, 5),
          issuedAt: status === 'DRAFT' || status === 'CANCELLED' ? null : createdAt,
          note: 'Hóa đơn mẫu theo cấu hình cũ.',
        }, items) });
      }
    }
  }
  return buildings;
}

async function main() {
  const url = new URL(process.env.INVOICE_TEST_DATABASE_URL ?? 'postgresql://localhost/');
  const hostOverride = url.searchParams.get('host');
  if (url.protocol !== 'postgresql:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.pathname !== '/hrms_sample' || (hostOverride !== null && !hostOverride.startsWith('/'))) {
    throw new Error('INVOICE_TEST_DATABASE_URL phải trỏ tới PostgreSQL cục bộ và database riêng hrms_sample.');
  }
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    const summary = await db.$transaction(async (tx) => {
      const { owner, created } = await createDemo(tx);
      const extraBuildings = await seedConfigurationBuildings(tx, owner.id, owner.createdAt);
      const buildings = { ownerId: owner.id };
      const rooms = { building: buildings };
      const [building, roomCount, tenantCount, invoiceCount, readingCount] = await Promise.all([
        tx.building.findFirstOrThrow({ where: { ...buildings, name: buildingName } }), tx.room.count({ where: rooms }),
        tx.tenant.count({ where: { ownerId: owner.id } }), tx.invoice.count({ where: { contract: { room: rooms } } }),
        tx.meterReading.count({ where: { room: rooms } }),
      ]);
      if (created) assert.deepEqual([roomCount, tenantCount, invoiceCount, readingCount], [156, 184, 274, 522]);
      return { created, owner: ownerEmail, tenants: portalEmails, buildingId: building.id, extraBuildings, periods: demoPeriods(owner.createdAt),
        rooms: roomCount, tenantRecords: tenantCount, invoices: invoiceCount, readings: readingCount };
    }, { timeout: 60_000 });
    console.log(summary);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
