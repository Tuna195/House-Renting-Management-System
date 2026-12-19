// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import dayjs from 'dayjs';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildingsApi } from '../../api/buildings';
import { invoicesApi } from '../../api/invoices';
import { roomsApi } from '../../api/rooms';
import type { InvoiceIssue, InvoiceListResult, InvoiceListRow, InvoicePreviewSummary } from '../../types';
import InvoicesPage from './InvoicesPage';

vi.mock('../../api/buildings', () => ({ buildingsApi: { list: vi.fn() } }));
vi.mock('../../api/rooms', () => ({ roomsApi: { floors: vi.fn(), options: vi.fn() } }));
vi.mock('../../api/invoices', () => ({ invoicesApi: {
  list: vi.fn(), get: vi.fn(), roomOptions: vi.fn(), preflight: vi.fn(), preflightReady: vi.fn(), preflightIssues: vi.fn(), generate: vi.fn(), issueBulk: vi.fn(),
} }));

const buildingA = {
  id: 4, name: 'Tòa A', address: '', electricityPrice: 3500, waterPrice: 25000,
  waterBillingType: 'PER_M3' as const, invoiceDueDay: 5, description: null,
  createdAt: '2026-10-01T00:00:00Z', _count: { rooms: 3 },
};
const buildingB = {
  id: 5, name: 'Tòa B', address: '', electricityPrice: 3500, waterPrice: 25000,
  waterBillingType: 'PER_M3' as const, invoiceDueDay: 5, description: null,
  createdAt: '2026-10-01T00:00:00Z', _count: { rooms: 0 },
};
const invoice: InvoiceListRow = {
  id: 10, status: 'DRAFT', totalAmount: 3_940_000, paidAmount: 0,
  paymentCode: 'HD71-202610-1', createdAt: '2026-10-31T18:00:00Z',
  dueDate: '2026-11-04T17:00:00Z', roomName: 'P101', tenantName: null, settledAt: null,
};

function listResult(rows: InvoiceListRow[], total = rows.length): InvoiceListResult {
  return {
    rows, total, page: 1, pageSize: 10,
    summary: { draft: 1, due: 1, paid: 1, cancelled: 1, invoiced: 7_880_000, collected: 4_880_000, remaining: 3_000_000 },
  };
}

const emptyPreview: InvoicePreviewSummary = { readyCount: 0, totalAmount: 0, issueCounts: {} };
const readyPreview: InvoicePreviewSummary = { readyCount: 1, totalAmount: 3_940_000, issueCounts: {} };

beforeEach(() => {
  vi.stubGlobal('innerWidth', 375);
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query.startsWith('(max-width:'), addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => getStyle(element));
  vi.mocked(buildingsApi.list).mockResolvedValue([buildingA, buildingB]);
  vi.mocked(invoicesApi.list).mockResolvedValue(listResult([invoice]));
  vi.mocked(invoicesApi.roomOptions).mockResolvedValue([]);
  vi.mocked(roomsApi.floors).mockResolvedValue([1, 2, null]);
  vi.mocked(roomsApi.options).mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function CurrentUrl() {
  const { pathname, search } = useLocation();
  return <output data-testid="current-url">{pathname}{search}</output>;
}

function renderPage(initialEntry = '/invoices') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}><App><InvoicesPage /><CurrentUrl /></App></MemoryRouter>
    </QueryClientProvider>,
  );
}

async function selectOption(container: HTMLElement | typeof screen, label: string, option: string) {
  const root = container === screen ? screen : within(container as HTMLElement);
  fireEvent.mouseDown(root.getByRole('combobox', { name: label }));
  const matches = await screen.findAllByText(option, { selector: '.ant-select-item-option-content' });
  fireEvent.click(matches[matches.length - 1]);
}

function typeMonth(input: HTMLElement, value: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
  fireEvent.blur(input);
}

it('mở danh sách mọi tòa nhà rồi lọc theo tòa, mặc định 10 hóa đơn mỗi trang', async () => {
  const current = dayjs().format('YYYY-MM');
  const prev = dayjs(`${current}-01`).subtract(1, 'month').format('YYYY-MM');
  renderPage(`/invoices?period=${current}`);
  expect(await screen.findByRole('button', { name: /P101/ }, { timeout: 8000 })).toBeDefined();
  expect(invoicesApi.list).toHaveBeenCalledWith(expect.objectContaining({ buildingId: undefined, period: current }), expect.any(AbortSignal));

  fireEvent.click(screen.getByRole('button', { name: 'Tháng trước' }));
  await selectOption(screen, 'Tòa nhà', 'Tòa A');
  const button = await screen.findByRole('button', { name: /P101/ }, { timeout: 8000 });
  expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Phòng', 'Tổng tiền']);
  expect(button.textContent).toBe('P101');
  const totals = screen.getByRole('region', { name: 'Tổng tiền hóa đơn' });
  expect(screen.getByRole('table').compareDocumentPosition(totals) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(totals).getByText('Phải thu')).toBeDefined();
  expect(within(totals).getByText('Đã thu')).toBeDefined();
  expect(within(totals).getByText('Còn nợ')).toBeDefined();
  expect(invoicesApi.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ buildingId: 4, period: prev, page: 1, pageSize: 10 }), expect.any(AbortSignal),
  );
  expect(screen.queryByRole('button', { name: 'Xem tất cả kỳ' })).toBeNull();
});

it('gửi trạng thái, từ khóa và trang đến máy chủ', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(invoicesApi.list).mockImplementation(async ({ status, q }) => {
    if (status === 'CANCELLED') return listResult([{ ...invoice, id: 14, roomName: 'P103', status }]);
    const row = { ...invoice, id: 12, tenantName: 'Vũ Văn Thái' };
    return listResult(q ? [row] : [row, { ...invoice, id: 13, roomName: 'P102', status: 'PAID' }], 75);
  });
  renderPage('/invoices?buildingId=4&period=2026-10&page=2');

  expect(await screen.findByRole('button', { name: 'Hóa đơn phòng P101' })).toBeDefined();
  expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }), expect.any(AbortSignal));
  await selectOption(screen, 'Trạng thái hóa đơn', 'Đã hủy (1)');
  expect(await screen.findByRole('button', { name: /P103/ })).toBeDefined();
  expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'CANCELLED', page: 1 }), expect.any(AbortSignal));

  await selectOption(screen, 'Trạng thái hóa đơn', 'Tất cả (3)');
  fireEvent.change(screen.getByRole('textbox', { name: 'Tìm khách thuê' }), { target: { value: 'thai' } });
  await vi.advanceTimersByTimeAsync(300);
  await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'thai', page: 1 }), expect.any(AbortSignal)));
  expect(await screen.findByRole('button', { name: /P101/ })).toBeDefined();
  expect(screen.getByTestId('current-url').textContent).toBe('/invoices?buildingId=4&period=2026-10&status=ACTIVE&q=thai');
  expect(screen.queryByRole('button', { name: /P102/ })).toBeNull();
});

it('mở và đóng chi tiết hóa đơn ngay trên danh sách, giữ nguyên bộ lọc và trang', async () => {
  const url = '/invoices?buildingId=4&period=2026-10&status=DRAFT&q=P101&page=2';
  vi.mocked(invoicesApi.list).mockResolvedValue(listResult([invoice], 35));
  vi.mocked(invoicesApi.get).mockResolvedValue({
    ...invoice, contractId: 71, period: '2026-10', revision: 1, issuedAt: null, note: null,
    room: { id: 101, name: 'P101' }, building: { id: buildingA.id, name: buildingA.name },
    primaryTenant: null, items: [], payments: [],
  });
  renderPage(url);

  const trigger = await screen.findByRole('button', { name: 'Hóa đơn phòng P101' });
  fireEvent.click(trigger);
  await waitFor(() => expect(invoicesApi.get).toHaveBeenCalledWith(10));
  const detail = within(await screen.findByRole('dialog'));
  expect(await detail.findByText(invoice.paymentCode)).toBeDefined();
  expect(detail.getByText('Hóa đơn phòng P101')).toBeDefined();
  expect(screen.getByTestId('current-url').textContent).toBe(url);
  fireEvent.click(detail.getByRole('button', { name: 'Đóng chi tiết hóa đơn' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByTestId('current-url').textContent).toBe(url);
  expect(document.activeElement).toBe(trigger);

  // Esc cũng đóng được (hộp thoại con ẩn không được nuốt phím Esc) và trả focus về nút phòng.
  fireEvent.click(trigger);
  await screen.findByRole('dialog');
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape', keyCode: 27 });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(trigger);
  expect(screen.getByTestId('current-url').textContent).toBe(url);
  expect(invoicesApi.list).toHaveBeenCalledTimes(1);
});

it('lọc Tòa nhà → Tầng → Phòng ở server, đổi tầng xóa phòng, đổi 5/10 dòng về trang 1', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let resolveStale: (rooms: { id: number; name: string; floor: number | null; baseRent: number; maxOccupants: number }[]) => void = () => {};
  vi.mocked(roomsApi.options).mockImplementation(({ floor, q }) => {
    if (floor === 1 && q === 'p1') return new Promise((resolve) => { resolveStale = resolve; });
    if (floor === 'unset') return Promise.resolve([{ id: 108, name: 'P108', floor: null, baseRent: 1, maxOccupants: 2 }]);
    return Promise.resolve([{ id: 201, name: 'P201', floor: 2, baseRent: 1, maxOccupants: 2 }]);
  });
  vi.mocked(invoicesApi.list).mockResolvedValue(listResult([invoice], 12));
  // URL cũ dùng pageSize=25 vẫn mở được, đưa về 10.
  renderPage('/invoices?buildingId=4&period=2026-10&pageSize=25&page=3');
  await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ pageSize: 10, page: 3, floor: undefined, roomId: undefined }), expect.any(AbortSignal)));

  await selectOption(screen, 'Tầng', 'Tầng 1');
  // Gõ tìm phòng ở tầng 1, rồi đổi sang "Chưa gán tầng" khi request cũ chưa xong.
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Phòng' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Phòng' }), { target: { value: 'p1' } });
  await vi.advanceTimersByTimeAsync(300);
  await waitFor(() => expect(roomsApi.options).toHaveBeenCalledWith(expect.objectContaining({ buildingId: 4, floor: 1, q: 'p1' }), expect.any(AbortSignal)));
  const staleSignal = vi.mocked(roomsApi.options).mock.calls.at(-1)![1];
  await selectOption(screen, 'Tầng', 'Chưa gán tầng');
  expect(screen.getByTestId('current-url').textContent).toBe('/invoices?buildingId=4&period=2026-10&pageSize=25&floor=unset');
  resolveStale([{ id: 999, name: 'P1-cũ', floor: 1, baseRent: 1, maxOccupants: 2 }]);
  await selectOption(screen, 'Phòng', 'P108');
  expect(staleSignal?.aborted).toBe(true);
  expect(screen.queryByText('P1-cũ')).toBeNull();
  await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ floor: 'unset', roomId: 108, page: 1 }), expect.any(AbortSignal)));

  // Đổi tầng thì xóa phòng đã chọn.
  await selectOption(screen, 'Tầng', 'Tầng 2');
  expect(screen.getByTestId('current-url').textContent).toBe('/invoices?buildingId=4&period=2026-10&pageSize=25&floor=2');

  await selectOption(screen, 'Tầng', 'Tất cả tầng');
  await screen.findByText('Hiển thị 1–10 / 12 hóa đơn');
  fireEvent.mouseDown(document.querySelector('.ant-pagination-options [role="combobox"]')!);
  expect(screen.getAllByText(/^(5|10) \//, { selector: '.ant-select-item-option-content' }).map(({ textContent }) => textContent?.split(' ')[0])).toEqual(['5', '10']);
  fireEvent.click(screen.getByText(/^5 \//, { selector: '.ant-select-item-option-content' }));
  await waitFor(() => expect(screen.getByTestId('current-url').textContent).toBe('/invoices?buildingId=4&period=2026-10&pageSize=5'));
  expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ pageSize: 5, page: 1 }), expect.any(AbortSignal));
}, 90_000);

it('kỳ không hợp lệ về tháng hiện tại và hủy yêu cầu danh sách cũ khi đổi trạng thái', async () => {
  vi.mocked(invoicesApi.list).mockImplementation(({ status }) => status === 'ACTIVE'
    ? new Promise(() => {}) : Promise.resolve(listResult([invoice])));
  renderPage('/invoices?buildingId=4&period=all');
  await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ period: dayjs().format('YYYY-MM') }), expect.any(AbortSignal),
  ));
  typeMonth(screen.getByLabelText('Kỳ hóa đơn'), '10/2026');
  await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ period: '2026-10' }), expect.any(AbortSignal),
  ));
  const signal = vi.mocked(invoicesApi.list).mock.lastCall?.[1];
  expect(signal?.aborted).toBe(false);
  await selectOption(screen, 'Trạng thái hóa đơn', 'Nháp');
  await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: 'DRAFT' }), expect.any(AbortSignal),
  ));
  expect(await screen.findByRole('button', { name: /P101/ })).toBeDefined();
  expect(signal?.aborted).toBe(true);
});

const ref = { id: 4, name: 'Tòa A' };
const issue = (code: InvoiceIssue['code'], room: number | null, contractId: number | null = null): InvoiceIssue => ({
  code, message: `Lỗi ${code}`, building: ref, room: room ? { id: room, name: `P${room}` } : null, contractId,
});
it('gom nhóm tóm tắt preflight (tách ALREADY_EXISTS và NO_CONTRACT khỏi lỗi, gom cùng mã lỗi), mở panel thấy link khắc phục và tạo nháp', async () => {
  vi.mocked(invoicesApi.preflight).mockResolvedValue({
    ...readyPreview, issueCounts: { INVALID_ELECTRICITY_TIERS: 1, NO_CONTRACT: 1, MISSING_READING: 2, ALREADY_EXISTS: 2 },
  });
  vi.mocked(invoicesApi.preflightIssues).mockImplementation(async (_, code) => ({
    total: 2, rows: [issue(code, 105, 46), issue(code, 106, 47)],
  }));
  vi.mocked(invoicesApi.generate).mockResolvedValue({ created: 1, issueCounts: { MISSING_READING: 1, ALREADY_EXISTS: 1 } });
  renderPage('/invoices?buildingId=4&period=2026-10');
  fireEvent.click(screen.getByRole('button', { name: /Tạo hóa đơn/ }));

  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('Tạo hóa đơn')).toBeDefined();
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenCalledWith({ scope: 'BUILDING', buildingId: 4, period: '2026-10' }, expect.any(AbortSignal)));

  expect(await dialog.findByText(/1 phòng sẵn sàng · tổng dự kiến/)).toBeDefined();
  expect(dialog.getByText('Phòng trống (chưa cho thuê)')).toBeDefined();
  expect(dialog.getByText('Cần xử lý trước khi tạo hóa đơn')).toBeDefined();
  expect(invoicesApi.preflightIssues).not.toHaveBeenCalled();

  fireEvent.click(dialog.getByText('Chưa ghi số điện, nước tháng này'));
  // 1 link sửa cả nhóm trên tiêu đề + 1 link cho mỗi phòng trong bảng.
  await waitFor(() => expect(dialog.getAllByRole('link', { name: 'Ghi số điện nước' })).toHaveLength(3), { timeout: 6000 });
  const readingLinks = dialog.getAllByRole('link', { name: 'Ghi số điện nước' });
  expect(readingLinks[0].getAttribute('href')).toBe('/meter-readings?buildingId=4&period=2026-10');
  expect(invoicesApi.preflightIssues).toHaveBeenCalledWith(
    { scope: 'BUILDING', buildingId: 4, period: '2026-10' }, 'MISSING_READING', 1, expect.any(AbortSignal),
  );

  fireEvent.click(dialog.getByText('Đã có hóa đơn tháng này'));
  const invoiceLinks = await dialog.findAllByRole('link', { name: 'Xem hóa đơn' }, { timeout: 6000 });
  expect(invoiceLinks[0].getAttribute('href')).toBe('/invoices?buildingId=4&period=2026-10');

  fireEvent.click(dialog.getByRole('button', { name: 'Tạo 1 hóa đơn nháp' }));
  await waitFor(() => expect(vi.mocked(invoicesApi.generate).mock.calls[0]?.[0]).toEqual({ scope: 'BUILDING', buildingId: 4, period: '2026-10' }));
  expect(await dialog.findByText('Đã tạo 1 hóa đơn nháp · Bỏ qua 2 mục', {}, { timeout: 6000 })).toBeDefined();
  expect(dialog.getByText('Đã có hóa đơn tháng này · 1')).toBeDefined();
}, 35_000);

it('suy ra đúng 4 phạm vi (ALL_BUILDINGS, BUILDING, ROOM, ROOMS), khóa ô Phòng khi chưa chọn tòa, đổi tòa xóa phòng đã chọn', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(invoicesApi.preflight).mockResolvedValue(emptyPreview);
  vi.mocked(invoicesApi.roomOptions).mockImplementation(async (buildingId, query) =>
    buildingId === 4 ? [101, 102, 103].map((id) => ({ id, name: `P${id}` })).filter(({ name }) => name.includes(query)) : [],
  );

  renderPage('/invoices?period=2026-10');
  fireEvent.click(screen.getByRole('button', { name: /Tạo hóa đơn/ }));
  const dialogEl = await screen.findByRole('dialog');
  const dialog = within(dialogEl);

  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'ALL_BUILDINGS', period: '2026-10' }, expect.any(AbortSignal)));
  const roomSelect = dialog.getByRole<HTMLInputElement>('combobox', { name: 'Phòng' });
  expect(roomSelect.disabled).toBe(true);
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Tạo hóa đơn nháp' }).disabled).toBe(true);

  await selectOption(dialogEl, 'Tòa nhà', 'Tòa A');
  await vi.advanceTimersByTimeAsync(450);
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'BUILDING', buildingId: 4, period: '2026-10' }, expect.any(AbortSignal)));
  expect(dialog.getByRole<HTMLInputElement>('combobox', { name: 'Phòng' }).disabled).toBe(false);
  expect(invoicesApi.roomOptions).toHaveBeenCalledWith(4, '', expect.any(AbortSignal));

  await selectOption(dialogEl, 'Phòng', 'P101');
  await vi.advanceTimersByTimeAsync(450);
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'ROOM', roomId: 101, period: '2026-10' }, expect.any(AbortSignal)));

  await selectOption(dialogEl, 'Phòng', 'P102');
  await vi.advanceTimersByTimeAsync(450);
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'ROOMS', roomIds: [101, 102], period: '2026-10' }, expect.any(AbortSignal)));

  await selectOption(dialogEl, 'Tòa nhà', 'Tòa B');
  await vi.advanceTimersByTimeAsync(450);
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'BUILDING', buildingId: 5, period: '2026-10' }, expect.any(AbortSignal)));
  expect(dialog.queryByText('P101')).toBeNull();
}, 35_000);

it('debounce 400ms: chọn nhanh 3 phòng liên tiếp chỉ gọi preflight 1 lần cho lựa chọn cuối', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(invoicesApi.preflight).mockResolvedValue(readyPreview);
  vi.mocked(invoicesApi.roomOptions).mockResolvedValue([101, 102, 103].map((id) => ({ id, name: `P${id}` })));

  renderPage('/invoices?buildingId=4&period=2026-10');
  fireEvent.click(screen.getByRole('button', { name: /Tạo hóa đơn/ }));
  const dialogEl = await screen.findByRole('dialog');
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenCalledTimes(1));

  await selectOption(dialogEl, 'Phòng', 'P101');
  await selectOption(dialogEl, 'Phòng', 'P102');
  await selectOption(dialogEl, 'Phòng', 'P103');

  expect(invoicesApi.preflight).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(450);
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenCalledTimes(2));
  expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'ROOMS', roomIds: [101, 102, 103], period: '2026-10' }, expect.any(AbortSignal));
});

it('đủ 4 nhãn nút chính và ô kỳ đọc tên "Kỳ hóa đơn" (WCAG 2.5.3)', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const pending: Array<(result: InvoicePreviewSummary) => void> = [];
  vi.mocked(invoicesApi.preflight).mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));

  renderPage();
  const current = dayjs().format('YYYY-MM');
  fireEvent.click(screen.getByRole('button', { name: /Tạo hóa đơn/ }));
  const dialog = within(await screen.findByRole('dialog'));

  const periodInput = dialog.getByLabelText('Kỳ hóa đơn');
  expect(periodInput).toBeDefined();

  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'ALL_BUILDINGS', period: current }, expect.any(AbortSignal)));
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Đang kiểm tra…' }).disabled).toBe(true);

  pending[0](readyPreview);
  expect((await dialog.findByRole<HTMLButtonElement>('button', { name: 'Tạo 1 hóa đơn nháp' })).disabled).toBe(false);

  typeMonth(periodInput, '09/2026');
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Tạo 1 hóa đơn nháp' }).disabled).toBe(true);
  await vi.advanceTimersByTimeAsync(450);
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'ALL_BUILDINGS', period: '2026-09' }, expect.any(AbortSignal)));
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Đang kiểm tra…' }).disabled).toBe(true);

  pending[1](emptyPreview);
  expect((await dialog.findByRole<HTMLButtonElement>('button', { name: 'Tạo hóa đơn nháp' })).disabled).toBe(true);
});

it('sau khi tạo thành công ở kỳ và tòa khác, trang đồng bộ gọi lại invoicesApi.list đúng kỳ và tòa của modal', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(invoicesApi.preflight).mockResolvedValue(readyPreview);
  vi.mocked(invoicesApi.generate).mockResolvedValue({ created: 1, issueCounts: {} });

  renderPage('/invoices?period=2026-10');
  fireEvent.click(screen.getByRole('button', { name: /Tạo hóa đơn/ }));
  const dialogEl = await screen.findByRole('dialog');
  const dialog = within(dialogEl);

  typeMonth(dialog.getByLabelText('Kỳ hóa đơn'), '09/2026');
  await selectOption(dialogEl, 'Tòa nhà', 'Tòa A');
  await vi.advanceTimersByTimeAsync(450);
  await waitFor(() => expect(invoicesApi.preflight).toHaveBeenLastCalledWith({ scope: 'BUILDING', buildingId: 4, period: '2026-09' }, expect.any(AbortSignal)));

  fireEvent.click(await dialog.findByRole('button', { name: 'Tạo 1 hóa đơn nháp' }));
  await waitFor(() => expect(invoicesApi.list).toHaveBeenCalledWith(expect.objectContaining({ buildingId: 4, period: '2026-09' }), expect.any(AbortSignal)));
});

it('hiển thị thông báo lỗi từ API tạo hóa đơn và giữ hộp thoại để thử lại', async () => {
  const error = 'Tòa A chưa thiết lập biểu giá điện';
  vi.mocked(invoicesApi.preflight).mockResolvedValue(readyPreview);
  vi.mocked(invoicesApi.generate).mockRejectedValue({
    isAxiosError: true, response: { status: 400, data: { message: error } },
  });
  renderPage('/invoices?buildingId=4&period=2026-10');
  fireEvent.click(screen.getByRole('button', { name: /Tạo hóa đơn/ }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(await dialog.findByRole('button', { name: 'Tạo 1 hóa đơn nháp' }));

  expect(await screen.findByText(error)).toBeDefined();
  expect(screen.getByRole('dialog')).toBeDefined();
});

it('hiển thị Đã thu / Còn nợ cho hóa đơn đã phát hành, không hiển thị cho nháp', async () => {
  vi.mocked(invoicesApi.list).mockResolvedValue(listResult([
    invoice,
    { ...invoice, id: 11, roomName: 'P102', status: 'PARTIAL', paidAmount: 940_000 },
    { ...invoice, id: 12, roomName: 'P103', status: 'PAID', paidAmount: 3_940_000, settledAt: '2026-11-03T17:00:00Z' },
  ]));
  renderPage('/invoices?buildingId=4&period=2026-10');
  await screen.findByRole('button', { name: /P102/ });
  const table = within(screen.getByRole('table'));
  expect(table.getByText('Thu đủ 04/11/2026')).toBeDefined();
  expect(table.getByText(/^Đã thu 940.000/)).toBeDefined();
  expect(table.getByText(/^Còn nợ 3.000.000/)).toBeDefined();
});

it('tiếp tục đúng đợt phát hành khi một lô lỗi', async () => {
  vi.mocked(invoicesApi.issueBulk)
    .mockResolvedValueOnce({ issued: 1, total: 2, done: false })
    .mockRejectedValueOnce(new Error('Lỗi kết nối'))
    .mockResolvedValueOnce({ issued: 2, total: 2, done: true });
  renderPage('/invoices?buildingId=4&period=2026-10');
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Phát hành tất cả nháp (1)' }, { timeout: 10_000 });
  fireEvent.click(button);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/1 hóa đơn nháp của Tòa A.*tháng 10\/2026/)).toBeDefined();
  fireEvent.click(dialog.getByRole('button', { name: 'Phát hành' }));
  expect(await screen.findByText(/Đã phát hành 1\/2/)).toBeDefined();
  fireEvent.click(await screen.findByRole('button', { name: 'Thử lại lô lỗi' }));
  expect(await screen.findByText('Đã phát hành 2 hóa đơn')).toBeDefined();
  const first = vi.mocked(invoicesApi.issueBulk).mock.calls[0][0];
  expect(first).toMatchObject({ buildingId: 4, period: '2026-10', runId: expect.any(String) });
  expect(invoicesApi.issueBulk).toHaveBeenNthCalledWith(3, first);
});
