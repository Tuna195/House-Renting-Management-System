import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyBatch } from '../notifications/notifications.service';
import { mockDraftBatch } from '../../../test-utils/draft-batch-mock';
import {
  applyPayment, cancelInvoice, generateInvoices, issueBulkInvoices, issueInvoice, preflightInvoices, updateDraftInvoice,
} from './invoices.service';

const db = vi.hoisted(() => ({
  building: { findFirst: vi.fn(), findMany: vi.fn() },
  invoice: {
    findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), aggregate: vi.fn(), groupBy: vi.fn(), createManyAndReturn: vi.fn(),
  },
  invoiceItem: { deleteMany: vi.fn(), createMany: vi.fn() },
  payment: { findUnique: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));
vi.mock('../notifications/notifications.service', () => ({ notifyBatch: vi.fn() }));
vi.mock('./invoice-audit', async (original) => ({
  ...await original<object>(), appendInvoiceAudit: (await import('../../../test-utils/integrity-mock')).integrityMocks.appendInvoiceAudit,
}));
vi.mock('./invoice-integrity', async (original) => {
  const { integrityMocks } = await import('../../../test-utils/integrity-mock');
  return { ...await original<object>(), sealInvoices: integrityMocks.sealInvoices, verifyInvoiceIntegrity: integrityMocks.verifyInvoiceIntegrity };
});
/** Mọi dòng thông báo đã gửi qua notifyBatch. */
const notified = () => vi.mocked(notifyBatch).mock.calls.flatMap(([rows]) => rows);

const building = {
  id: 10, name: 'Nhà A', invoiceDueDay: 5, waterPrice: 25000, waterBillingType: 'PER_M3',
  electricityTiers: [{ upTo: 50, price: 2000 }, { upTo: 100, price: 2500 }, { upTo: null, price: 3000 }],
};
const contract = {
  id: 1, rentPrice: 3350000,
  startDate: new Date('2026-10-01T00:00:00+07:00'), endDate: new Date('2026-10-31T00:00:00+07:00'),
  services: [{ service: { name: 'Internet', price: 150000, buildingId: 10 } }], invoices: [] as { id: number }[],
};
const reading = { period: '2026-10', electricStart: 100, electricEnd: 230, waterStart: 1, waterEnd: 6 };
const room = (id: number, overrides: object = {}) => ({ id, name: `P${id}`, contracts: [{ ...contract, id: id - 100 }], meterReadings: [reading], ...overrides });
const withRooms = (...rooms: object[]) => [{ ...building, rooms }];
const request = { scope: 'BUILDING' as const, buildingId: 10, period: '2026-10' };
const ownerScope = { room: { buildingId: undefined, building: { ownerId: 1 } } };
const codes = (result: { skipped: { code: string }[] }) => result.skipped.map(({ code }) => code);

beforeEach(() => {
  vi.resetAllMocks();
  db.building.findMany.mockResolvedValue(withRooms(room(101)));
  db.$transaction.mockImplementation((execute) => execute(db));
  db.invoice.aggregate.mockResolvedValue({ _max: { revision: null } });
  mockDraftBatch(db);
});

const createdDrafts = () => db.invoice.createManyAndReturn.mock.calls.flatMap(([{ data }]) => data);

it('tạo nháp cho phòng đủ điều kiện và trả lý do từng phòng bị bỏ qua', async () => {
  db.building.findMany.mockResolvedValue(withRooms(
    room(101),
    room(102, { contracts: [{ ...contract, id: 2, invoices: [{ id: 20 }] }] }),
    room(103, { meterReadings: [] }),
    room(104, { contracts: [] }),
  ));
  const result = await generateInvoices(1, request);
  expect(result.created).toBe(1);
  expect(result.skipped).toEqual([
    { code: 'ALREADY_EXISTS', message: 'Phòng “P102” đã có hóa đơn kỳ 10/2026', building: { id: 10, name: 'Nhà A' }, room: { id: 102, name: 'P102' }, contractId: 2 },
    expect.objectContaining({ code: 'MISSING_READING', room: { id: 103, name: 'P103' }, contractId: 3 }),
    expect.objectContaining({ code: 'NO_CONTRACT', room: { id: 104, name: 'P104' }, contractId: null }),
  ]);
  expect(db.$transaction).toHaveBeenCalledTimes(1);
  // Lô khóa hợp đồng theo đúng chủ nhà rồi khóa chỉ số của các phòng trong lô.
  expect(db.$queryRaw.mock.calls[0]).toContain(1);
  expect(db.$queryRaw.mock.calls[1]).toContain('2026-10');
  expect(createdDrafts()).toEqual([expect.objectContaining({ contractId: 1, totalAmount: 3940000, revision: 1, paymentCode: expect.stringMatching(/^HD2610[2-9A-Z]{7}$/) })]);
  expect(db.invoiceItem.createMany).toHaveBeenCalledWith({
    data: [3350000, 315000, 125000, 150000].map((amount) => expect.objectContaining({ amount, invoiceId: 500 })),
  });
  const query = db.building.findMany.mock.calls[0][0];
  expect(query.where).toEqual({ ownerId: 1, id: 10 });
  expect(query.select.rooms.select.contracts.where).toEqual({
    status: { in: ['ACTIVE', 'ENDED'] },
    startDate: { lt: new Date('2026-11-01T00:00:00+07:00') },
    OR: [{ endDate: null }, { endDate: { gte: new Date('2026-10-01T00:00:00+07:00') } }],
  });
  expect(query.select.rooms.select.contracts.select.invoices).toEqual({
    where: { period: '2026-10', status: { not: 'CANCELLED' } }, select: { id: true },
  });
});

it.each([
  [{ buildingId: 10, period: '2026-10', scope: 'BUILDING' as const }, { ownerId: 1, id: 10 }, undefined],
  [{ scope: 'ALL_BUILDINGS' as const, period: '2026-10' }, { ownerId: 1 }, undefined],
  [{ scope: 'ROOM' as const, roomId: 101, period: '2026-10' }, { ownerId: 1, rooms: { some: { id: { in: [101] } } } }, { id: { in: [101] } }],
  [{ scope: 'ROOMS' as const, roomIds: [101, 101], period: '2026-10' }, { ownerId: 1, rooms: { some: { id: { in: [101] } } } }, { id: { in: [101] } }],
])('lọc đúng phạm vi và chủ trọ cho %j', async (input, where, roomWhere) => {
  expect(await generateInvoices(1, input)).toMatchObject({ created: 1, skipped: [] });
  expect(db.building.findMany.mock.calls[0][0].where).toEqual(where);
  expect(db.building.findMany.mock.calls[0][0].select.rooms.where).toEqual(roomWhere);
});

it.each([
  [request, 'Không tìm thấy tòa nhà'],
  [{ scope: 'ROOMS' as const, roomIds: [101, 999], period: '2026-10' }, 'Không tìm thấy phòng'],
  [{ scope: 'ROOM' as const, roomId: 999, period: '2026-10' }, 'Không tìm thấy phòng'],
])('trả 404 khi phạm vi %j không thuộc chủ trọ', async (input, message) => {
  db.building.findMany.mockResolvedValue(input.scope === 'ROOMS' ? withRooms(room(101)) : []);
  await expect(generateInvoices(1, input)).rejects.toMatchObject({ status: 404, message });
  expect(db.$transaction).not.toHaveBeenCalled();
});

it('preflight trả phòng đủ điều kiện kèm tổng tiền dự kiến mà không ghi gì', async () => {
  db.building.findMany.mockResolvedValue(withRooms(room(101), room(103, { meterReadings: [] })));
  expect(await preflightInvoices(1, request)).toEqual({
    period: '2026-10',
    eligible: [{ building: { id: 10, name: 'Nhà A' }, room: { id: 101, name: 'P101' }, contractId: 1, totalAmount: 3940000 }],
    issues: [expect.objectContaining({ code: 'MISSING_READING', message: 'Phòng “P103” chưa nhập chỉ số điện, nước kỳ 10/2026' })],
  });
  expect(db.$transaction).not.toHaveBeenCalled();
});

it('tạo phiên bản kế tiếp khi các bản trước của kỳ đã hủy', async () => {
  db.invoice.groupBy.mockResolvedValueOnce([{ contractId: 1, status: 'CANCELLED', _max: { revision: 2 } }]);
  expect(await generateInvoices(1, request)).toMatchObject({ created: 1, skipped: [] });
  expect(createdDrafts()).toEqual([expect.objectContaining({ revision: 3, paymentCode: expect.stringMatching(/^HD2610[2-9A-Z]{7}$/) })]);
});

it('bỏ qua ALREADY_EXISTS nếu trong transaction thấy đã có hóa đơn chưa hủy', async () => {
  db.invoice.groupBy.mockResolvedValueOnce([{ contractId: 1, status: 'DRAFT', _max: { revision: 1 } }]);
  expect(await generateInvoices(1, request)).toMatchObject({
    created: 0, skipped: [{ contractId: 1, code: 'ALREADY_EXISTS' }],
  });
  expect(db.invoice.createManyAndReturn).not.toHaveBeenCalled();
});

it('P2002 (lô khác vừa ghi trước) thì chạy lại lô và trả ALREADY_EXISTS; lỗi khác hoặc quá 3 lần thì ném lại', async () => {
  const conflict = new Prisma.PrismaClientKnownRequestError('Trùng', { code: 'P2002', clientVersion: '6' });
  db.invoice.createManyAndReturn.mockRejectedValueOnce(conflict);
  db.invoice.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([{ contractId: 1, status: 'DRAFT', _max: { revision: 1 } }]);
  expect(await generateInvoices(1, request)).toMatchObject({
    created: 0, skipped: [{ room: { id: 101, name: 'P101' }, contractId: 1, code: 'ALREADY_EXISTS' }],
  });
  db.invoice.createManyAndReturn.mockRejectedValue(conflict);
  await expect(generateInvoices(1, request)).rejects.toBe(conflict);
  const broken = new Error('mất kết nối');
  db.invoice.createManyAndReturn.mockReset().mockRejectedValue(broken);
  db.$transaction.mockClear();
  await expect(generateInvoices(1, request)).rejects.toBe(broken);
  expect(db.$transaction).toHaveBeenCalledTimes(1);
});

it('tính lại theo chỉ số đọc trong transaction: chỉ số vừa sửa được dùng, chỉ số vừa bị xóa thành MISSING_READING', async () => {
  db.building.findMany.mockResolvedValue(withRooms(room(101), room(102)));
  mockDraftBatch(db, (roomId) => roomId === 101 ? { ...reading, electricEnd: 330 } : null);
  const result = await generateInvoices(1, request);
  expect(result).toMatchObject({ created: 1, skipped: [{ code: 'MISSING_READING', room: { id: 102, name: 'P102' } }] });
  const [draft] = createdDrafts();
  expect(draft.totalAmount).toBeGreaterThan(3940000);
  expect(db.invoiceItem.createMany.mock.calls[0][0].data.find(({ type }: { type: string }) => type === 'ELECTRICITY').description).toContain('330');
});

it('đổi khách trong kỳ mà thiếu chỉ số bàn giao thì bỏ qua từng hợp đồng thiếu', async () => {
  db.building.findMany.mockResolvedValue(withRooms(
    room(101, { contracts: [
      { ...contract, endDate: new Date('2026-10-10T00:00:00+07:00') },
      { ...contract, id: 2, startDate: new Date('2026-10-15T00:00:00+07:00') },
    ] }),
  ));
  expect(codes(await generateInvoices(1, request))).toEqual(['MULTIPLE_CONTRACTS', 'MULTIPLE_CONTRACTS']);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it('đổi khách trong kỳ có đủ chỉ số bàn giao: mỗi hợp đồng một hóa đơn nháp', async () => {
  db.building.findMany.mockResolvedValue(withRooms(
    room(101, { contracts: [
      { ...contract, endDate: new Date('2026-10-10T00:00:00+07:00'), moveOutElectric: 150, moveOutWater: 3 },
      { ...contract, id: 2, startDate: new Date('2026-10-15T00:00:00+07:00'), endDate: null, moveInElectric: 160, moveInWater: 3 },
    ] }),
  ));
  const preview = await preflightInvoices(1, request);
  expect(preview.issues).toEqual([]);
  expect(preview.eligible.map(({ contractId }) => contractId)).toEqual([1, 2]);
});

it('hợp đồng vào ở giữa tháng không còn bị chặn: tạo nháp với tiền phòng chia theo ngày', async () => {
  db.building.findMany.mockResolvedValue(withRooms(
    room(103, { contracts: [{ ...contract, id: 3, startDate: new Date('2026-10-02T00:00:00+07:00') }] }),
  ));
  const preview = await preflightInvoices(1, request);
  expect(preview.issues).toEqual([]);
  expect(preview.eligible).toHaveLength(1);
});

it.each([
  [{ electricityTiers: [] }, 'INVALID_ELECTRICITY_TIERS'],
  [{ waterBillingType: 'PER_PERSON' }, 'WATER_NOT_PER_M3'],
  [{ invoiceDueDay: 31 }, 'INVALID_DUE_DAY'],
])('cấu hình tòa nhà sai %j: báo một lần theo tòa nhà, vẫn báo lỗi riêng của phòng', async (override, code) => {
  db.building.findMany.mockResolvedValue([
    { ...building, ...override, rooms: [room(101), room(103, { meterReadings: [] })] },
    { ...building, id: 11, name: 'Nhà B', rooms: [room(201, { contracts: [{ ...contract, id: 5, services: [] }] })] },
  ]);
  const result = await generateInvoices(1, { scope: 'ALL_BUILDINGS', period: '2026-10' });
  expect(result.created).toBe(1);
  expect(result.skipped).toEqual([
    expect.objectContaining({ code, building: { id: 10, name: 'Nhà A' }, room: null, message: expect.stringContaining('Nhà A') }),
    expect.objectContaining({ code: 'MISSING_READING', room: { id: 103, name: 'P103' } }),
  ]);
  expect(createdDrafts()).toEqual([expect.objectContaining({ contractId: 5, paymentCode: expect.stringMatching(/^HD2610[2-9A-Z]{7}$/) })]);
});

it('lỗi tính tiền và dịch vụ sai tòa nhà chỉ bỏ qua phòng đó', async () => {
  db.building.findMany.mockResolvedValue(withRooms(
    room(101, { meterReadings: [{ ...reading, electricEnd: 99 }] }),
    room(102, { contracts: [{ ...contract, id: 2, services: [{ service: { name: 'Gửi xe', price: 1, buildingId: 99 } }] }] }),
    room(103),
  ));
  const result = await generateInvoices(1, request);
  expect(result.created).toBe(1);
  expect(result.skipped).toEqual([
    expect.objectContaining({ code: 'CALCULATION_ERROR', message: 'Không tính được hóa đơn phòng “P101” kỳ 10/2026: Chỉ số mới nhỏ hơn chỉ số cũ' }),
    expect.objectContaining({ code: 'INVALID_SERVICE', room: { id: 102, name: 'P102' } }),
  ]);
});

describe('T06 · phát hành và thu tiền', () => {
  const tenants = {
    room: { id: 1, name: 'P101', building: { id: 10, name: 'Nhà A' } },
    tenants: [{ tenant: { userId: 7 } }, { tenant: { userId: 8 } }],
  };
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
    expect(notified()).toHaveLength(2);
    expect(notified()[0]).toEqual({ userId: 7, data: {
      title: 'Hóa đơn tháng 10/2026', body: expect.stringContaining('05/11/2026'), link: '/portal/invoices/11', category: 'INVOICE_ISSUED',
      metadata: { buildingId: 10, buildingName: 'Nhà A', roomId: 1, roomName: 'P101', period: '2026-10', invoiceId: 11 },
    } });

    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, totalAmount: 0 }).mockResolvedValueOnce(detail);
    await issueInvoice(1, 11);
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAID' }) }));
  });

  it('phát hành lẻ trả 400 khi không còn là nháp, lỗi thông báo không làm hỏng phát hành', async () => {
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    await expect(issueInvoice(1, 11)).rejects.toMatchObject({ status: 400 });
    vi.mocked(notifyBatch).mockRejectedValue(new Error('down'));
    db.invoice.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce(detail);
    await expect(issueInvoice(1, 11)).resolves.toMatchObject({ id: 11 });
    expect(db.invoice.updateMany).toHaveBeenCalledTimes(1);
  });

  it('phát hành lô theo tòa nhà và kỳ, trả số lượng và id, báo cho từng hóa đơn', async () => {
    db.building.findFirst.mockResolvedValue({ id: 10 });
    db.invoice.findMany.mockResolvedValue([draft, { ...draft, id: 12, totalAmount: 0, contract: { ...tenants, tenants: [] } }]);
    expect(await issueBulkInvoices(1, { buildingId: 10, period: '2026-10' })).toEqual({ issued: 2, invoiceIds: [11, 12] });
    expect(db.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { period: '2026-10', status: 'DRAFT', contract: { room: { buildingId: 10, building: { ownerId: 1 } } } },
    }));
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAID' }) }));
    expect(notified()).toHaveLength(2);
  });

  it('phát hành lô trả 404 khi tòa nhà không thuộc chủ nhà', async () => {
    db.building.findFirst.mockResolvedValue(null);
    await expect(issueBulkInvoices(1, { buildingId: 10, period: '2026-10' })).rejects.toMatchObject({ status: 404 });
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
    expect(notified()).toContainEqual({ userId: 7, data: expect.objectContaining({ category: 'PAYMENT_RECEIVED', body: expect.stringContaining('Còn lại') }) });

    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'PARTIAL', paidAmount: 1000000 });
    await applyPayment({ invoiceId: 11, amount: 2940000, method: 'BANK_TRANSFER', ownerId: 1 });
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith({
      where: { id: 11, status: 'PARTIAL', paidAmount: 1000000 }, data: { paidAmount: 3940000, status: 'PAID' },
    });
  });

  it('applyPayment: VietQR được chuyển dư và chuyển PAID; chủ nhà nhập tay dư thiếu ghi chú → 400; tiền mặt dư → 400', async () => {
    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    await applyPayment({ invoiceId: 11, amount: 4000000, method: 'VIETQR', transactionRef: 'FT1' });
    expect(db.invoice.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: 11 } }));
    expect(db.invoice.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { paidAmount: 4000000, status: 'PAID' } }));

    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    await expect(applyPayment({ invoiceId: 11, amount: 4000000, method: 'VIETQR', ownerId: 1 })).rejects.toMatchObject({ status: 400 });

    db.invoice.findFirst.mockResolvedValueOnce({ ...draft, status: 'UNPAID' });
    await expect(applyPayment({ invoiceId: 11, amount: 4000000, method: 'VIETQR', ownerId: 1, note: 'Dư 60.000đ, hoàn mặt' }))
      .resolves.toMatchObject({ duplicate: false });
    expect(notified().at(-1)).toMatchObject({
      data: expect.objectContaining({ body: expect.stringContaining('trả dư') }),
    });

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
    expect(notifyBatch).not.toHaveBeenCalled();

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
