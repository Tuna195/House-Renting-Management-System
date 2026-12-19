// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoicesApi } from '../../api/invoices';
import { InvoiceStatusTag } from '../../components/InvoiceStatusTag';
import type { InvoiceDetail } from '../../types';
import { formatVND } from '../../utils/format';
import InvoiceDetailPage from './InvoiceDetailPage';
import { isInvoiceOverdue } from './invoiceDates';

vi.mock('../../api/invoices', () => ({
  invoicesApi: { get: vi.fn(), issue: vi.fn(), cancel: vi.fn(), updateDraft: vi.fn(), recordPayment: vi.fn() },
}));

const moneyText = (amount: number) => formatVND(amount).replace(/\s/g, ' ');

const p101: InvoiceDetail = {
  id: 11, contractId: 71, period: '2026-10', revision: 1, status: 'DRAFT', totalAmount: 3940000, paidAmount: 0,
  dueDate: '2026-11-04T17:00:00.000Z', issuedAt: null, paymentCode: 'HD71202610', note: null,
  room: { id: 1, name: 'P101' }, building: { id: 2, name: 'Nhà demo' },
  primaryTenant: { id: 3, fullName: 'Nguyễn An' }, payments: [],
  items: [
    { id: 1, type: 'RENT', description: 'Tiền phòng theo ngày', quantity: 0.516129, unitPrice: 6490625, amount: 3350000 },
    { id: 2, type: 'ELECTRICITY', description: 'Điện theo bậc (130 kWh)', quantity: 1, unitPrice: 315000, amount: 315000 },
    { id: 3, type: 'WATER', description: 'Nước 5 m³', quantity: 5, unitPrice: 25000, amount: 125000 },
    { id: 4, type: 'SERVICE', description: 'Internet', quantity: 1, unitPrice: 150000, amount: 150000 },
  ],
};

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
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

function renderPage(invoice: InvoiceDetail) {
  vi.mocked(invoicesApi.get).mockResolvedValue(invoice);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/invoices/11']}>
        <App><Routes><Route path="/invoices/:id" element={<InvoiceDetailPage />} /></Routes></App>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return screen.findByText(`Hóa đơn phòng ${invoice.room.name}`);
}

const toolbarButtons = () => {
  const toolbar = screen.queryByRole('toolbar');
  return toolbar ? within(toolbar).getAllByRole('button').map(({ textContent }) => textContent) : [];
};
const unpaid: InvoiceDetail = { ...p101, status: 'UNPAID', issuedAt: '2026-11-01T02:00:00.000Z' };

it('chi tiết P101 hiển thị bốn khoản và tổng trả từ API trong bảng gọn 375 px', async () => {
  await renderPage(p101);
  const total = screen.getAllByText(moneyText(3940000)).find((element) => element.closest('tfoot'));
  expect(total).toBeDefined();
  expect(screen.getByRole('link', { name: /Danh sách hóa đơn/ }).getAttribute('href')).toBe('/invoices?buildingId=2&period=2026-10');
  expect(screen.getByText('Nguyễn An')).toBeDefined();
  expect(screen.getByText('05/11/2026')).toBeDefined();
  expect(screen.getByRole('heading', { level: 1, name: 'Hóa đơn phòng P101' })).toBeDefined();
  expect(screen.getByText('Mã thanh toán')).toBeDefined();
  expect(screen.getByText(p101.paymentCode).closest('code')).not.toBeNull();
  expect(screen.getByRole('button', { name: /copy/i })).toBeDefined();
  expect(screen.getByText('Phiên bản')).toBeDefined();
  expect(screen.getByText('Lần 1')).toBeDefined();
  expect(screen.getByText('Nháp')).toBeDefined();
  expect(screen.queryByText('Quá hạn')).toBeNull();
  expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Khoản', 'Thành tiền']);
  expect(screen.queryByText('Lịch sử thanh toán')).toBeNull();
  expect(screen.getByText(`5 × ${moneyText(25000)}`)).toBeDefined();
  expect(screen.queryByText(`1 × ${moneyText(315000)}`)).toBeNull();
  expect(screen.queryByText(/0,5161 ×/)).toBeNull();
  for (const item of p101.items) {
    expect(screen.getByText(item.description)).toBeDefined();
    expect(screen.getAllByText(moneyText(item.amount)).length).toBeGreaterThan(0);
  }
});

it('chỉ gắn quá hạn cho hóa đơn còn công nợ và dùng ngày Việt Nam', () => {
  expect(isInvoiceOverdue(p101.dueDate, new Date('2026-11-05T16:59:59.999Z'))).toBe(false);
  expect(isInvoiceOverdue(p101.dueDate, new Date('2026-11-05T17:00:00.000Z'))).toBe(true);
  const { rerender } = render(<InvoiceStatusTag status="PARTIAL" overdue />);
  expect(screen.getByText('Quá hạn')).toBeDefined();
  rerender(<InvoiceStatusTag status="PAID" overdue />);
  expect(screen.queryByText('Quá hạn')).toBeNull();
});

it.each([
  [p101, ['Phát hành hóa đơn', 'Chỉnh sửa nháp', 'Hủy hóa đơn']],
  [unpaid, ['Ghi nhận thanh toán', 'Hủy hóa đơn']],
  [{ ...unpaid, status: 'PARTIAL' as const, paidAmount: 1000000 }, ['Ghi nhận thanh toán']],
  [{ ...unpaid, status: 'PAID' as const, paidAmount: 3940000 }, []],
  [{ ...unpaid, status: 'CANCELLED' as const }, []],
])('thao tác theo trạng thái $status', async (invoice, buttons) => {
  await renderPage(invoice);
  expect(toolbarButtons()).toEqual(buttons);
});

it('phát hành nháp sau khi xác nhận', async () => {
  vi.mocked(invoicesApi.issue).mockResolvedValue(unpaid);
  await renderPage(p101);
  fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Phát hành hóa đơn' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Phát hành' }));
  await waitFor(() => expect(invoicesApi.issue).toHaveBeenCalledWith(11));
  expect(await screen.findByText('Đã phát hành hóa đơn')).toBeDefined();
});

it('hủy hóa đơn chưa thu sau khi xác nhận', async () => {
  vi.mocked(invoicesApi.cancel).mockResolvedValue({ ...unpaid, status: 'CANCELLED' });
  await renderPage(unpaid);
  fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Hủy hóa đơn' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/không thể khôi phục.*tạo hóa đơn phiên bản mới cho kỳ này/)).toBeDefined();
  fireEvent.click(dialog.getByRole('button', { name: 'Hủy hóa đơn' }));
  await waitFor(() => expect(invoicesApi.cancel).toHaveBeenCalledWith(11));
});

it('ghi nhận thanh toán mặc định số còn lại và hiển thị lịch sử, tóm tắt tiền', async () => {
  const partial: InvoiceDetail = {
    ...unpaid, status: 'PARTIAL', paidAmount: 940000,
    payments: [{ id: 5, amount: 940000, method: 'BANK_TRANSFER', paidAt: '2026-11-02T03:00:00.000Z', note: 'Chuyển khoản lần 1' }],
  };
  vi.mocked(invoicesApi.recordPayment).mockResolvedValue({ ...partial, status: 'PAID', paidAmount: 3940000 });
  await renderPage(partial);
  expect(screen.getByText('Lịch sử thanh toán')).toBeDefined();
  expect(screen.getByText('Chuyển khoản lần 1')).toBeDefined();
  expect(screen.getByText(/02\/11\/2026/).textContent).toContain('10:00');
  const remaining = screen.getByText('Còn lại').closest('.ant-statistic');
  expect(remaining?.textContent?.replace(/\s/g, ' ')).toContain(moneyText(3000000));
  expect(remaining?.classList.contains('invoice-summary-due')).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận thanh toán' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Ghi nhận thanh toán' }));
  expect(dialog.getByRole<HTMLInputElement>('spinbutton').value).toBe('3.000.000');
  fireEvent.click(dialog.getByRole('radio', { name: 'Chuyển khoản' }));
  fireEvent.change(dialog.getByPlaceholderText('VD: Thu tại phòng'), { target: { value: ' Lần 2 ' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Ghi nhận' }));
  await waitFor(() => expect(invoicesApi.recordPayment).toHaveBeenCalledWith(11, {
    amount: 3000000, method: 'BANK_TRANSFER', paidAt: expect.any(String), note: 'Lần 2',
  }));
});

it('sửa nháp: thêm giảm trừ, tổng dự kiến cập nhật, chặn tổng âm, gửi khoản có dấu đúng', async () => {
  vi.mocked(invoicesApi.updateDraft).mockResolvedValue(p101);
  await renderPage(p101);
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa nháp' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Chỉnh sửa hóa đơn nháp' }));
  const save = dialog.getByRole<HTMLButtonElement>('button', { name: 'Lưu thay đổi' });

  fireEvent.click(dialog.getByRole('button', { name: 'Xóa khoản Internet' }));
  fireEvent.click(dialog.getByRole('button', { name: /Thêm giảm trừ/ }));
  fireEvent.change(dialog.getByLabelText('Mô tả khoản'), { target: { value: 'Giảm tháng đầu' } });
  const money = dialog.getByLabelText('Số tiền khoản');
  fireEvent.change(money, { target: { value: '5000000' } });
  await waitFor(() => expect(save.disabled).toBe(true));
  expect(dialog.getByText('Tổng tiền không được âm. Giảm bớt khoản giảm trừ.')).toBeDefined();

  fireEvent.change(money, { target: { value: '90000' } });
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(dialog.getByText(moneyText(3700000))).toBeDefined();
  fireEvent.click(save);
  await waitFor(() => expect(invoicesApi.updateDraft).toHaveBeenCalledWith(11, {
    items: [
      ...p101.items.slice(0, 3).map(({ id: _id, ...item }) => item),
      { type: 'DISCOUNT', description: 'Giảm tháng đầu', quantity: 1, unitPrice: -90000, amount: -90000 },
    ],
    dueDate: '2026-11-05T00:00:00+07:00',
    note: null,
  }));
});

it('không yêu cầu chuyển khoản trên bản in hóa đơn đã hủy', async () => {
  vi.stubGlobal('print', vi.fn());
  renderPage({ ...p101, status: 'CANCELLED' });
  fireEvent.click(await screen.findByRole('button', { name: /In .*Lưu PDF/ }));
  const sheet = screen.getByRole('region', { name: 'Phiếu báo tiền phòng' });
  expect(sheet.parentElement).toBe(document.body);
  expect(sheet.textContent).not.toContain('Nội dung chuyển khoản');
  expect(window.print).toHaveBeenCalledOnce();
});

it('T6: hiển thị khối QR VietQR (demo) và thông báo khách đã báo chuyển khoản trên trang chủ nhà', async () => {
  await renderPage({
    ...unpaid,
    integrity: { status: 'VALID', mismatches: [] },
    qr: {
      payload: '00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA5303704540739400005802VN62140810HD712026106304ABCD',
      bankBin: '970436',
      bankName: 'Vietcombank',
      accountNo: '0123456789',
      accountName: 'NGUYEN VAN CHU',
      amount: 3940000,
      asOf: '2026-12-19T03:15:00.000Z',
      demo: true,
    },
    qrUnavailableReason: null,
    transferReports: [
      { id: 1, amount: 3940000, transferredAt: '2026-12-19T03:00:00.000Z', note: 'VCB', createdAt: '2026-12-19T03:01:00.000Z' },
    ],
  });

  expect(screen.getByText('Bản demo — chỉ dùng tài khoản được phép kiểm thử')).toBeDefined();
  expect(screen.getByText('Vietcombank')).toBeDefined();
  expect(screen.getByText('0123456789')).toBeDefined();
  expect(screen.getByText(/Tính đến 10:15 19\/12\/2026/)).toBeDefined();
  expect(screen.getByText(/Khách đã gửi 1 báo cáo chuyển khoản/)).toBeDefined();
  expect(document.querySelector('.invoice-qr-code-box svg')).not.toBeNull();
});

it('T15: ghi nhận VietQR chuyển dư bắt buộc nhập ghi chú và chi tiết hóa đơn hiện Đã trả dư', async () => {
  vi.mocked(invoicesApi.recordPayment).mockResolvedValue({ ...unpaid, status: 'PAID', paidAmount: 4000000 });
  await renderPage({ ...unpaid, status: 'PAID', paidAmount: 4000000 });
  expect(screen.getByText(new RegExp(`Đã trả dư ${moneyText(60000)}`))).toBeDefined();

  cleanup();
  await renderPage(unpaid);
  fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận thanh toán' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Ghi nhận thanh toán' }));

  fireEvent.click(dialog.getByRole('radio', { name: 'VietQR' }));
  const amountInput = dialog.getByRole<HTMLInputElement>('spinbutton');
  fireEvent.change(amountInput, { target: { value: '4000000' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Ghi nhận' }));

  expect(await dialog.findByText('Vui lòng nhập ghi chú xử lý khoản tiền thừa')).toBeDefined();
  expect(invoicesApi.recordPayment).not.toHaveBeenCalled();

  fireEvent.change(dialog.getByPlaceholderText(/Dư 50.000đ/), { target: { value: 'Dư 60.000đ, hoàn mặt' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Ghi nhận' }));

  await waitFor(() => expect(invoicesApi.recordPayment).toHaveBeenCalledWith(11, {
    amount: 4000000,
    method: 'VIETQR',
    paidAt: expect.any(String),
    note: 'Dư 60.000đ, hoàn mặt',
  }));
});
