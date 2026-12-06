import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '../notifications/notifications.service';
import {
  applyPayment, cancelInvoice, generateInvoices, issueBulkInvoices, issueInvoice, updateDraftInvoice,
} from './invoices.service';

const db = vi.hoisted(() => ({
  building: { findFirst: vi.fn() },
  contract: { findMany: vi.fn() },
  meterReading: { findMany: vi.fn() },
  invoice: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), aggregate: vi.fn() },
  invoiceItem: { deleteMany: vi.fn(), createMany: vi.fn() },
  payment: { findUnique: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));
vi.mock('../notifications/notifications.service', () => ({ notify: vi.fn() }));

const building = {
  name: 'Nhà A', invoiceDueDay: 5, waterPrice: 25000, waterBillingType: 'PER_M3',
  electricityTiers: [{ upTo: 50, price: 2000 }, { upTo: 100, price: 2500 }, { upTo: null, price: 3000 }],
};
const contract = {
  id: 1, roomId: 101, room: { name: 'P101' }, rentPrice: 3350000,
  startDate: new Date('2026-10-01T00:00:00+07:00'), endDate: new Date('2026-10-31T00:00:00+07:00'),
  services: [{ service: { name: 'Internet', price: 150000, buildingId: 10 } }], invoices: [],
};
const reading = { roomId: 101, period: '2026-10', electricStart: 100, electricEnd: 230, waterStart: 1, waterEnd: 6 };
const request = { buildingId: 10, period: '2026-10' };

beforeEach(() => {
  vi.resetAllMocks();
  db.building.findFirst.mockResolvedValue(building);
  db.contract.findMany.mockResolvedValue([contract]);
  db.meterReading.findMany.mockResolvedValue([reading]);
  db.$transaction.mockImplementation((execute) => execute(db));
  db.invoice.aggregate.mockResolvedValue({ _max: { revision: null } });
});

it('lưu hóa đơn và bốn khoản, giữ nguyên phòng có hóa đơn và báo phòng thiếu chỉ số', async () => {
  db.contract.findMany.mockResolvedValue([
    contract,
    { ...contract, id: 2, roomId: 102, room: { name: 'P102' }, invoices: [{ id: 20 }] },
    { ...contract, id: 3, roomId: 103, room: { name: 'P103' } },
  ]);
  expect(await generateInvoices(1, request)).toEqual({
    created: 1,
    skipped: [{ roomId: 102, roomName: 'P102', contractId: 2, reason: 'ALREADY_EXISTS' }],
    missingReadings: [{ roomId: 103, roomName: 'P103', contractId: 3 }],
  });
  expect(db.$transaction).toHaveBeenCalledTimes(1);
  expect(db.$executeRaw).toHaveBeenCalledTimes(1);
  expect(db.invoice.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
    totalAmount: 3940000, status: 'DRAFT', revision: 1, paymentCode: 'HD1-202610-1',
    contract: { connect: { id: 1, room: { buildingId: 10, building: { ownerId: 1 } } } },
    items: { create: [3350000, 315000, 125000, 150000].map((amount) => expect.objectContaining({ amount })) },
  }) }));
  expect(db.contract.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {
    room: { buildingId: 10, building: { ownerId: 1 } },
    status: { in: ['ACTIVE', 'ENDED'] },
    startDate: { lt: new Date('2026-11-01T00:00:00+07:00') },
    OR: [{ endDate: null }, { endDate: { gte: new Date('2026-10-01T00:00:00+07:00') } }],
  } }));
  expect(db.contract.findMany.mock.calls[0][0].select.invoices).toEqual({
    where: { period: '2026-10', status: { not: 'CANCELLED' } }, select: { id: true },
  });
});

const activeInvoice = {
  where: {
    contractId: 1, period: '2026-10', status: { not: 'CANCELLED' },
    contract: { room: { buildingId: 10, building: { ownerId: 1 } } },
  },
  select: { id: true },
};

it('tạo phiên bản kế tiếp khi các bản trước của kỳ đã hủy', async () => {
  db.invoice.findFirst.mockResolvedValueOnce(null);
  db.invoice.aggregate.mockResolvedValueOnce({ _max: { revision: 2 } });
  expect(await generateInvoices(1, request)).toMatchObject({ created: 1, skipped: [] });
  expect(db.invoice.findFirst).toHaveBeenCalledWith(activeInvoice);
  expect(db.invoice.aggregate).toHaveBeenCalledWith({ where: { contractId: 1, period: '2026-10' }, _max: { revision: true } });
  expect(db.invoice.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ revision: 3, paymentCode: 'HD1-202610-3' }),
  }));
});

it('bỏ qua ALREADY_EXISTS nếu trong transaction thấy đã có hóa đơn chưa hủy', async () => {
  db.invoice.findFirst.mockResolvedValueOnce({ id: 11 });
  expect(await generateInvoices(1, request)).toMatchObject({
    created: 0, skipped: [{ contractId: 1, reason: 'ALREADY_EXISTS' }],
  });
  expect(db.invoice.create).not.toHaveBeenCalled();
});

it('xử lý P2002 nếu xác nhận có hóa đơn chưa hủy trong đúng phạm vi, ngược lại ném lại lỗi', async () => {
  const conflict = new Prisma.PrismaClientKnownRequestError('Trùng', { code: 'P2002', clientVersion: '6' });
  db.invoice.create.mockRejectedValueOnce(conflict);
  db.invoice.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 11 });
  expect(await generateInvoices(1, request)).toMatchObject({
    created: 0, skipped: [{ roomId: 101, roomName: 'P101', contractId: 1, reason: 'ALREADY_EXISTS' }],
  });
  expect(db.invoice.findFirst).toHaveBeenLastCalledWith(activeInvoice);
  db.invoice.create.mockRejectedValueOnce(conflict);
  db.invoice.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  await expect(generateInvoices(1, request)).rejects.toBe(conflict);
});

it('bỏ qua chỉ số chung cho hai hợp đồng và ca tháng lẻ', async () => {
  db.contract.findMany.mockResolvedValue([
    contract, { ...contract, id: 2 },
    { ...contract, id: 3, roomId: 103, startDate: new Date('2026-10-02T00:00:00+07:00') },
  ]);
  db.meterReading.findMany.mockResolvedValue([reading, { ...reading, roomId: 103 }]);
  expect((await generateInvoices(1, request)).skipped.map(({ reason }) => reason))
    .toEqual(['MULTIPLE_CONTRACTS', 'MULTIPLE_CONTRACTS', 'PARTIAL_PERIOD']);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it.each([{ electricityTiers: [] }, { waterBillingType: 'PER_PERSON' }])(
  'trả 400 có tên tòa nhà khi cấu hình sai %j', async (override) => {
    db.building.findFirst.mockResolvedValue({ ...building, ...override });
    await expect(generateInvoices(1, request)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Nhà A') });
    expect(db.$transaction).not.toHaveBeenCalled();
  },
);

it('trả 404 trước khi đọc hợp đồng nếu không sở hữu tòa nhà', async () => {
  db.building.findFirst.mockResolvedValue(null);
  await expect(generateInvoices(1, request)).rejects.toMatchObject({ status: 404 });
  expect(db.contract.findMany).not.toHaveBeenCalled();
});

it('trả 400 kèm phòng, kỳ và nguyên nhân tính tiền', async () => {
  db.meterReading.findMany.mockResolvedValue([{ ...reading, electricEnd: 99 }]);
  await expect(generateInvoices(1, request)).rejects.toMatchObject({
    status: 400,
    message: 'Không tính được hóa đơn phòng “P101” kỳ 2026-10: Chỉ số mới nhỏ hơn chỉ số cũ',
  });
  expect(db.$transaction).not.toHaveBeenCalled();
});

describe('T06 · phát hành và thu tiền', () => {
  const ownerScope = { room: { buildingId: undefined, building: { ownerId: 1 } } };
  const tenants = { tenants: [{ tenant: { userId: 7 } }, { tenant: { userId: 8 } }] };
  const draft = {
    id: 11, status: 'DRAFT', period: '2026-10', totalAmount: 3940000, paidAmount: 0,
    dueDate: new Date('2026-11-05T00:00:00+07:00'), contract: tenants,
  };
  const items = [
    { type: 'RENT' as const, description: 'Tiền phòng', quantity: 1, unitPrice: 3000000, amount: 3000000 },
    { type: 'DISCOUNT' as const, description: 'Giảm giá', quantity: 1, unitPrice: -200000, amount: -200000 },
  ];
  // Bản ghi getInvoice đọc lại sau mỗi thao tác.
  const detail = { ...draft, contract: { room: { id: 1, name: 'P101', building: { id: 10, name: 'Nhà A' } }, tenants: [] } };

  beforeEach(() => {
    db.invoice.updateMany.mockResolvedValue({ count: 1 });
    db.payment.create.mockResolvedValue({ id: 90, invoiceId: 11, amount: 1000000 });
  });

  it('sửa nháp thay toàn bộ khoản trong transaction và tính lại tổng', async () => {
    db.invoice.findFirst.mockResolvedValueOnce({ status: 'DRAFT' }).mockResolvedValueOnce(detail);
    await updateDraftInvoice(1, 11, { items, note: 'Giảm tháng đầu' });
    expect(db.invoice.findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { id: 11, contract: ownerScope } }));
    expect(db.invoice.updateMany).toHaveBeenCalledWith({ where: { id: 11, status: 'DRAFT' }, data: { totalAmount: 2800000, dueDate: undefined, note: 'Giảm tháng đầu' } });
    expect(db.invoiceItem.deleteMany).toHaveBeenCalledWith({ where: { invoiceId: 11 } });
    expect(db.invoiceItem.createMany).toHaveBeenCalledWith({ data: items.map((item) => ({ ...item, invoiceId: 11 })) });
  });

  it.each([
    [{ status: 'UNPAID' }, items, 400],
    [{ status: 'DRAFT' }, [{ ...items[1], unitPrice: -5000000, amount: -5000000 }, items[0]], 400],
    [null, items, 404],
  ])('sửa nháp từ chối %j', async (found, input, status) => {
    db.invoice.findFirst.mockResolvedValueOnce(found);
    await expect(updateDraftInvoice(1, 11, { items: input })).rejects.toMatchObject({ status });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('phát hành lẻ chuyển UNPAID (PAID nếu tổng 0) và báo từng khách có tài khoản', async () => {
    db.invoice.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce(detail);
    expect(await issueInvoice(1, 11)).toMatchObject({ id: 11, room: { name: 'P101' } });
    expect(db.invoice.updateMany).toHaveBeenCalledWith({
      where: { id: 11, status: 'DRAFT', totalAmount: 3940000 },
      data: { issuedAt: expect.any(Date), status: 'UNPAID' },
    });
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(7, { title: 'Hóa đơn tháng 10/2026', body: expect.stringContaining('05/11/2026'), link: '/portal/invoices/11' });

    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, totalAmount: 0 }).mockResolvedValueOnce(detail);
    await issueInvoice(1, 11);
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAID' }) }));
  });

  it('phát hành lẻ trả 400 khi không còn là nháp, lỗi thông báo không làm hỏng phát hành', async () => {
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    await expect(issueInvoice(1, 11)).rejects.toMatchObject({ status: 400 });
    vi.mocked(notify).mockRejectedValue(new Error('down'));
    db.invoice.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce(detail);
    await expect(issueInvoice(1, 11)).resolves.toMatchObject({ id: 11 });
    expect(db.invoice.updateMany).toHaveBeenCalledTimes(1);
  });

  it('phát hành lô theo tòa nhà và kỳ, trả số lượng và id, báo cho từng hóa đơn', async () => {
    db.building.findFirst.mockResolvedValue({ id: 10 });
    db.invoice.findMany.mockResolvedValue([draft, { ...draft, id: 12, totalAmount: 0, contract: { tenants: [] } }]);
    expect(await issueBulkInvoices(1, request)).toEqual({ issued: 2, invoiceIds: [11, 12] });
    expect(db.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { period: '2026-10', status: 'DRAFT', contract: { room: { buildingId: 10, building: { ownerId: 1 } } } },
    }));
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAID' }) }));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('phát hành lô trả 404 khi tòa nhà không thuộc chủ nhà', async () => {
    db.building.findFirst.mockResolvedValue(null);
    await expect(issueBulkInvoices(1, request)).rejects.toMatchObject({ status: 404 });
    expect(db.invoice.findMany).not.toHaveBeenCalled();
  });

  it('applyPayment: đóng một phần → PARTIAL, đóng tiếp → PAID, rồi báo khách', async () => {
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    expect(await applyPayment({ invoiceId: 11, amount: 1000000, method: 'CASH', ownerId: 1 }))
      .toEqual({ duplicate: false, payment: { id: 90, invoiceId: 11, amount: 1000000 } });
    expect(db.invoice.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 11, contract: ownerScope } }));
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith({
      where: { id: 11, status: 'UNPAID', paidAmount: 0 }, data: { paidAmount: 1000000, status: 'PARTIAL' },
    });
    expect(notify).toHaveBeenCalledWith(7, expect.objectContaining({ body: expect.stringContaining('Còn lại') }));

    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'PARTIAL', paidAmount: 1000000 });
    await applyPayment({ invoiceId: 11, amount: 2940000, method: 'BANK_TRANSFER', ownerId: 1 });
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith({
      where: { id: 11, status: 'PARTIAL', paidAmount: 1000000 }, data: { paidAmount: 3940000, status: 'PAID' },
    });
  });

  it('applyPayment: VietQR được chuyển dư và chuyển PAID; tiền mặt vượt số còn lại → 400', async () => {
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    await applyPayment({ invoiceId: 11, amount: 4000000, method: 'VIETQR', transactionRef: 'FT1' });
    expect(db.invoice.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: 11 } }));
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { paidAmount: 4000000, status: 'PAID' } }));

    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    await expect(applyPayment({ invoiceId: 11, amount: 4000000, method: 'CASH', ownerId: 1 })).rejects.toMatchObject({ status: 400 });
  });

  it.each(['DRAFT', 'PAID', 'CANCELLED'])('applyPayment từ chối hóa đơn %s với 400', async (status) => {
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status });
    await expect(applyPayment({ invoiceId: 11, amount: 1000, method: 'CASH', ownerId: 1 })).rejects.toMatchObject({ status: 400 });
    expect(db.payment.create).not.toHaveBeenCalled();
  });

  it('applyPayment: 404 khi khác chủ nhà, 400 khi số tiền không dương, 409 khi bị ghi đồng thời', async () => {
    db.invoice.findFirst.mockResolvedValueOnce(null);
    await expect(applyPayment({ invoiceId: 11, amount: 1000, method: 'CASH', ownerId: 2 })).rejects.toMatchObject({ status: 404 });
    await expect(applyPayment({ invoiceId: 11, amount: 0, method: 'CASH' })).rejects.toMatchObject({ status: 400 });
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    db.invoice.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(applyPayment({ invoiceId: 11, amount: 1000, method: 'CASH' })).rejects.toMatchObject({ status: 409 });
    expect(db.payment.create).not.toHaveBeenCalled();
  });

  it('applyPayment idempotent theo transactionRef, kể cả khi thua P2002', async () => {
    const existing = { id: 90, invoiceId: 11, amount: 4000000 };
    db.payment.findUnique.mockResolvedValueOnce(existing);
    expect(await applyPayment({ invoiceId: 11, amount: 4000000, method: 'VIETQR', transactionRef: 'FT1' }))
      .toEqual({ duplicate: true, payment: existing });
    expect(db.invoice.updateMany).not.toHaveBeenCalled();

    const conflict = new Prisma.PrismaClientKnownRequestError('Trùng', { code: 'P2002', clientVersion: '6' });
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    db.payment.create.mockRejectedValueOnce(conflict);
    db.payment.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    expect(await applyPayment({ invoiceId: 11, amount: 4000000, method: 'VIETQR', transactionRef: 'FT1' }))
      .toEqual({ duplicate: true, payment: existing });
    expect(notify).not.toHaveBeenCalled();

    db.payment.findUnique.mockResolvedValueOnce({ ...existing, invoiceId: 99 });
    await expect(applyPayment({ invoiceId: 11, amount: 1, method: 'VIETQR', transactionRef: 'FT1' })).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    [{ status: 'DRAFT', paidAmount: 0 }, null],
    [{ status: 'UNPAID', paidAmount: 0 }, null],
    [{ status: 'PARTIAL', paidAmount: 1000 }, 400],
    [{ status: 'PAID', paidAmount: 3940000 }, 400],
    [{ status: 'CANCELLED', paidAmount: 0 }, 400],
    [null, 404],
  ])('hủy hóa đơn %j', async (found, status) => {
    db.invoice.findFirst.mockResolvedValueOnce(found).mockResolvedValueOnce(detail);
    const result = cancelInvoice(1, 11, { note: 'Khách trả phòng' });
    if (status) {
      await expect(result).rejects.toMatchObject({ status });
      expect(db.invoice.updateMany).not.toHaveBeenCalled();
    } else {
      await result;
      expect(db.invoice.updateMany).toHaveBeenCalledWith({
        where: { id: 11, status: found!.status, paidAmount: 0 }, data: { status: 'CANCELLED', note: 'Khách trả phòng' },
      });
    }
  });
});
