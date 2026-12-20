import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvoiceDemo, deleteInvoiceDemo, DEMO_PERIOD, DEMO_TOTAL, type InvoiceDemo } from '../../../prisma/invoice-demo-fixture';

const testUrl = process.env.INVOICE_TEST_DATABASE_URL;

describe.skipIf(!testUrl)('API hóa đơn với PostgreSQL thật', () => {
  let db: PrismaClient;
  let demo: InvoiceDemo | undefined;
  let server: Server;
  let baseUrl: string;
  let signToken: typeof import('../../middlewares/auth').signToken;

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testUrl);
    vi.stubEnv('JWT_SECRET', 'invoice-integration-test-secret');
    const { app } = await import('../../app.js');
    ({ prisma: db } = await import('../../lib/prisma.js'));
    ({ signToken } = await import('../../middlewares/auth.js'));
    server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Không lấy được cổng test');
    baseUrl = `http://127.0.0.1:${address.port}/api/invoices`;
  });

  beforeEach(async () => { demo = await createInvoiceDemo(db); });
  afterEach(async () => {
    if (demo) await deleteInvoiceDemo(db, demo);
    demo = undefined;
  });
  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  function get(path: string, user = demo!.owner) {
    return fetch(baseUrl + path, { headers: { Authorization: `Bearer ${signToken(user)}` } });
  }

  function send(path: string, body: object = {}, method = 'POST') {
    return fetch(baseUrl + path, {
      method,
      headers: { Authorization: `Bearer ${signToken(demo!.owner)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function generate(buildingId = demo!.building.id, user = demo!.owner, body?: object) {
    return fetch(baseUrl + '/generate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${signToken(user)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? { buildingId, period: DEMO_PERIOD }),
    });
  }

  it('lọc theo tòa, kỳ, tầng và tên khách không dấu, trả ngày thu đủ sau nhiều lần thanh toán', async () => {
    const { building, p101, tenant } = demo!;
    await db.room.update({ where: { id: p101.roomId }, data: { floor: 0 } });
    await db.tenant.update({ where: { id: tenant.id }, data: { fullName: 'Đặng Thị Như' } });
    const paid = await db.invoice.create({ data: {
      contractId: p101.id, period: DEMO_PERIOD, totalAmount: 3000, paidAmount: 3000, status: 'PAID',
      dueDate: new Date('2026-11-04T17:00:00Z'), paymentCode: `TEST-PAID-${p101.id}`,
      payments: { create: [
        { amount: 1000, method: 'CASH', paidAt: new Date('2026-11-02T10:00:00Z') },
        { amount: 2000, method: 'CASH', paidAt: new Date('2026-11-03T18:00:00Z') },
      ] },
    } });
    const scope = `?buildingId=${building.id}&period=${DEMO_PERIOD}&floor=0&status=PAID`;
    for (const query of ['dang thi nhu', 'Đặng Thị Như'.normalize('NFD'), 'p101']) {
      const response = await get(`${scope}&q=${encodeURIComponent(query)}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        rows: [{
          id: paid.id, paymentCode: paid.paymentCode, createdAt: paid.createdAt.toISOString(),
          tenantName: 'Đặng Thị Như', settledAt: '2026-11-03T18:00:00.000Z',
        }],
        total: 1, summary: { draft: 1, collected: 3000, invoiced: 3000, remaining: 0 },
      });
    }
    expect(await (await get(`${scope}&page=2`)).json()).toMatchObject({ rows: [], total: 1 });
  });

  it('lọc theo phòng, gợi ý phòng theo tầng và danh sách hợp đồng phân trang chỉ trong dữ liệu của chủ nhà', async () => {
    const { building, otherOwner, p101, p102, existing } = demo!;
    await db.room.update({ where: { id: p101.roomId }, data: { floor: 1 } });
    const api = (path: string, user = demo!.owner) => fetch(baseUrl.replace('/invoices', '') + path,
      { headers: { Authorization: `Bearer ${signToken(user)}` } }).then(async (response) => ({ status: response.status, body: await response.json() }));

    expect((await api(`/rooms/floors?buildingId=${building.id}`)).body).toEqual([1, null]);
    expect((await api(`/rooms/floors?buildingId=${building.id}`, otherOwner)).body).toEqual([]);
    const unset = await api(`/rooms/options?buildingId=${building.id}&floor=unset&q=p10`);
    expect(unset.body.map(({ name }: { name: string }) => name)).toEqual(['P102', 'P103']);
    // Phòng đang chọn được giữ trong gợi ý nhưng vẫn phải đúng tầng.
    const keep = await api(`/rooms/options?buildingId=${building.id}&floor=1&q=zzz&roomId=${p101.roomId}`);
    expect(keep.body).toEqual([expect.objectContaining({ id: p101.roomId, name: 'P101', floor: 1 })]);
    expect((await api(`/rooms/options?buildingId=${building.id}&floor=unset&q=zzz&roomId=${p101.roomId}`)).body).toEqual([]);
    expect((await api(`/rooms/options?buildingId=${building.id}`, otherOwner)).body).toEqual([]);
    expect((await api(`/rooms/options?buildingId=${building.id}&floor=-1`)).status).toBe(400);

    const byRoom = await get(`?buildingId=${building.id}&period=${DEMO_PERIOD}&status=ACTIVE&roomId=${p102.roomId}&pageSize=5`);
    expect(await byRoom.json()).toMatchObject({ total: 1, pageSize: 5, rows: [{ id: existing.id, roomName: 'P102' }] });
    expect((await get(`?buildingId=${building.id}&period=${DEMO_PERIOD}&roomId=${p101.roomId}`)).status).toBe(200);

    const contracts = await api(`/contracts?buildingId=${building.id}&floor=unset&pageSize=5`);
    expect(contracts.body).toMatchObject({ total: 2, page: 1, pageSize: 5 });
    expect(contracts.body.rows.map(({ roomName }: { roomName: string }) => roomName).sort()).toEqual(['P102', 'P103']);
    expect((await api(`/contracts?buildingId=${building.id}&roomId=${p101.roomId}`)).body).toMatchObject({
      total: 1, rows: [{ id: p101.id, roomName: 'P101', floor: 1, tenantName: expect.any(String) }],
    });
    expect((await api(`/contracts?buildingId=${building.id}`, otherOwner)).body).toMatchObject({ total: 0, rows: [] });
  });

  it('phát hành lặp lại cùng mã đợt chỉ gửi một thông báo và xử lý hóa đơn 0 đồng', async () => {
    const { building, p101, tenantUser } = demo!;
    const free = await db.invoice.create({ data: {
      contractId: p101.id, period: DEMO_PERIOD, totalAmount: 0,
      dueDate: new Date('2026-11-04T17:00:00Z'), paymentCode: `TEST-FREE-${p101.id}`,
    } });
    const input = { buildingId: building.id, period: DEMO_PERIOD, runId: randomUUID() };
    const runs = await Promise.all([send('/issue-bulk/progress', input), send('/issue-bulk/progress', input)]);
    for (const response of runs) {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ issued: 2, total: 2, done: true });
    }
    expect(await db.invoice.findUnique({ where: { id: free.id } })).toMatchObject({ status: 'PAID', paidAmount: 0 });
    // Phát hành theo lô cũng niêm phong và ghi nhật ký đúng một lần dù hai request chạy đè.
    const { verifyInvoiceIntegrity } = await import('./invoice-integrity.js');
    expect(await verifyInvoiceIntegrity(free.id)).toEqual({ status: 'VALID', mismatches: [] });
    expect(await db.invoiceAuditLog.findMany({ where: { invoiceId: free.id }, select: { action: true } })).toEqual([{ action: 'ISSUED' }]);
    expect(await db.notification.count({ where: { userId: tenantUser.id, link: `/portal/invoices/${free.id}` } })).toBe(1);
    const list = await get(`?buildingId=${building.id}&period=${DEMO_PERIOD}&status=PAID`);
    expect(await list.json()).toMatchObject({ rows: [{ id: free.id, settledAt: null }] });
  });

  it('tạo đúng 3.940.000 đ từ ENDED đủ tháng, loại CANCELLED và giữ nguyên hóa đơn cũ', async () => {
    const { building, p101, p102, p103, existing, tenant } = demo!;
    const cancelledRoom = await db.room.create({ data: { buildingId: building.id, name: 'P104', baseRent: 3350000 } });
    const cancelled = await db.contract.create({
      data: { roomId: cancelledRoom.id, status: 'CANCELLED', rentPrice: 3350000, startDate: new Date('2026-09-01') },
    });
    await db.meterReading.create({
      data: {
        roomId: cancelledRoom.id, period: DEMO_PERIOD, recordedById: demo!.owner.id,
        electricStart: 100, electricEnd: 230, waterStart: 0, waterEnd: 5,
      },
    });
    const response = await generate();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      created: 1,
      skipped: [
        expect.objectContaining({ code: 'ALREADY_EXISTS', contractId: p102.id, room: { id: p102.roomId, name: 'P102' } }),
        expect.objectContaining({ code: 'MISSING_READING', contractId: p103.id, room: { id: p103.roomId, name: 'P103' } }),
        expect.objectContaining({ code: 'NO_CONTRACT', contractId: null, room: { id: cancelledRoom.id, name: 'P104' } }),
      ],
    });
    const draft = await db.invoice.findFirstOrThrow({
      where: { contractId: p101.id, period: DEMO_PERIOD, status: { not: 'CANCELLED' } },
      include: { items: { orderBy: { id: 'asc' } } },
    });
    expect(draft).toMatchObject({
      totalAmount: DEMO_TOTAL, status: 'DRAFT', paidAmount: 0, issuedAt: null, revision: 1, paymentCode: expect.stringMatching(/^HD2610[2-9A-Z]{7}$/),
    });
    expect(draft.items.map(({ amount }) => amount)).toEqual([3350000, 315000, 125000, 150000]);
    expect(await db.invoice.count({ where: { contractId: cancelled.id } })).toBe(0);

    const list = await get(`?buildingId=${building.id}&period=${DEMO_PERIOD}&status=DRAFT`);
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      total: 2, page: 1, pageSize: 10,
      rows: expect.arrayContaining([expect.objectContaining({
        id: draft.id, totalAmount: DEMO_TOTAL, roomName: 'P101', tenantName: tenant.fullName,
        dueDate: '2026-11-04T17:00:00.000Z', settledAt: null,
      })]),
    });
    const detail = await get(`/${draft.id}`);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ totalAmount: DEMO_TOTAL, payments: [], items: draft.items.map(({ amount }) => ({ amount })) });

    for (const repeat of [await generate(), ...await Promise.all([generate(), generate()])]) {
      expect(repeat.status).toBe(200);
      expect(await repeat.json()).toMatchObject({ created: 0 });
    }
    expect(await db.invoice.findUniqueOrThrow({ where: { id: draft.id }, include: { items: { orderBy: { id: 'asc' } } } })).toEqual(draft);
    expect(await db.invoice.findUniqueOrThrow({ where: { id: existing.id }, include: { items: true } })).toEqual(existing);
  });

  it('hai request đồng thời trên kỳ chưa có P101 chỉ tạo đúng một hóa đơn', async () => {
    const responses = await Promise.all([generate(), generate()]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 201]);
    const results = await Promise.all(responses.map((response) => response.json()));
    expect(results.map(({ created }) => created).sort()).toEqual([0, 1]);
    expect(await db.invoice.count({ where: { contractId: demo!.p101.id, period: DEMO_PERIOD } })).toBe(1);
  });

  it.each([false, true])('hủy v1 (đã phát hành: %s) rồi tạo được v2, v1 giữ nguyên CANCELLED', async (issued) => {
    const { p101 } = demo!;
    expect((await generate()).status).toBe(201);
    const v1 = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD } });
    if (issued) expect((await send(`/${v1.id}/issue`)).status).toBe(200);
    expect((await send(`/${v1.id}/cancel`, { note: 'Sai chỉ số' })).status).toBe(200);
    const cancelled = await db.invoice.findUniqueOrThrow({ where: { id: v1.id }, include: { items: true } });

    const response = await generate();
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ created: 1, skipped: expect.arrayContaining([expect.objectContaining({ code: 'ALREADY_EXISTS' })]) });
    const v2 = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD, status: { not: 'CANCELLED' } } });
    expect(v2).toMatchObject({ revision: 2, status: 'DRAFT', paymentCode: expect.stringMatching(/^HD2610[2-9A-Z]{7}$/), totalAmount: DEMO_TOTAL });
    expect(v2.id).not.toBe(v1.id);
    expect(await db.invoice.findUniqueOrThrow({ where: { id: v1.id }, include: { items: true } })).toEqual(cancelled);
    expect(cancelled).toMatchObject({ status: 'CANCELLED', revision: 1, note: 'Sai chỉ số' });

    const detail = await get(`/${v2.id}`);
    expect(await detail.json()).toMatchObject({ revision: 2 });
    expect(await (await generate()).json()).toMatchObject({ created: 0 });
  });

  it('partial unique index chặn hai hóa đơn chưa hủy cùng kỳ, cho phép nhiều bản CANCELLED', async () => {
    const { p102, existing } = demo!;
    const base = { contractId: p102.id, period: DEMO_PERIOD, dueDate: existing.dueDate };
    await expect(db.invoice.create({ data: { ...base, revision: 2, paymentCode: `T-${p102.id}-2` } }))
      .rejects.toMatchObject({ code: 'P2002' });
    await db.invoice.update({ where: { id: existing.id }, data: { status: 'CANCELLED' } });
    await db.invoice.create({ data: { ...base, revision: 2, status: 'CANCELLED', paymentCode: `T-${p102.id}-2` } });
    await db.invoice.create({ data: { ...base, revision: 3, paymentCode: `T-${p102.id}-3` } });
    await expect(db.invoice.create({ data: { ...base, revision: 4, status: 'UNPAID', paymentCode: `T-${p102.id}-4` } }))
      .rejects.toMatchObject({ code: 'P2002' });
  });

  it('hai request generate đồng thời sau khi hủy v1 chỉ tạo đúng một v2', async () => {
    const { p101 } = demo!;
    await generate();
    const v1 = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD } });
    expect((await send(`/${v1.id}/cancel`)).status).toBe(200);
    const responses = await Promise.all([generate(), generate(), generate()]);
    const results = await Promise.all(responses.map((response) => response.json()));
    expect(results.map(({ created }) => created).sort()).toEqual([0, 0, 1]);
    const invoices = await db.invoice.findMany({ where: { contractId: p101.id, period: DEMO_PERIOD }, orderBy: { revision: 'asc' } });
    expect(invoices.map(({ revision, status }) => [revision, status])).toEqual([[1, 'CANCELLED'], [2, 'DRAFT']]);
  });

  it('hóa đơn CANCELLED từ chối sửa, phát hành, hủy lại và ghi nhận thanh toán', async () => {
    const { existing } = demo!;
    expect((await send(`/${existing.id}/cancel`)).status).toBe(200);
    const before = await db.invoice.findUniqueOrThrow({ where: { id: existing.id }, include: { items: true, payments: true } });
    const item = { type: 'OTHER', description: 'Khoản mới', quantity: 1, unitPrice: 1000, amount: 1000 };
    for (const response of [
      await send(`/${existing.id}`, { items: [item] }, 'PATCH'),
      await send(`/${existing.id}/issue`),
      await send(`/${existing.id}/cancel`),
      await send(`/${existing.id}/payments`, { amount: 1000, method: 'CASH' }),
    ]) {
      expect(response.status).toBe(400);
    }
    expect(await db.invoice.findUniqueOrThrow({ where: { id: existing.id }, include: { items: true, payments: true } })).toEqual(before);
  });

  it('cổng khách thuê ẩn nháp bị hủy, vẫn hiện hóa đơn đã phát hành rồi hủy kèm phiên bản', async () => {
    const { p101, tenantUser } = demo!;
    const portal = (path = '') => fetch(baseUrl.replace('/invoices', '/portal/invoices') + path, {
      headers: { Authorization: `Bearer ${signToken(tenantUser)}` },
    });
    await generate();
    const v1 = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD } });
    await send(`/${v1.id}/cancel`);
    await generate();
    const v2 = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD, revision: 2 } });
    expect(await (await portal()).json()).toEqual([]);
    expect((await portal(`/${v1.id}`)).status).toBe(404);

    await send(`/${v2.id}/issue`);
    await send(`/${v2.id}/cancel`);
    await generate();
    const v3 = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD, revision: 3 } });
    await send(`/${v3.id}/issue`);
    const list = await (await portal()).json();
    expect(list.map(({ id, revision, status }: { id: number; revision: number; status: string }) => ({ id, revision, status })))
      .toEqual([{ id: v3.id, revision: 3, status: 'UNPAID' }, { id: v2.id, revision: 2, status: 'CANCELLED' }]);
    expect(await (await portal(`/${v2.id}`)).json()).toMatchObject({ revision: 2, status: 'CANCELLED' });
  });

  it('chặn sai quyền và đầu vào sai, báo cấu hình thiếu theo tên tòa nhà', async () => {
    const { building, existing, otherOwner, otherBuilding, tenantUser, unsupportedWater, owner } = demo!;
    expect((await get(`/${existing.id}`, otherOwner)).status).toBe(404);
    expect((await get(`?buildingId=${building.id}&period=${DEMO_PERIOD}`, otherOwner)).status).toBe(404);
    expect((await get('', otherOwner)).status).toBe(400);
    expect(await (await get(`?buildingId=${otherBuilding.id}&period=${DEMO_PERIOD}`, otherOwner)).json()).toMatchObject({ rows: [], total: 0 });
    expect((await generate(building.id, otherOwner)).status).toBe(404);
    expect((await generate(building.id, tenantUser)).status).toBe(403);
    expect((await get('', tenantUser)).status).toBe(403);
    expect((await get('/01')).status).toBe(400);
    expect((await get('?buildingId=1e3')).status).toBe(400);
    expect((await get('?status=UNKNOWN')).status).toBe(400);
    expect((await generate(building.id, owner, { buildingId: '1', period: DEMO_PERIOD })).status).toBe(400);
    expect((await generate(building.id, owner, { buildingId: building.id, period: DEMO_PERIOD, totalAmount: 1 })).status).toBe(400);
    for (const [b, account] of [[otherBuilding, otherOwner], [unsupportedWater, owner]] as const) {
      const response = await generate(b.id, account);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        created: 0, skipped: expect.arrayContaining([expect.objectContaining({ room: null, message: expect.stringContaining(b.name) })]),
      });
    }
    const otherRoom = await db.room.create({ data: { buildingId: otherBuilding.id, name: 'X1', baseRent: 1 } });
    expect((await generate(0, owner, { scope: 'ROOM', roomId: otherRoom.id, period: DEMO_PERIOD })).status).toBe(404);
  });

  it('không dùng một chỉ số cho hai hợp đồng nối tiếp của cùng phòng', async () => {
    const { p101 } = demo!;
    await db.contract.update({ where: { id: p101.id }, data: { endDate: new Date('2026-10-15T00:00:00+07:00') } });
    const successor = await db.contract.create({
      data: { roomId: p101.roomId, rentPrice: 3350000, startDate: new Date('2026-10-16T00:00:00+07:00') },
    });
    const response = await generate();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ created: 0, skipped: expect.arrayContaining([
      expect.objectContaining({ room: { id: p101.roomId, name: 'P101' }, code: 'MULTIPLE_CONTRACTS' }),
    ]) });
    expect(await db.invoice.count({ where: { contractId: { in: [p101.id, successor.id] } } })).toBe(0);
  });

  it('đổi khách giữa tháng có chỉ số bàn giao: tách điện nước và tiền phòng cho từng hợp đồng', async () => {
    const { p101 } = demo!;
    // Kỳ 10: 120 → 250 kWh, 20 → 25 m³. Khách cũ trả phòng 15/10 ở 180 kWh / 22 m³, khách mới nhận 16/10 ở 181 kWh / 22 m³.
    await db.contract.update({
      where: { id: p101.id },
      data: { endDate: new Date('2026-10-15T00:00:00+07:00'), moveOutElectric: 180, moveOutWater: 22 },
    });
    const successor = await db.contract.create({
      data: {
        roomId: p101.roomId, rentPrice: 3100000, startDate: new Date('2026-10-16T00:00:00+07:00'),
        moveInElectric: 181, moveInWater: 22,
      },
    });
    const response = await generate();
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ created: 2 });
    const items = async (contractId: number) => (await db.invoice.findFirstOrThrow({
      where: { contractId, period: DEMO_PERIOD }, include: { items: { orderBy: { id: 'asc' } } },
    })).items;
    const [oldRent, oldElectric, oldWater] = await items(p101.id);
    expect(oldRent).toMatchObject({ description: 'Tiền phòng 2026-10: 15/31 ngày (ở từ 01/10 đến 15/10)', amount: 1621000 });
    expect(oldElectric.description).toContain('120 → 180 (60 kWh)');
    expect(oldWater.description).toBe('Nước: 20 → 22 (2 m³)');
    const [newRent, newElectric, newWater] = await items(successor.id);
    expect(newRent).toMatchObject({ description: 'Tiền phòng 2026-10: 16/31 ngày (ở từ 16/10 đến 31/10)', amount: 1600000 });
    expect(newElectric.description).toContain('181 → 250 (69 kWh)');
    expect(newWater.description).toBe('Nước: 22 → 25 (3 m³)');
  });

  it('phát hành khóa chỉ số điện nước, hủy hóa đơn thì mở khóa để sửa và lập lại', async () => {
    const { p101, building, owner } = demo!;
    const meter = (method = 'GET', body?: object) => fetch(
      baseUrl.replace('/invoices', '/meter-readings') + (method === 'GET' ? `?buildingId=${building.id}&period=${DEMO_PERIOD}` : '/bulk'),
      {
        method,
        headers: { Authorization: `Bearer ${signToken(owner)}`, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
      },
    );
    const lockedOf = async () => ((await (await meter()).json()) as { room: { id: number }; locked: boolean }[])
      .find(({ room }) => room.id === p101.roomId)?.locked;
    const save = () => meter('PUT', {
      buildingId: building.id, period: DEMO_PERIOD,
      readings: [{ roomId: p101.roomId, electricStart: 120, electricEnd: 260, waterStart: 20, waterEnd: 25 }],
    });

    expect((await generate()).status).toBe(201);
    const invoice = await db.invoice.findFirstOrThrow({ where: { contractId: p101.id, period: DEMO_PERIOD } });
    expect(await lockedOf()).toBe(false);
    expect((await send(`/${invoice.id}/issue`)).status).toBe(200);
    expect(await lockedOf()).toBe(true);
    expect((await save()).status).toBe(409);
    expect((await send(`/${invoice.id}/cancel`, { note: 'Sai chỉ số' })).status).toBe(200);
    expect(await lockedOf()).toBe(false);
    expect((await save()).status).toBe(200);
  });
});
