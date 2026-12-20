// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { portalApi } from '../../api/portal';
import TenantHomePage from '../../pages/TenantHomePage';
import type { PortalInvoiceDetail, PortalInvoiceSummary, PortalMeResponse } from '../../types';
import { formatVND } from '../../utils/format';
import PortalContractPage from './PortalContractPage';
import PortalInvoiceDetailPage from './PortalInvoiceDetailPage';
import PortalInvoicesPage from './PortalInvoicesPage';

vi.mock('../../api/portal', () => ({
  portalApi: {
    getMe: vi.fn(),
    listInvoices: vi.fn(),
    getInvoice: vi.fn(),
    listMaintenance: vi.fn(),
    reportTransfer: vi.fn(),
  },
}));

vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 23, fullName: 'Nguyễn Văn A', email: 'khach@example.com', role: 'TENANT' },
  }),
}));

const moneyText = (amount: number) => formatVND(amount).replace(/\s/g, ' ');

const mockMe: PortalMeResponse = {
  user: { id: 23, fullName: 'Nguyễn Văn A', email: 'khach@example.com', phone: '0901234567' },
  contract: {
    id: 11,
    roomId: 4,
    startDate: '2026-10-01T00:00:00.000Z',
    endDate: null,
    rentPrice: 3500000,
    deposit: 3500000,
    status: 'ACTIVE',
    room: {
      id: 4,
      name: 'P101',
      floor: 1,
      area: 22,
      maxOccupants: 2,
      building: { id: 1, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Đại Cồ Việt' },
    },
    tenants: [
      {
        tenantId: 7,
        isPrimary: true,
        tenant: { id: 7, fullName: 'Nguyễn Văn A', phone: '0901234567', email: 'khach@example.com' },
      },
      {
        tenantId: 8,
        isPrimary: false,
        tenant: { id: 8, fullName: 'Trần Văn B', phone: '0907654321', email: null },
      },
    ],
    services: [
      {
        serviceId: 3,
        quantity: 2,
        service: { id: 3, name: 'Gửi xe máy', price: 100000, unit: 'PER_QUANTITY', isActive: true },
      },
    ],
  },
};

const mockInvoices: PortalInvoiceSummary[] = [
  {
    id: 21,
    contractId: 11,
    period: '2026-11',
    revision: 1,
    status: 'UNPAID',
    totalAmount: 3940000,
    paidAmount: 0,
    dueDate: '2099-12-05T00:00:00.000Z',
    issuedAt: '2026-12-01T00:00:00.000Z',
    paymentCode: 'HD11202611',
    building: { id: 1, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Đại Cồ Việt' },
    room: { id: 4, name: 'P101' },
  },
  {
    id: 20,
    contractId: 11,
    period: '2026-10',
    revision: 2,
    status: 'PAID',
    totalAmount: 3800000,
    paidAmount: 3800000,
    dueDate: '2026-11-05T00:00:00.000Z',
    issuedAt: '2026-11-01T00:00:00.000Z',
    paymentCode: 'HD11202610',
    building: { id: 1, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Đại Cồ Việt' },
    room: { id: 4, name: 'P101' },
  },
];

const mockInvoiceDetail: PortalInvoiceDetail = {
  ...mockInvoices[0],
  note: null,
  items: [
    { id: 1, type: 'RENT', description: 'Tiền phòng tháng 11', quantity: 1, unitPrice: 3500000, amount: 3500000 },
    { id: 2, type: 'WATER', description: 'Nước 5 m³', quantity: 5, unitPrice: 25000, amount: 125000 },
    { id: 3, type: 'ELECTRICITY', description: 'Điện theo bậc', quantity: 1, unitPrice: 315000, amount: 315000 },
  ],
  payments: [],
};

function renderWithClient(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <App>
        <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
      </App>
    </QueryClientProvider>,
  );
  return { ...utils, client };
}

beforeEach(() => {
  vi.stubGlobal('innerWidth', 375);
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.startsWith('(max-width:'),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => getStyle(element));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('TenantHomePage hiển thị phòng đang thuê, hóa đơn gần nhất và lối tắt', async () => {
  vi.mocked(portalApi.getMe).mockResolvedValue(mockMe);
  vi.mocked(portalApi.listInvoices).mockResolvedValue(mockInvoices);
  vi.mocked(portalApi.getInvoice).mockResolvedValue(mockInvoiceDetail);
  vi.mocked(portalApi.listMaintenance).mockResolvedValue([]);

  renderWithClient(<TenantHomePage />);

  expect(await screen.findByText(/Phòng P101 · Nhà trọ Bách Khoa/)).toBeDefined();
  expect(await screen.findByText(moneyText(3940000))).toBeDefined();
  expect(screen.getByText('Chưa thanh toán')).toBeDefined();
  expect(screen.getByRole('link', { name: /Báo sự cố/i }).getAttribute('href')).toBe('/portal/maintenance');
  expect(await screen.findByText('Không có sự cố nào đang mở.')).toBeDefined();
  expect(screen.getByText('Tiền phòng')).toBeDefined();
});

it('PortalInvoicesPage hiển thị danh sách hóa đơn và lọc theo trạng thái', async () => {
  vi.mocked(portalApi.listInvoices).mockResolvedValue(mockInvoices);
  const user = userEvent.setup();

  renderWithClient(<PortalInvoicesPage />);

  expect(await screen.findByText('Tháng 11/2026')).toBeDefined();
  expect(screen.getByText('Tháng 10/2026 · Lần 2')).toBeDefined();

  await user.click(screen.getByText('Đã đóng'));
  expect(screen.queryByText('Tháng 11/2026')).toBeNull();
  expect(screen.getByText('Tháng 10/2026 · Lần 2')).toBeDefined();
});

it('PortalInvoiceDetailPage dùng InvoiceItemsTable bản gọn trên 375px và vẽ QR VietQR demo', async () => {
  vi.mocked(portalApi.getInvoice).mockResolvedValue({
    ...mockInvoiceDetail,
    integrity: { status: 'VALID', mismatches: [] },
    qr: {
      payload: '00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA5303704540739400005802VN62140810HD112026116304ABCD',
      bankBin: '970436',
      bankName: 'Vietcombank',
      accountNo: '0123456789',
      accountName: 'NGUYEN VAN CHU',
      amount: 3940000,
      asOf: '2026-12-19T03:15:00.000Z',
      demo: true,
    },
    qrUnavailableReason: null,
  });

  renderWithClient(
    <Routes>
      <Route path="/portal/invoices/:id" element={<PortalInvoiceDetailPage />} />
    </Routes>,
    ['/portal/invoices/21'],
  );

  expect(await screen.findByText('Hóa đơn Tháng 11/2026')).toBeDefined();
  expect(screen.getByText('Phiên bản')).toBeDefined();
  expect(screen.getByText('Lần 1')).toBeDefined();
  expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Khoản', 'Thành tiền']);
  expect(screen.getByText(`5 × ${moneyText(25000)}`)).toBeDefined();
  expect(screen.getByText('Bản demo — chỉ dùng tài khoản được phép kiểm thử')).toBeDefined();
  expect(screen.getByText('Vietcombank')).toBeDefined();
  expect(screen.getByText('0123456789')).toBeDefined();
  expect(screen.getByText(/Tính đến 10:15 19\/12\/2026/)).toBeDefined();
  expect(document.querySelector('.invoice-qr-code-box svg')).not.toBeNull();
});

it('PortalInvoiceDetailPage hiện lý do khi qr=null, ẩn QR khi TAMPERED, và cập nhật QR khi tải lại (ca 6)', async () => {
  vi.mocked(portalApi.getInvoice).mockResolvedValueOnce({
    ...mockInvoiceDetail,
    qr: null,
    qrUnavailableReason: 'NO_BANK_ACCOUNT',
  });
  const { client } = renderWithClient(
    <Routes>
      <Route path="/portal/invoices/:id" element={<PortalInvoiceDetailPage />} />
    </Routes>,
    ['/portal/invoices/21'],
  );

  expect(await screen.findByText(/Hóa đơn chưa có thông tin tài khoản nhận tiền/)).toBeDefined();
  expect(document.querySelector('.invoice-qr-code-box svg')).toBeNull();

  // Ca 6: chủ nhà vừa ghi nhận thanh toán thành PAID → tải lại dữ liệu QR biến mất.
  vi.mocked(portalApi.getInvoice).mockResolvedValueOnce({
    ...mockInvoiceDetail,
    status: 'PAID',
    paidAmount: 3940000,
    qr: null,
    qrUnavailableReason: 'INVOICE_NOT_PAYABLE',
  });
  await client.invalidateQueries({ queryKey: ['portal', 'invoices'] });
  expect(await screen.findByText('Hóa đơn này đã được thanh toán đủ.')).toBeDefined();

  // Hóa đơn bị sửa dữ liệu (TAMPERED): ẩn mã QR và nút báo chuyển khoản.
  vi.mocked(portalApi.getInvoice).mockResolvedValueOnce({
    ...mockInvoiceDetail,
    integrity: { status: 'TAMPERED', mismatches: ['tổng tiền'] },
    qr: null,
    qrUnavailableReason: 'INTEGRITY_TAMPERED',
  });
  await client.invalidateQueries({ queryKey: ['portal', 'invoices'] });
  expect(await screen.findByText('Không hiển thị mã QR thanh toán')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Tôi đã chuyển khoản' })).toBeNull();
});

it('T13: khách bấm "Tôi đã chuyển khoản" và gửi báo cáo thành công', async () => {
  vi.mocked(portalApi.getInvoice).mockResolvedValue({
    ...mockInvoiceDetail,
    qr: null,
    qrUnavailableReason: 'NO_BANK_ACCOUNT',
  });
  vi.mocked(portalApi.reportTransfer).mockResolvedValue({
    reported: true,
    invoiceId: 21,
    amount: 3940000,
    transferredAt: '2026-12-19T03:00:00.000Z',
    note: 'Đã chuyển VCB',
  });

  renderWithClient(
    <Routes>
      <Route path="/portal/invoices/:id" element={<PortalInvoiceDetailPage />} />
    </Routes>,
    ['/portal/invoices/21'],
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Tôi đã chuyển khoản' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Báo đã chuyển khoản' }));
  fireEvent.change(dialog.getByPlaceholderText('VD: Chuyển từ Vietcombank'), { target: { value: 'Đã chuyển VCB' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Gửi báo cáo' }));

  await waitFor(() => expect(portalApi.reportTransfer).toHaveBeenCalledWith(21, {
    amount: 3940000,
    transferredAt: expect.any(String),
    note: 'Đã chuyển VCB',
  }));
});

it('PortalContractPage hiển thị chi tiết hợp đồng, người ở cùng và dịch vụ', async () => {
  vi.mocked(portalApi.getMe).mockResolvedValue(mockMe);

  renderWithClient(<PortalContractPage />);

  expect(await screen.findByText('Phòng P101')).toBeDefined();
  expect(screen.getByText('Nguyễn Văn A')).toBeDefined();
  expect(screen.getByText('Người đại diện')).toBeDefined();
  expect(screen.getByText('Trần Văn B')).toBeDefined();
  expect(screen.getByText('Gửi xe máy')).toBeDefined();
  expect(screen.getByText('Số lượng: 2')).toBeDefined();
});
