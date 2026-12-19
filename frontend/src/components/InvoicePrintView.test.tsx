// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoicesApi } from '../api/invoices';
import { portalApi } from '../api/portal';
import InvoiceDetailPage from '../features/invoices/InvoiceDetailPage';
import PortalInvoiceDetailPage from '../features/portal/PortalInvoiceDetailPage';
import type { InvoiceDetail, PortalInvoiceDetail } from '../types';
import { formatVND } from '../utils/format';
import { InvoicePrintView } from './InvoicePrintView';

vi.mock('../api/invoices', () => ({ invoicesApi: { get: vi.fn() } }));
vi.mock('../api/portal', () => ({ portalApi: { getInvoice: vi.fn() } }));

const moneyText = (amount: number) => formatVND(amount).replace(/\s/g, ' ');

const sampleLandlordInvoice: InvoiceDetail = {
  revision: 1,
  id: 15,
  contractId: 71,
  period: '2026-11',
  status: 'PARTIAL',
  totalAmount: 3940000,
  paidAmount: 1000000,
  dueDate: '2026-12-04T17:00:00.000Z',
  issuedAt: '2026-12-01T00:00:00.000Z',
  paymentCode: 'HD71202611',
  note: 'Đóng trước ngày 05 hàng tháng',
  building: { id: 2, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Tạ Quang Bửu, Hà Nội' },
  room: { id: 1, name: 'P101' },
  primaryTenant: { id: 3, fullName: 'Trần Thị Thuê' },
  payments: [],
  items: [
    { id: 1, type: 'RENT', description: 'Tiền phòng tháng 11', quantity: 1, unitPrice: 3350000, amount: 3350000 },
    { id: 2, type: 'ELECTRICITY', description: 'Điện 130 kWh', quantity: 1, unitPrice: 315000, amount: 315000 },
    { id: 3, type: 'WATER', description: 'Nước 5 m³', quantity: 5, unitPrice: 25000, amount: 125000 },
    { id: 4, type: 'SERVICE', description: 'Internet', quantity: 1, unitPrice: 150000, amount: 150000 },
  ],
};

const sampleTenantInvoice: PortalInvoiceDetail = {
  ...sampleLandlordInvoice,
  building: { id: 2, name: 'Nhà trọ Bách Khoa', address: 'Số 1 Tạ Quang Bửu, Hà Nội' },
};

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
  vi.stubGlobal('print', vi.fn());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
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

it('InvoicePrintView hiển thị đầy đủ phiếu báo tiền phòng (tòa nhà, địa chỉ, người đại diện, khoản thu, còn nợ, mã CK)', () => {
  render(<InvoicePrintView invoice={sampleLandlordInvoice} printing />);

  const slip = screen.getByRole('region', { name: 'Phiếu báo tiền phòng' });
  expect(within(slip).getByText('PHIẾU BÁO TIỀN PHÒNG')).toBeDefined();
  expect(within(slip).getByText('Nhà trọ Bách Khoa')).toBeDefined();
  expect(within(slip).getByText('Số 1 Tạ Quang Bửu, Hà Nội')).toBeDefined();
  expect(within(slip).getByText('P101')).toBeDefined();
  expect(within(slip).getByText('Trần Thị Thuê')).toBeDefined();
  expect(within(slip).getByText('Tháng 11/2026')).toBeDefined();
  expect(within(slip).getAllByText('05/12/2026').length).toBeGreaterThanOrEqual(1);
  expect(within(slip).getByText('HD71202611')).toBeDefined();
  expect(within(slip).getByText(moneyText(3940000))).toBeDefined();
  expect(within(slip).getAllByText(moneyText(2940000)).length).toBeGreaterThanOrEqual(1);
});

it('Nút In / Lưu PDF ở trang Chủ nhà gọi window.print() và gắn phiếu báo tiền, đóng hộp thoại in thì dọn sạch', async () => {
  vi.mocked(invoicesApi.get).mockResolvedValue(sampleLandlordInvoice);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/invoices/15']}>
        <App>
          <Routes>
            <Route path="/invoices/:id" element={<InvoiceDetailPage />} />
          </Routes>
        </App>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const printBtn = await screen.findByRole('button', { name: /In \/ Lưu PDF/i });
  expect(screen.queryByRole('region', { name: 'Phiếu báo tiền phòng' })).toBeNull();

  fireEvent.click(printBtn);
  expect(window.print).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('region', { name: 'Phiếu báo tiền phòng' })).toBeDefined();

  act(() => {
    window.dispatchEvent(new Event('afterprint'));
  });
  expect(screen.queryByRole('region', { name: 'Phiếu báo tiền phòng' })).toBeNull();
});

it('Nút In / Lưu PDF ở trang Khách thuê gọi window.print() và gắn phiếu báo tiền', async () => {
  vi.mocked(portalApi.getInvoice).mockResolvedValue(sampleTenantInvoice);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/portal/invoices/15']}>
        <Routes>
          <Route path="/portal/invoices/:id" element={<PortalInvoiceDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const printBtn = await screen.findByRole('button', { name: /In \/ Lưu PDF/i });
  fireEvent.click(printBtn);

  expect(window.print).toHaveBeenCalledTimes(1);
  const slip = screen.getByRole('region', { name: 'Phiếu báo tiền phòng' });
  expect(within(slip).getByText('Trần Thị Thuê')).toBeDefined();
  expect(within(slip).getByText('Số 1 Tạ Quang Bửu, Hà Nội')).toBeDefined();
});

it('InvoicePrintView vẽ SVG QR, giờ tính đến, lời nhắc portal và nhãn demo khi có dữ liệu qr', () => {
  render(
    <InvoicePrintView
      printing
      invoice={{
        ...sampleLandlordInvoice,
        integrity: { status: 'VALID', mismatches: [] },
        qr: {
          payload: '00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA5303704540729400005802VN62140810HD712026116304ABCD',
          bankBin: '970436',
          bankName: 'Vietcombank',
          accountNo: '0123456789',
          accountName: 'NGUYEN VAN CHU',
          amount: 2940000,
          asOf: '2026-12-19T03:15:00.000Z',
          demo: true,
        },
        qrUnavailableReason: null,
      }}
    />,
  );

  const slip = screen.getByRole('region', { name: 'Phiếu báo tiền phòng' });
  const qrBox = within(slip).getByLabelText('Mã QR thanh toán VietQR');
  expect(qrBox.querySelector('svg')).not.toBeNull();
  expect(within(slip).getByText('[CHẾ ĐỘ DEMO]')).toBeDefined();
  expect(within(slip).getByText('Vietcombank')).toBeDefined();
  expect(within(slip).getByText('0123456789')).toBeDefined();
  expect(within(slip).getByText(/Tính đến 10:15 19\/12\/2026/)).toBeDefined();
  expect(within(slip).getByText(/Kiểm tra số còn thiếu mới nhất trên portal trước khi chuyển/)).toBeDefined();
});

it('InvoicePrintView ẩn mã QR và hiện cảnh báo khi hóa đơn TAMPERED', () => {
  render(
    <InvoicePrintView
      printing
      invoice={{
        ...sampleLandlordInvoice,
        integrity: { status: 'TAMPERED', mismatches: ['tổng tiền'] },
        qr: null,
        qrUnavailableReason: 'INTEGRITY_TAMPERED',
      }}
    />,
  );

  const slip = screen.getByRole('region', { name: 'Phiếu báo tiền phòng' });
  expect(within(slip).queryByLabelText('Mã QR thanh toán VietQR')).toBeNull();
  expect(within(slip).getByText(/hóa đơn không khớp bản đã phát hành/i)).toBeDefined();
});
